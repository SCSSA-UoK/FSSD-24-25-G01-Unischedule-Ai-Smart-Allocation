import type { DataMode, ScenarioCatalog, ScenarioDetails, SearchRequest, SearchResponse, SearchResult } from "./types";

export type DependencyDetails = { provider: "platform" | "facilities"; fields?: string[] };
export class AllocationApiError extends Error {
  constructor(message: string, public code?: string, public traceId?: string, public sourceMode?: DataMode,
    public dependencyDetails?: DependencyDetails) { super(message); }
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const timestamp = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const dataMode = (value: unknown): value is DataMode => value === "fixture" || value === "live";
const invalidResponse = (sourceMode?: DataMode) => new AllocationApiError("The allocation service returned an unexpected response. Please try again.", undefined, undefined, sourceMode);

export function parseDependencyDetails(value: unknown): DependencyDetails | undefined {
  if (!record(value) || !["platform", "facilities"].includes(String(value.provider))) return undefined;
  if (value.fields !== undefined && (!Array.isArray(value.fields) || value.fields.length > 20
      || !value.fields.every((field) => typeof field === "string" && field.length <= 200
        && /^[A-Za-z][A-Za-z0-9]*(?:\.(?:[A-Za-z][A-Za-z0-9]*|\d+))*$/.test(field)))) return undefined;
  return { provider: value.provider as DependencyDetails["provider"], ...(value.fields === undefined ? {} : { fields: [...value.fields] as string[] }) };
}

export function responseSourceMode(headers: Headers): DataMode | undefined {
  const value = headers.get("x-allocation-data-source");
  if (value === null) return undefined;
  if (!dataMode(value)) throw invalidResponse();
  return value;
}

export function checkResponseSource(data: unknown, headers: Headers): DataMode | undefined {
  const sourceMode = responseSourceMode(headers);
  if (sourceMode !== undefined && (!record(data) || data.mode !== sourceMode)) throw invalidResponse(sourceMode);
  return sourceMode;
}

export type OperationHistory = { runId: string; persistence: SearchResult["persistence"]; storedUrl: string | null };

export function operationHistory(runId: string, headers: Headers): OperationHistory {
  const value = headers.get("x-allocation-persistence");
  const persistence = value === "enabled" || value === "disabled" ? value : "unknown";
  const isRunId = /^run-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runId);
  const storedUrl = persistence === "enabled" && isRunId && headers.get("x-allocation-run-id") === runId
    && headers.get("location") === `/allocation/api/results/${runId}` ? `/allocation/results/${runId}` : null;
  return { runId, persistence, storedUrl };
}

async function request(path: string, signal: AbortSignal, body?: SearchRequest) {
  const response = await fetch(`/allocation/api/${path}`, {
    method: body ? "POST" : "GET", signal, cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const sourceMode = responseSourceMode(response.headers);
  let data: unknown;
  try { data = await response.json(); } catch { throw invalidResponse(sourceMode); }
  if (!response.ok) {
    throw new AllocationApiError(
      record(data) && typeof data.message === "string" ? data.message : "The allocation request failed. Please try again.",
      record(data) && id(data.code) ? data.code : undefined,
      record(data) && id(data.traceId) ? data.traceId : response.headers.get("x-request-id") ?? undefined,
      sourceMode,
      record(data) ? parseDependencyDetails(data.details) : undefined,
    );
  }
  checkResponseSource(data, response.headers);
  return { data, headers: response.headers };
}

export async function getScenarios(signal: AbortSignal): Promise<ScenarioCatalog> {
  const { data, headers } = await request("scenarios", signal);
  if (!record(data) || !dataMode(data.mode) || !Array.isArray(data.scenarios)
      || !data.scenarios.every((item) => record(item) && id(item.scenarioId)
        && (item.affectedSessionId === undefined || id(item.affectedSessionId)) && typeof item.name === "string")) {
    throw invalidResponse();
  }
  const explicit = headers.get("x-allocation-demo-explicit");
  if (explicit !== null && !["true", "false"].includes(explicit) || explicit === "true" && data.mode !== "fixture") {
    throw invalidResponse(data.mode);
  }
  return { mode: data.mode, scenarios: data.scenarios as ScenarioCatalog["scenarios"], fixtureDemoExplicit: explicit === "true" };
}

export async function getScenario(scenarioId: string, signal: AbortSignal): Promise<ScenarioDetails> {
  const { data } = await request(`scenarios/${encodeURIComponent(scenarioId)}`, signal);
  if (!record(data) || !dataMode(data.mode) || data.scenarioId !== scenarioId || !count(data.scenarioRevision)
      || !id(data.facilitiesVersion) || data.timezone !== "Asia/Colombo" || !Array.isArray(data.sessions) || !data.sessions.length
      || !data.sessions.every((session) => record(session) && id(session.sessionId) && id(session.lecturerId) && id(session.studentGroupId)
        && (session.roomId === null || id(session.roomId)) && count(session.registeredStudents) && session.registeredStudents > 0
        && strings(session.requiredFacilities) && count(session.requiredWorkingComputers)
        && timestamp(session.startAt) && timestamp(session.endAt) && Date.parse(session.endAt) > Date.parse(session.startAt))) {
    throw invalidResponse();
  }
  return data as ScenarioDetails;
}

export async function findRooms(kind: "direct" | "swap" | "multi", input: SearchRequest, facilitiesVersion: string, signal: AbortSignal, expectedMode: DataMode = "fixture"): Promise<SearchResult> {
  const { data, headers } = await request(kind === "direct" ? "candidates" : kind === "swap" ? "room-swaps" : "multi-step", signal, input);
  if (!record(data) || data.mode !== expectedMode || data.validationStatus !== "pending" || !id(data.runId)
      || data.scope !== (kind === "direct" ? "direct-only" : kind === "swap" ? "single-displacement" : "bounded-multi-step")
      || data.scenarioId !== input.scenarioId || data.scenarioRevision !== input.scenarioRevision || data.facilitiesVersion !== facilitiesVersion
      || typeof data.truncated !== "boolean" || !strings(data.reasons)
      || !Array.isArray(data.candidates) || data.candidates.length > 50
      || !data.candidates.every((candidate) => record(candidate) && id(candidate.candidateId) && candidate.validationStatus === "pending"
        && count(candidate.displacedExistingSessions) && strings(candidate.reasons) && Array.isArray(candidate.moves)
        && candidate.moves.length >= 1 && candidate.moves.length <= 3 && candidate.moves.every((move) => record(move)
          && id(move.sessionId) && (move.fromRoomId === null || id(move.fromRoomId)) && id(move.toRoomId)
          && timestamp(move.startAt) && timestamp(move.endAt)))
      || !Array.isArray(data.roomChecks) || !data.roomChecks.every((check) => record(check) && id(check.roomId)
        && typeof check.suitable === "boolean" && typeof check.available === "boolean" && typeof check.eligible === "boolean"
        && Array.isArray(check.reasons) && check.reasons.every((reason) => record(reason) && typeof reason.message === "string"))) {
    throw invalidResponse();
  }
  const mode = headers.get("x-allocation-persistence");
  const persistence = mode === "enabled" || mode === "disabled" ? mode : "unknown";
  const location = headers.get("location");
  const storedUrl = persistence === "enabled" && headers.get("x-allocation-run-id") === data.runId
    && location === `/allocation/api/results/${data.runId}` ? location : null;
  return { data: data as SearchResponse, persistence, storedUrl };
}
