const { AllocationInputError } = require('../validation/allocation-input');

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const unavailable = () => new AllocationInputError(503, 'PLATFORM_REFERENCE_UNAVAILABLE', 'Platform reference data is unavailable.');
const invalidResponse = () => new AllocationInputError(502, 'PLATFORM_REFERENCE_INVALID_RESPONSE', 'Platform returned unusable reference data.');
const timeoutError = () => new AllocationInputError(504, 'PLATFORM_REFERENCE_TIMEOUT', 'Platform reference data did not arrive within the time limit.');

class PlatformReferenceClient {
  #origin;
  #token;
  #timeoutMs;
  #fetch;

  constructor({ baseUrl, serviceToken, timeoutMs = 5000, fetchImpl = fetch }) {
    let url;
    try { url = new URL(baseUrl); } catch { throw new Error('Reference Platform URL is invalid.'); }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (!(url.protocol === 'https:' || url.protocol === 'http:' && local)
        || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Reference Platform requires an HTTPS origin or a loopback HTTP origin.');
    }
    if (serviceToken !== undefined && (typeof serviceToken !== 'string' || !/^[^\s\x00-\x1f\x7f]+$/.test(serviceToken))) {
      throw new Error('A configured reference service token must be a nonempty header-safe value.');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000) {
      throw new Error('Reference timeout must be an integer from 1 to 10000.');
    }
    if (typeof fetchImpl !== 'function') throw new TypeError('A reference fetch function is required.');
    this.#origin = url.origin;
    this.#token = serviceToken;
    this.#timeoutMs = timeoutMs;
    this.#fetch = fetchImpl;
  }

  get origin() { return this.#origin; }

  async #read(path, signal) {
    const response = await this.#fetch(new URL(path, this.#origin), {
      method: 'GET', redirect: 'error', cache: 'no-store', signal,
      headers: { accept: 'application/json', ...(this.#token === undefined ? {} : { authorization: `Bearer ${this.#token}` }) },
    });
    const reader = response.body?.getReader();
    const cancel = () => { if (reader) void reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      if (signal.aborted) throw timeoutError();
      if (response.status === 401 || response.status === 403) {
        throw new AllocationInputError(503, 'PLATFORM_REFERENCE_AUTH_FAILED', 'Platform reference credentials were not accepted.');
      }
      if (response.status !== 200) throw unavailable();
      if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw invalidResponse();
      const length = response.headers.get('content-length');
      if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_RESPONSE_BYTES)) throw invalidResponse();
      if (!reader) throw invalidResponse();
      const chunks = [];
      let bytes = 0;
      for (;;) {
        const chunk = await reader.read();
        if (signal.aborted) throw timeoutError();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > MAX_RESPONSE_BYTES) throw invalidResponse();
        chunks.push(chunk.value);
      }
      try {
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)));
      } catch { throw invalidResponse(); }
    } finally {
      signal.removeEventListener('abort', cancel);
      cancel();
    }
  }

  async getReferenceData({ signal } = {}) {
    const controller = new AbortController();
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let timer;
    let abortListener;
    try {
      if (combined.aborted) throw timeoutError();
      const [sessions, status] = await Promise.race([
        Promise.all([
          this.#read('/api/reference-sessions', combined),
          this.#read('/api/reference-data/status', combined),
        ]),
        new Promise((resolve, reject) => {
          abortListener = () => reject(timeoutError());
          combined.addEventListener('abort', abortListener, { once: true });
          if (combined.aborted) abortListener();
          timer = setTimeout(() => { controller.abort(); reject(timeoutError()); }, this.#timeoutMs);
        }),
      ]);
      return { sessions, status };
    } catch (error) {
      if (combined.aborted) throw timeoutError();
      if (error instanceof AllocationInputError) throw error;
      throw unavailable();
    } finally {
      clearTimeout(timer);
      if (abortListener) combined.removeEventListener('abort', abortListener);
      controller.abort();
    }
  }
}

function createReferenceClientFromEnv(env = process.env, { fetchImpl = fetch } = {}) {
  const timeout = String(env.ALLOCATION_REFERENCE_TIMEOUT_MS ?? '5000');
  if (!/^\d+$/.test(timeout)) throw new Error('Reference timeout must be an integer from 1 to 10000.');
  return new PlatformReferenceClient({
    baseUrl: env.ALLOCATION_REFERENCE_PLATFORM_URL ?? env.PLATFORM_BASE_URL ?? 'http://127.0.0.1:8081',
    serviceToken: env.PLATFORM_SERVICE_TOKEN, timeoutMs: Number(timeout), fetchImpl,
  });
}

module.exports = { PlatformReferenceClient, createReferenceClientFromEnv };
