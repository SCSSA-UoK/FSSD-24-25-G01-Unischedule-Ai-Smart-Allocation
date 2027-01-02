const { z } = require('zod');
const {
  AllocationInputError, CandidateRequestSchema, FacilitiesSnapshotSchema,
  parseId, parsePlatformSnapshot, parseFacilitiesSnapshot,
} = require('../validation/allocation-input');

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const id = CandidateRequestSchema.shape.scenarioId;
const CatalogSchema = z.object({
  mode: z.literal('live'),
  scenarios: z.array(z.object({
    scenarioId: id, name: z.string().min(1).max(200).regex(/\S/), affectedSessionId: id.optional(),
  }).strict()).max(100),
}).strict().refine((catalog) => new Set(catalog.scenarios.map((item) => item.scenarioId)).size === catalog.scenarios.length);
const RoomsSchema = z.object({
  mode: z.literal('live'), facilitiesVersion: FacilitiesSnapshotSchema.shape.facilitiesVersion,
  rooms: FacilitiesSnapshotSchema.shape.rooms,
}).strict();
const RestrictionsSchema = z.object({
  mode: z.literal('live'), facilitiesVersion: FacilitiesSnapshotSchema.shape.facilitiesVersion,
  restrictions: FacilitiesSnapshotSchema.shape.restrictions,
}).strict();

const SCHEMA_FIELDS = new Set([
  'mode', 'scenarios', 'scenarioId', 'name', 'affectedSessionId', 'scenarioRevision', 'timezone',
  'constraints', 'allowTimeChanges', 'lecturerUnavailability', 'studentGroupUnavailability',
  'sessions', 'sessionId', 'lecturerId', 'studentGroupId', 'roomId', 'registeredStudents',
  'requiredFacilities', 'requiredWorkingComputers', 'startAt', 'endAt', 'facilitiesVersion',
  'rooms', 'seats', 'features', 'usableComputers', 'building', 'restrictions', 'restrictionId',
  'kind', 'unavailableFacilities', 'reason',
]);

function safeFields(error) {
  const paths = Array.isArray(error?.issues) ? error.issues.map((issue) => issue.path)
    : Array.isArray(error?.details) ? error.details.map((detail) => String(detail.field ?? '').split('.'))
      : Array.isArray(error?.details?.fields) ? error.details.fields.map((field) => String(field).split('.')) : [];
  return [...new Set(paths.map((parts) => parts.filter((part) => SCHEMA_FIELDS.has(part)).join('.')).filter(Boolean))].slice(0, 20);
}

function invalidResponse(provider, fields = []) {
  return new AllocationInputError(502, 'DEPENDENCY_INVALID_RESPONSE', 'An input service returned unusable data.', { provider, fields });
}

function parseResponse(parse, value, provider) {
  try { return parse(value); } catch (error) { throw invalidResponse(provider, safeFields(error)); }
}

class JsonInputTransport {
  #origin;
  #serviceToken;
  #timeoutMs;
  #fetch;
  #provider;

