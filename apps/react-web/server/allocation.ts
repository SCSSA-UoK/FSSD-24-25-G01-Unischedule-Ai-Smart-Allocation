import { randomUUID } from "node:crypto";




const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const runPattern = /^run-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

class ProxyError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const timeoutError = () => new ProxyError(504, "ALLOCATION_TIMEOUT", "The allocation service took too long to respond. Please try again.");

async function readBody(body: ReadableStream<Uint8Array> | null, limit: number, requestBody = false, signal?: AbortSignal) {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    if (signal?.aborted) throw timeoutError();
    for (;;) {
      const { done, value } = await reader.read();
      if (signal?.aborted) throw timeoutError();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new ProxyError(requestBody ? 413 : 502, requestBody ? "PAYLOAD_TOO_LARGE" : "INVALID_ALLOCATION_RESPONSE",
          requestBody ? "The allocation request is too large." : "The allocation response is too large to display.");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } catch (error) {
    if (signal?.aborted) throw timeoutError();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}

export async function forward(request: Request, path: string[]) {
  const traceId = randomUUID();
  const headers = new Headers({ "Cache-Control": "no-store", "X-Request-Id": traceId });
  try {
    const allowed = request.method === "POST"
      ? path.length === 1 && ["candidates", "room-swaps", "multi-step", "score", "validate"].includes(path[0])
      : path.length === 1 && ["scenarios", "analytics", "reference-sessions"].includes(path[0])
        || path.length === 2 && (path[0] === "scenarios" && idPattern.test(path[1]) || path[0] === "results" && runPattern.test(path[1]));
    const query = new URL(request.url).searchParams;
    const analyticsQuery = request.method !== "POST" && path.length === 1 && path[0] === "analytics";
    if (!allowed || !analyticsQuery && query.size > 0) throw new ProxyError(404, "NOT_FOUND", "Allocation route was not found.");
    if (analyticsQuery && ([...query.keys()].some((key) => !["from", "to"].includes(key))
        || query.getAll("from").length > 1 || query.getAll("to").length > 1
        || [...query.values()].some((value) => value.length > 40))) {
      throw new ProxyError(422, "INVALID_INPUT", "Use only one from and to timestamp for analytics.");
    }
    let origin: URL;
    const timeoutMs = Number(process.env.ALLOCATION_API_TIMEOUT_MS ?? "20000");
    try {
      origin = new URL(process.env.ALLOCATION_API_URL || "http://127.0.0.1:4001");
      if (!(origin.protocol === "https:" || origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
          || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/"
          || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) throw Error();
    } catch { throw new ProxyError(500, "ALLOCATION_CONFIGURATION", "The allocation connection is not configured correctly."); }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
    let body: string | undefined;
    if (request.method === "POST") {
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
        throw new ProxyError(415, "UNSUPPORTED_MEDIA_TYPE", "Send an application/json allocation request.");
      }
      body = await readBody(request.body, 100 * 1024, true, signal);
      try { JSON.parse(body); } catch { throw new ProxyError(400, "INVALID_JSON", "The allocation request must contain valid JSON."); }
    }
    let upstream: Response;
    let data: unknown;
    try {
      const target = new URL(`/allocation/${path.join("/")}`, origin);
      if (analyticsQuery) target.search = query.toString();
      upstream = await fetch(target, {
        method: request.method === "POST" ? "POST" : "GET", body, cache: "no-store", redirect: "error", signal,
        ...(body !== undefined ? { headers: { "Content-Type": "application/json" } } : {}),
      });
      if (!/^application\/json(?:\s*;|$)/i.test(upstream.headers.get("content-type") || "")) {
        throw new ProxyError(502, "INVALID_ALLOCATION_RESPONSE", "The configured Allocation address returned a web page instead of API data. Check ALLOCATION_API_URL and restart the web server.");
      }
      const content = await readBody(upstream.body, 16 * 1024 * 1024, false, signal);
      try { data = JSON.parse(content); } catch {
        throw new ProxyError(502, "INVALID_ALLOCATION_RESPONSE", "The Allocation service returned invalid API data. Restart the matching backend and web server.");
      }
    } catch (error) {
      if (error instanceof ProxyError) throw error;
      if (signal.aborted) throw new ProxyError(504, "ALLOCATION_TIMEOUT", "The allocation service took too long to respond. Please try again.");
      throw new ProxyError(502, "ALLOCATION_UNAVAILABLE", "The allocation service is unavailable. Please try again shortly.");
    }
    for (const name of ["x-request-id", "x-allocation-persistence", "x-allocation-run-id", "x-allocation-data-source", "x-allocation-demo-explicit", "x-allocation-validation-configured"]) {
      const value = upstream.headers.get(name);
      if (value && value.length <= 100) headers.set(name, value);
    }
    const runId = upstream.headers.get("x-allocation-run-id");
    if (upstream.ok && runId && runPattern.test(runId)
        && upstream.headers.get("location") === `/allocation/results/${runId}`) {
      headers.set("Location", `/allocation/api/results/${runId}`);
    }
    return Response.json(data, { status: upstream.status, headers });
  } catch (error) {
    const failure = error instanceof ProxyError ? error : new ProxyError(502, "ALLOCATION_UNAVAILABLE", "The allocation request could not be completed.");
    return Response.json({ code: failure.code, message: failure.message, traceId }, { status: failure.status, headers });
  }
}

