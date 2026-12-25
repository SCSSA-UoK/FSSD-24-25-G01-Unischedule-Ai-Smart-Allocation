import express from "express";
import { Readable } from "node:stream";
import http from "node:http";
import https from "node:https";
import { forward } from "./allocation";

// Same gateway in development and production: protected processing stays in Node.
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.all("/api/facilities", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "GET") { res.set("Allow", "GET").status(405).json({ message: "Only room listing is available." }); return; }
    let target: URL;
    try {
      const origin = new URL(process.env.FACILITIES_API_URL || "http://127.0.0.1:4002");
      if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) throw Error();
      target = new URL("/api/facilities", origin);
    } catch { res.status(500).json({ message: "The facilities connection is not configured correctly." }); return; }
    try {
      const upstream = await fetch(target, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!upstream.ok || !upstream.headers.get("content-type")?.includes("application/json")) throw Error();
      const rooms: unknown = await upstream.json();
      if (!Array.isArray(rooms)) throw Error();
      res.json(rooms);
    } catch { res.status(502).json({ message: "The facilities directory is unavailable. Please try again." }); }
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
