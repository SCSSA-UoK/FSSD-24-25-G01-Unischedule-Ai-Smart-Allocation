import type { DataMode, ScenarioCatalog, ScenarioDetails, SearchRequest, SearchResponse, SearchResult } from "./types";

export class AllocationApiError extends Error {
  constructor(message: string, public code?: string, public traceId?: string) { super(message); }
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const timestamp = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const dataMode = (value: unknown): value is DataMode => value === "fixture" || value === "live";
const invalidResponse = () => new AllocationApiError("The allocation service returned an unexpected response. Please try again.");

async function request(path: string, signal: AbortSignal, body?: SearchRequest) {
  const response = await fetch(`/allocation/api/${path}`, {
    method: body ? "POST" : "GET", signal, cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  let data: unknown;
  try { data = await response.json(); } catch { throw invalidResponse(); }
  if (!response.ok) {
    throw new AllocationApiError(
      record(data) && typeof data.message === "string" ? data.message : "The allocation request failed. Please try again.",
      record(data) && id(data.code) ? data.code : undefined,
      record(data) && id(data.traceId) ? data.traceId : response.headers.get("x-request-id") ?? undefined,
    );
  }
  return { data, headers: response.headers };
}

export async function getScenarios(signal: AbortSignal): Promise<ScenarioCatalog> {
  const { data } = await request("scenarios", signal);
  if (!record(data) || !dataMode(data.mode) || !Array.isArray(data.scenarios)
      || !data.scenarios.every((item) => record(item) && id(item.scenarioId)
        && (item.affectedSessionId === undefined || id(item.affectedSessionId)) && typeof item.name === "string")) {
    throw invalidResponse();
  }
  return data as ScenarioCatalog;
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