  constructor({ baseUrl, serviceToken, timeoutMs = 5000, fetchImpl = fetch }, provider) {
    let url;
    try { url = new URL(baseUrl); } catch { throw new Error('Input service URL is invalid.'); }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local))
        || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Input services require an HTTPS origin or a loopback HTTP origin.');
    }
    if (typeof serviceToken !== 'string' || !/^[^\s\x00-\x1f\x7f]+$/.test(serviceToken)) {
      throw new Error('An input service token is required.');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000) {
      throw new Error('Input service timeout must be an integer from 1 to 10000.');
    }
    if (typeof fetchImpl !== 'function') throw new TypeError('An input fetch function is required.');
    this.#origin = url.origin;
    this.#serviceToken = serviceToken;
    this.#timeoutMs = timeoutMs;
    this.#fetch = fetchImpl;
    this.#provider = provider;
  }

  get origin() { return this.#origin; }

  async get(path, { signal, scenarioNotFound = false } = {}) {
    const controller = new AbortController();
    const combinedSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const timeoutError = () => new AllocationInputError(504, 'DEPENDENCY_TIMEOUT', 'An input service did not respond within the time limit.', { provider: this.#provider });
    let timer;
    let reader;
    let abortListener;
    try {
      return await Promise.race([
        (async () => {
          if (combinedSignal.aborted) throw timeoutError();
          const response = await this.#fetch(new URL(path, this.#origin), {
            method: 'GET', cache: 'no-store', redirect: 'error', signal: combinedSignal,
            headers: { accept: 'application/json', authorization: `Bearer ${this.#serviceToken}` },
          });
          if (combinedSignal.aborted) {
            // A custom transport may resolve after the deadline despite ignoring its signal.
            response.body?.cancel().catch(() => {});
            throw timeoutError();
          }
          reader = response.body?.getReader();
          if (response.status === 401 || response.status === 403) {
            throw new AllocationInputError(503, 'DEPENDENCY_AUTH_FAILED', 'Input service credentials were not accepted.', { provider: this.#provider });
          }
          if (response.status === 404 && scenarioNotFound) {
            throw new AllocationInputError(404, 'SCENARIO_NOT_FOUND', 'The requested scenario was not found.');
          }
          if (response.status === 404) {
            throw new AllocationInputError(503, 'DEPENDENCY_API_MISSING', 'A required allocation input API is not available on the configured service.', { provider: this.#provider });
          }
          if (response.status === 422) {
            throw new AllocationInputError(422, 'DEPENDENCY_DATA_INCOMPLETE', 'The input service cannot provide complete allocation requirements.', { provider: this.#provider });
          }
          if (response.status !== 200) {
            throw new AllocationInputError(503, 'DEPENDENCY_UNAVAILABLE', 'An input service is unavailable.', { provider: this.#provider });
          }
          if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
            throw invalidResponse(this.#provider);
          }
          const declaredLength = response.headers.get('content-length');
          if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_RESPONSE_BYTES)) {
            throw invalidResponse(this.#provider);
          }
          if (!reader) throw invalidResponse(this.#provider);
          const chunks = [];
          let bytes = 0;
          while (true) {
            const chunk = await reader.read();
            if (combinedSignal.aborted) throw timeoutError();
            if (chunk.done) break;
            bytes += chunk.value.byteLength;
            if (bytes > MAX_RESPONSE_BYTES) throw invalidResponse(this.#provider);
            chunks.push(chunk.value);
          }
          try {
            const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes));
            return JSON.parse(text);
          } catch { throw invalidResponse(this.#provider); }
        })(),
        new Promise((resolve, reject) => {
          abortListener = () => reject(timeoutError());
          combinedSignal.addEventListener('abort', abortListener, { once: true });
          if (combinedSignal.aborted) abortListener();
          timer = setTimeout(() => { controller.abort(); reject(timeoutError()); }, this.#timeoutMs);
        }),
      ]);
    } catch (error) {
      if (combinedSignal.aborted) throw timeoutError();
      if (error instanceof AllocationInputError) throw error;
      throw new AllocationInputError(503, 'DEPENDENCY_UNAVAILABLE', 'An input service is unavailable.', { provider: this.#provider });
    } finally {
      clearTimeout(timer);
      if (abortListener) combinedSignal.removeEventListener('abort', abortListener);
      if (reader) reader.cancel().catch(() => {});
    }
  }
}

class PlatformSnapshotClient {
  #transport;
  constructor(options) { this.#transport = new JsonInputTransport(options, 'platform'); }
  get source() { return 'live'; }
  get origin() { return this.#transport.origin; }

  async getScenarioCatalog(options) {
    const data = await this.#transport.get('/api/scenarios', options);
    return parseResponse((value) => CatalogSchema.parse(value), data, 'platform');
  }

  async getScenarioSnapshot(rawScenarioId, options = {}) {
    const scenarioId = parseId(rawScenarioId);
    const data = await this.#transport.get(`/api/scenarios/${scenarioId}/sessions`, { ...options, scenarioNotFound: true });
    return parseResponse((value) => {
      if (value?.mode !== 'live') throw invalidResponse('platform', ['mode']);
      const snapshot = parsePlatformSnapshot(value);
      if (snapshot.scenarioId !== scenarioId) throw invalidResponse('platform', ['scenarioId']);
      return snapshot;
    }, data, 'platform');
  }
}

class FacilitiesSnapshotClient {
  #transport;
  constructor(options) { this.#transport = new JsonInputTransport(options, 'facilities'); }
  get source() { return 'live'; }

  async getRoomSnapshot({ signal } = {}) {
    const controller = new AbortController();
    const combinedSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    try {
      const [rawRooms, rawRestrictions] = await Promise.all([
        this.#transport.get('/facilities/rooms', { signal: combinedSignal }),
        this.#transport.get('/facilities/restrictions', { signal: combinedSignal }),
      ]);
      const rooms = parseResponse((value) => RoomsSchema.parse(value), rawRooms, 'facilities');
      const restrictions = parseResponse((value) => RestrictionsSchema.parse(value), rawRestrictions, 'facilities');
      if (rooms.facilitiesVersion !== restrictions.facilitiesVersion) {
        throw new AllocationInputError(409, 'STALE_FACILITIES', 'Room and restriction versions changed; reload facilities data.');
      }
      return parseResponse(parseFacilitiesSnapshot, { ...rooms, restrictions: restrictions.restrictions }, 'facilities');
    } finally {
      controller.abort();
    }
  }
}

function isLiveInputClients(clients) {
  return clients?.platformClient instanceof PlatformSnapshotClient
    && clients?.facilitiesClient instanceof FacilitiesSnapshotClient;
}

function createInputClientsFromEnv(env = process.env, { fetchImpl = fetch } = {}) {
  const source = env.ALLOCATION_DATA_SOURCE ?? 'fixture';
  if (source === 'fixture') return undefined;
  if (source !== 'live') throw new Error('ALLOCATION_DATA_SOURCE must be fixture or live.');
  const value = String(env.ALLOCATION_DEPENDENCY_TIMEOUT_MS ?? '5000');
  if (!/^\d+$/.test(value)) throw new Error('Input service timeout must be an integer from 1 to 10000.');
  const shared = { timeoutMs: Number(value), fetchImpl };
  return {
    platformClient: new PlatformSnapshotClient({
      ...shared, baseUrl: env.PLATFORM_BASE_URL, serviceToken: env.PLATFORM_SERVICE_TOKEN,
    }),
    facilitiesClient: new FacilitiesSnapshotClient({
      ...shared, baseUrl: env.FACILITIES_BASE_URL, serviceToken: env.FACILITIES_SERVICE_TOKEN,
    }),
  };
}

module.exports = { PlatformSnapshotClient, FacilitiesSnapshotClient, createInputClientsFromEnv, isLiveInputClients };
