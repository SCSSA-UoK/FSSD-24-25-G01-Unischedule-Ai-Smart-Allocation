import { AllocationApiError } from "./client";
import type { DataMode, RoomMove } from "./types";

export type SavedOperation = "direct" | "single-displacement" | "multi-step" | "score" | "validate";
type AssessmentStatus = "pending" | "valid" | "invalid" | "stale";
type Components = { displacedExistingSessions: number; timeChangedSessions: number; buildingChangedSessions: number; totalUnusedSeats: number };
type RecordedEvidence = {
  source: "fixture" | "platform";
  reportedStatus: "valid" | "invalid" | "stale";
  validationReference: string;
  validatedAt: string;
  scenarioRevision: number;
  facilitiesVersion: string;
  conflicts: { code: string; message: string; sessionIds: string[] }[];
};
export type SavedCandidate = {
  candidateId: string;
  kind: "direct" | "relocation" | "swap" | "chain";
  validationStatus: AssessmentStatus;
  displacedExistingSessions: number;
  moves: RoomMove[];
  reasons: string[];
  rank?: number;
  cost?: number;
  costBreakdown?: Components & { weightedCosts: Components };
  evidence?: RecordedEvidence;
};
export type StoredRun = {
  runId: string;
  operation: SavedOperation;
  status: "completed" | "truncated" | "error";
  createdAt: string;
  completedAt: string;
  elapsedMs: number;
  scenarioId: string;
  scenarioRevision: number;
  facilitiesVersion: string | null;
  mode: DataMode | null;
  scoringVersion: string | null;
  limits: { maxCandidates: number; timeoutMs: number } | null;
  candidateCount: number;
  validatedCount: number;
  candidates: SavedCandidate[];
  reasons: string[];
  error: { status: number; code: string; message: string; traceId: string } | null;
};

export const isStoredRunId = (value: unknown): value is string => typeof value === "string"
  && /^run-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value);
const text = (value: unknown, maximum = 2000): value is string => typeof value === "string" && value.length <= maximum && /\S/.test(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const numeric = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const mode = (value: unknown): value is DataMode => value === "fixture" || value === "live";
const status = (value: unknown): value is AssessmentStatus => ["pending", "valid", "invalid", "stale"].includes(String(value));
const componentFields = ["displacedExistingSessions", "timeChangedSessions", "buildingChangedSessions", "totalUnusedSeats"] as const;
const scopes: Record<SavedOperation, string> = {
  direct: "direct-only", "single-displacement": "single-displacement", "multi-step": "bounded-multi-step",
  score: "submitted-candidates", validate: "platform-validation",
};
const invalid = () => new AllocationApiError("The saved-run service returned an unexpected response. The record could not be displayed.", "INVALID_SAVED_RUN");

function timestamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)
      || !Number.isFinite(Date.parse(value))) return false;
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value.slice(0, 10);
}

function texts(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100 || !value.every((item) => text(item))) throw invalid();
  return [...value];
}

function moves(value: unknown): RoomMove[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) throw invalid();
  const result = value.map((move) => {
    if (!record(move) || !id(move.sessionId) || !(move.fromRoomId === null || id(move.fromRoomId))
        || !id(move.toRoomId) || move.fromRoomId === move.toRoomId || !timestamp(move.startAt) || !timestamp(move.endAt)
        || Date.parse(move.endAt) <= Date.parse(move.startAt)) throw invalid();
    return { sessionId: move.sessionId, fromRoomId: move.fromRoomId, toRoomId: move.toRoomId, startAt: move.startAt, endAt: move.endAt };
  });
  if (new Set(result.map((move) => move.sessionId)).size !== result.length) throw invalid();
  return result;
}

function components(value: unknown, weighted = false): Components {
  if (!record(value) || !componentFields.every((field) => weighted ? numeric(value[field]) : count(value[field]))) throw invalid();
  return {
    displacedExistingSessions: Number(value.displacedExistingSessions), timeChangedSessions: Number(value.timeChangedSessions),
    buildingChangedSessions: Number(value.buildingChangedSessions), totalUnusedSeats: Number(value.totalUnusedSeats),
  };
}

