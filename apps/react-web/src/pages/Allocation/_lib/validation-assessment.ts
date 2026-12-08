import { AllocationApiError } from "./client";
import type { DataMode, RoomMove } from "./types";

type Status = "pending" | "valid" | "invalid" | "stale";
type Components = { displacedExistingSessions: number; timeChangedSessions: number; buildingChangedSessions: number; totalUnusedSeats: number };
type Conflict = { code: string; message: string; sessionIds: string[] };
type Evidence = {
  source: "fixture" | "platform"; reportedStatus: "valid" | "invalid" | "stale";
  validationReference: string; validatedAt: string; scenarioRevision: number; facilitiesVersion: string; conflicts: Conflict[];
};
export type CandidateAssessment = Evidence & { candidateId: string; status: Status };
type Context = {
  mode: DataMode; scenarioId: string; scenarioRevision: number; facilitiesVersion: string;
  candidate: { candidateId: string; kind: string; moves: RoomMove[]; cost: number; costBreakdown: Components & { weightedCosts: Components } };
};

const fields = ["displacedExistingSessions", "timeChangedSessions", "buildingChangedSessions", "totalUnusedSeats"] as const;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value);
const invalid = () => new AllocationApiError("The returned Platform evidence does not match this plan, its versions or its fresh validation state. Request validation again.", "INVALID_VALIDATION_EVIDENCE");

function datedTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      || !Number.isFinite(Date.parse(value))) return false;
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.slice(0, 10);
}

function sameMoves(value: unknown, expected: RoomMove[]) {
  return Array.isArray(value) && value.length === expected.length
    && new Set(value.map((move) => record(move) ? move.sessionId : undefined)).size === value.length
    && value.every((move) => record(move) && expected.some((known) => move.sessionId === known.sessionId
      && move.fromRoomId === known.fromRoomId && move.toRoomId === known.toRoomId
      && move.startAt === known.startAt && move.endAt === known.endAt));
}

function boundCandidate(value: unknown, context: Context): value is Record<string, unknown> {
  if (!record(value) || value.candidateId !== context.candidate.candidateId || value.kind !== context.candidate.kind
      || value.rank !== 1 || value.cost !== context.candidate.cost || !sameMoves(value.moves, context.candidate.moves)
      || !record(value.costBreakdown) || !record(value.costBreakdown.weightedCosts)
      || !Array.isArray(value.reasons) || !value.reasons.every((reason) => typeof reason === "string" && reason.length <= 2000)) return false;
  const breakdown = value.costBreakdown;
  const weighted = value.costBreakdown.weightedCosts;
  return fields.every((field) => breakdown[field] === context.candidate.costBreakdown[field]
    && record(weighted) && weighted[field] === context.candidate.costBreakdown.weightedCosts[field]);
}

function parseEvidence(value: unknown, source: Evidence["source"]): Evidence {
  if (!record(value) || value.source !== source || !["valid", "invalid", "stale"].includes(String(value.reportedStatus))
      || !id(value.validationReference) || !datedTimestamp(value.validatedAt)
      || !Number.isSafeInteger(value.scenarioRevision) || Number(value.scenarioRevision) < 0
      || !id(value.facilitiesVersion) || !Array.isArray(value.conflicts) || value.conflicts.length > 100
      || !value.conflicts.every((conflict) => record(conflict) && id(conflict.code) && typeof conflict.message === "string"
        && conflict.message.length <= 500 && /\S/.test(conflict.message) && Array.isArray(conflict.sessionIds)
        && conflict.sessionIds.length <= 20 && conflict.sessionIds.every(id))) throw invalid();
  const conflicts = value.conflicts as Conflict[];
  if (value.reportedStatus === "valid" && conflicts.length !== 0 || value.reportedStatus === "invalid" && conflicts.length === 0) throw invalid();
  return {
    source, reportedStatus: value.reportedStatus as Evidence["reportedStatus"],
    validationReference: value.validationReference, validatedAt: value.validatedAt,
    scenarioRevision: Number(value.scenarioRevision), facilitiesVersion: value.facilitiesVersion,
    conflicts: structuredClone(conflicts),
  };
}

export function parseValidationAssessment(value: unknown, context: Context, checkedAt = Date.now()): CandidateAssessment {
  const source = context.mode === "live" ? "platform" : "fixture";
  if (!Number.isFinite(checkedAt) || !record(value) || !id(value.runId) || value.mode !== context.mode || value.scope !== "platform-validation"
      || value.scenarioId !== context.scenarioId || value.scenarioRevision !== context.scenarioRevision
      || value.facilitiesVersion !== context.facilitiesVersion || value.validationSource !== source
      || !Array.isArray(value.rankedCandidates) || value.rankedCandidates.length !== 1
      || !Array.isArray(value.validatedCandidates)) throw invalid();
  const candidate = value.rankedCandidates[0];
  if (!boundCandidate(candidate, context)) throw invalid();
  const evidence = parseEvidence(candidate.validationEvidence, source);
  const age = checkedAt - Date.parse(evidence.validatedAt);
  const stale = evidence.scenarioRevision !== context.scenarioRevision || evidence.facilitiesVersion !== context.facilitiesVersion
    || age > 60000 || age < -5000;
  const status: Status = stale ? "stale" : source === "fixture" && evidence.reportedStatus === "valid" ? "pending" : evidence.reportedStatus;
  if (candidate.validationStatus !== status
      || context.mode === "live" && value.validationStatus !== status
      || context.mode === "fixture" && value.validationStatus !== "pending" && value.validationStatus !== status) throw invalid();
  const expectedValid = source === "platform" && status === "valid";
  if (value.validatedCandidates.length !== (expectedValid ? 1 : 0)) throw invalid();
  if (expectedValid) {
    const accepted = value.validatedCandidates[0];
    if (!boundCandidate(accepted, context) || accepted.validationStatus !== "valid"
        || JSON.stringify(parseEvidence(accepted.validationEvidence, source)) !== JSON.stringify(evidence)) throw invalid();
  }
  return { candidateId: context.candidate.candidateId, status, ...evidence };
}
