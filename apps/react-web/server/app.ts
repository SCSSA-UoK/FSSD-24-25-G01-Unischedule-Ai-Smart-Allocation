import express from "express";
import { Readable } from "node:stream";
import http from "node:http";
import https from "node:https";
import { forward } from "./allocation";

// Same gateway in development and production: protected processing stays in Node.
export function createApp({ facilitiesEditEnabled = false } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.all(["/api/facilities", "/api/facilities/:id"], (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const hasId = typeof req.params.id === "string";
    const allowed = hasId ? ["GET", "PUT", "DELETE"] : ["GET", "POST"];
    if (!allowed.includes(req.method)) {
      res.set("Allow", allowed.join(", ")).status(405).json({ message: "Method not supported." }); return;
    }
    const writing = req.method !== "GET";
    if (writing && (!facilitiesEditEnabled || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || ""))) {
      res.status(403).json({ message: "Room writes are disabled." }); return;
    }
    if (["POST", "PUT"].includes(req.method) && !req.is("application/json")) { res.status(415).json({ message: "Send application/json." }); return; }
    next();
  }, express.json({ limit: "32kb" }), async (req, res) => {
    const writing = req.method !== "GET";
    const deleting = req.method === "DELETE";
    const detail = req.method === "GET" && typeof req.params.id === "string";
    let target: URL;
    let localEdit = false;
    try {
      const origin = new URL(process.env.FACILITIES_API_URL || "http://127.0.0.1:4002");
      if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) throw Error();
      localEdit = facilitiesEditEnabled && origin.protocol === "http:" && origin.hostname === "127.0.0.1" && origin.port !== "4002" && Boolean(origin.port)
        && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "");
      if (writing && !localEdit) { res.status(403).json({ message: "Room writes are disabled." }); return; }
      const id = req.params.id;
      if (id !== undefined && (typeof id !== "string" || !id || id === "." || id === "..")) { res.status(400).json({ message: "Invalid room ID." }); return; }
      target = new URL(typeof id === "string" ? `/api/facilities/${encodeURIComponent(id)}` : "/api/facilities", origin);
    } catch { res.status(500).json({ message: "The facilities connection is not configured correctly." }); return; }
    try {
      const upstream = await fetch(target, {
        method: req.method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
        ...(["POST", "PUT"].includes(req.method) ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(req.body) } : {}),
      });
      // A previous listing/edit-only service still responds to the directory, but has no detail route.
      if (detail && (upstream.status === 405 || (upstream.status === 404 && !upstream.headers.get("content-type")?.includes("application/json")))) {
        res.status(502).json({ message: "The Facilities backend does not support room details. Restart the Facilities service with the current branch, then retry." }); return;
      }
      if (detail && upstream.status === 503) {
        res.status(503).json({ message: "Room details are unavailable. Please try again." }); return;
      }
      if (!upstream.headers.get("content-type")?.includes("application/json")) throw Error();
      const data = await upstream.json();
      if ([400, 403, 404, 409, 413, 415].includes(upstream.status) || (writing && upstream.status === 503)) {
        res.status(upstream.status).json({ message: typeof data?.message === "string" ? data.message : "The room operation could not be completed." }); return;
      }
      const list = req.method === "GET" && !req.params.id;
      if (!upstream.ok || (list ? !Array.isArray(data) : !data || typeof data._id !== "string" || (deleting && data.deleted !== true))) throw Error();
      if (detail && data._id !== req.params.id) {
        res.status(502).json({ message: "The Facilities backend returned details for a different room. Restart the matching gateway and backend, then retry." }); return;
      }
      if (!writing) {
        const enabled = localEdit && upstream.headers.get("X-Facilities-Edit-Enabled") === "true";
        res.set("X-Facilities-Edit-Enabled", enabled ? "true" : "false");
        res.set("X-Facilities-Reference-Mode", enabled && upstream.headers.get("X-Facilities-Reference-Mode") === "fixture" ? "fixture" : "unavailable");
      }
      res.status(upstream.status).json(data);
    } catch { res.status(deleting ? 503 : 502).json({ message: writing ? "The room operation could not be completed. Please try again." : detail ? "Room details could not be loaded. Check that the Facilities service is running, then retry." : "The facilities directory is unavailable. Please try again." }); }
  });
  app.use((error: { status?: number }, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith("/api/facilities") && [400, 413].includes(error.status ?? 0)) {
      res.status(error.status!).json({ message: "Invalid room request." }); return;
    }
    next(error);
  });
  app.use("/allocation/api", async (req, res) => {
    if (!["GET", "POST"].includes(req.method)) { res.status(405).json({ code: "METHOD_NOT_ALLOWED", message: "Use GET or POST." }); return; }
    const controller = new AbortController();
    req.on("aborted", () => controller.abort());
    res.on("close", () => { if (!res.writableEnded) controller.abort(); });
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      const init = { method: req.method, headers, signal: controller.signal,
        ...(req.method === "POST" ? { body: Readable.toWeb(req), duplex: "half" } : {}) };
      const request = new Request(`http://localhost${req.originalUrl}`, init as RequestInit);
      const path = new URL(request.url).pathname.slice("/allocation/api/".length).split("/");
      const response = await forward(request, path);
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.send(Buffer.from(await response.arrayBuffer()));
    } catch { if (!res.headersSent) res.status(502).json({ code: "ALLOCATION_UNAVAILABLE", message: "The allocation request could not be completed." }); }
  });
  app.use("/platform-api", (req, res) => {
    // Fixed server-side origin, never a browser-selected upstream. Preserve auth/cookies.
    let target: URL;
    try {
      const origin = new URL(process.env.PLATFORM_API_URL || "http://127.0.0.1:8081");
      if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) throw Error();
      target = new URL(origin);
      target.pathname = `/api${req.url.split("?")[0]}`;
      target.search = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    } catch { res.status(500).json({ message: "The platform connection is not configured correctly." }); return; }
    // The Platform sees this gateway as its peer. Reject remote editor requests here too.
    if (req.headers["x-timetable-editor"] && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "")) {
      res.status(403).json({ message: "Timetable editing is local only." });
      return;
    }
    const headers = { ...req.headers, host: target.host };
    delete headers.connection;
    const upstream = (target.protocol === "https:" ? https : http).request(target, { method: req.method, headers }, (reply) => {
      res.status(reply.statusCode || 502);
      for (const [name, value] of Object.entries(reply.headers)) if (value !== undefined && !["connection", "transfer-encoding"].includes(name)) res.setHeader(name, value);
      reply.pipe(res);
    });
    upstream.setTimeout(30_000, () => upstream.destroy(new Error("Platform timeout")));
    upstream.on("error", () => { if (!res.headersSent) res.status(502).json({ message: "The platform service is unavailable. Please try again shortly." }); else res.destroy(); });
    req.on("aborted", () => upstream.destroy());
    res.on("close", () => { if (!res.writableEnded) upstream.destroy(); });
    req.pipe(upstream);
  });
  return app;
}