function evidence(value: unknown): RecordedEvidence {
  if (!record(value) || !["fixture", "platform"].includes(String(value.source))
      || !["valid", "invalid", "stale"].includes(String(value.reportedStatus)) || !id(value.validationReference)
      || !timestamp(value.validatedAt) || !count(value.scenarioRevision) || !id(value.facilitiesVersion)
      || !Array.isArray(value.conflicts) || value.conflicts.length > 100) throw invalid();
  const conflicts = value.conflicts.map((conflict) => {
    if (!record(conflict) || !id(conflict.code) || !text(conflict.message, 500) || !Array.isArray(conflict.sessionIds)
        || conflict.sessionIds.length > 20 || !conflict.sessionIds.every(id)) throw invalid();
    return { code: conflict.code, message: conflict.message, sessionIds: [...conflict.sessionIds] };
  });
  if (value.reportedStatus === "valid" && conflicts.length !== 0 || value.reportedStatus === "invalid" && conflicts.length === 0) throw invalid();
  return {
    source: value.source as RecordedEvidence["source"], reportedStatus: value.reportedStatus as RecordedEvidence["reportedStatus"],
    validationReference: value.validationReference, validatedAt: value.validatedAt,
    scenarioRevision: value.scenarioRevision, facilitiesVersion: value.facilitiesVersion, conflicts,
  };
}

function candidate(value: unknown, ranked: boolean, index: number): SavedCandidate {
  if (!record(value) || !id(value.candidateId) || !status(value.validationStatus)) throw invalid();
  const proposedMoves = moves(value.moves);
  const kind = value.kind === undefined && proposedMoves.length === 1 ? "direct" : value.kind;
  if (!["direct", "relocation", "swap", "chain"].includes(String(kind))
      || proposedMoves.length === 1 && kind !== "direct"
      || proposedMoves.length === 2 && !["relocation", "swap"].includes(String(kind))
      || proposedMoves.length === 3 && kind !== "chain") throw invalid();
  const result: SavedCandidate = {
    candidateId: value.candidateId, kind: kind as SavedCandidate["kind"], validationStatus: value.validationStatus,
    displacedExistingSessions: proposedMoves.length - 1, moves: proposedMoves, reasons: texts(value.reasons),
  };
  if (ranked) {
    if (value.rank !== index + 1 || !numeric(value.cost) || !record(value.costBreakdown)) throw invalid();
    const counts = components(value.costBreakdown);
    const weightedCosts = components(value.costBreakdown.weightedCosts, true);
    const total = componentFields.reduce((sum, key) => sum + weightedCosts[key], 0);
    if (counts.displacedExistingSessions !== proposedMoves.length - 1 || Math.abs(total - value.cost) > 0.000001) throw invalid();
    result.rank = value.rank as number;
    result.cost = value.cost;
    result.costBreakdown = { ...counts, weightedCosts };
  } else if (value.displacedExistingSessions !== proposedMoves.length - 1) throw invalid();
  if (value.validationEvidence !== undefined) result.evidence = evidence(value.validationEvidence);
  return result;
}

export function parseStoredRun(value: unknown, expectedRunId: string): StoredRun {
  if (!isStoredRunId(expectedRunId) || !record(value) || value.schemaVersion !== 1 || value.historical !== true
      || value.runId !== expectedRunId || !Object.hasOwn(scopes, String(value.operation))
      || !["completed", "truncated", "error"].includes(String(value.status))
      || !timestamp(value.createdAt) || !timestamp(value.completedAt) || Date.parse(value.completedAt) < Date.parse(value.createdAt)
      || !numeric(value.elapsedMs) || !id(value.scenarioId) || !count(value.scenarioRevision)
      || !(value.facilitiesVersion === null || id(value.facilitiesVersion)) || !(value.mode === null || mode(value.mode))
      || !(value.scoringVersion === null || id(value.scoringVersion))
      || !count(value.candidateCount) || value.candidateCount > 50 || !count(value.validatedCount) || value.validatedCount > value.candidateCount) throw invalid();
  let limits: StoredRun["limits"] = null;
  if (value.limits !== null) {
    if (!record(value.limits) || !count(value.limits.maxCandidates) || value.limits.maxCandidates < 1 || value.limits.maxCandidates > 50
        || !count(value.limits.timeoutMs) || value.limits.timeoutMs < 1 || value.limits.timeoutMs > 10000) throw invalid();
    limits = { maxCandidates: value.limits.maxCandidates, timeoutMs: value.limits.timeoutMs };
  }
  const operation = value.operation as SavedOperation;
  const result: StoredRun = {
    runId: expectedRunId, operation, status: value.status as StoredRun["status"],
    createdAt: value.createdAt, completedAt: value.completedAt, elapsedMs: value.elapsedMs,
    scenarioId: value.scenarioId, scenarioRevision: value.scenarioRevision, facilitiesVersion: value.facilitiesVersion,
    mode: value.mode, scoringVersion: value.scoringVersion, limits,
    candidateCount: value.candidateCount, validatedCount: value.validatedCount,
    candidates: [], reasons: [], error: null,
  };
  if (result.status === "error") {
    const error = value.error;
    if (value.response !== null || result.candidateCount !== 0 || result.validatedCount !== 0 || !record(error)
        || !count(error.status) || error.status < 400 || error.status > 599 || !id(error.code)
        || !text(error.message) || !id(error.traceId)) throw invalid();
    result.error = { status: error.status, code: error.code, message: error.message, traceId: error.traceId };
    return result;
  }
  const response = value.response;
  if (value.error !== null || !record(response) || response.runId !== expectedRunId || response.scope !== scopes[operation]
      || response.mode !== result.mode || !mode(response.mode) || response.scenarioId !== result.scenarioId
      || response.scenarioRevision !== result.scenarioRevision || response.facilitiesVersion !== result.facilitiesVersion
      || !id(response.facilitiesVersion) || !status(response.validationStatus)) throw invalid();
  const ranked = operation === "score" || operation === "validate";
  if (!ranked && (typeof response.truncated !== "boolean" || (result.status === "truncated") !== response.truncated)
      || ranked && result.status !== "completed" || operation !== "validate" && response.validationStatus !== "pending") throw invalid();
  const list = ranked ? response.rankedCandidates : response.candidates;
  if (!Array.isArray(list) || list.length !== result.candidateCount) throw invalid();
  result.candidates = list.map((item, index) => candidate(item, ranked, index));
  if (new Set(result.candidates.map((item) => item.candidateId)).size !== result.candidates.length) throw invalid();
  result.reasons = texts(response.reasons);
  for (const item of result.candidates) {
    if (operation !== "validate" && item.validationStatus !== "pending") throw invalid();
    if (operation === "validate" && (!item.evidence || item.evidence.source !== response.validationSource)) throw invalid();
    if (item.validationStatus === "valid" && (result.mode !== "live" || response.validationSource !== "platform"
        || item.evidence?.source !== "platform" || item.evidence.reportedStatus !== "valid"
        || item.evidence.scenarioRevision !== result.scenarioRevision || item.evidence.facilitiesVersion !== result.facilitiesVersion)) throw invalid();
  }
  if (result.validatedCount !== result.candidates.filter((item) => item.validationStatus === "valid").length) throw invalid();
  return result;
}

export async function getStoredRun(runId: string, signal: AbortSignal): Promise<StoredRun> {
  if (!isStoredRunId(runId)) throw new AllocationApiError("Enter a run ID in the form run- followed by its full UUID.", "INVALID_RUN_ID");
  const response = await fetch(`/allocation/api/results/${runId}`, { method: "GET", cache: "no-store", signal });
  let value: unknown;
  try { value = await response.json(); } catch { throw invalid(); }
  if (!response.ok) {
    const code = record(value) && id(value.code) ? value.code : undefined;
    const bodyTrace = record(value) && id(value.traceId) ? value.traceId : undefined;
    const headerTrace = response.headers.get("x-request-id");
    const message = response.status === 404 ? "The saved run was not found. Check the run ID and try again."
      : code === "RUN_STORAGE_UNAVAILABLE" ? "Saved-run storage is unavailable. The allocation service needs enabled, reachable run storage."
        : "The saved run could not be loaded. Please try again.";
    throw new AllocationApiError(message, code, bodyTrace ?? (id(headerTrace) ? headerTrace : undefined));
  }
  return parseStoredRun(value, runId);
}
