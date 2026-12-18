import { AllocationApiError } from "./client";
import type { RoomCandidate, RoomMove, SearchRequest, SearchResponse, SearchResult } from "./types";

const STORAGE_KEY = "unischedule.allocation.comparison.v1";
const MAX_DRAFT_SIZE = 1024 * 1024;
export type ComparisonDraft = { schemaVersion: 1; request: SearchRequest; result: SearchResult };

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value);
const integer = (value: unknown, min: number, max: number): value is number => Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
const timestamp = (value: unknown): value is string => typeof value === "string" && value.length <= 30
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
const textList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 20
  && value.every((item) => typeof item === "string" && item.length <= 2000);
const invalid = () => new AllocationApiError("The temporary comparison is invalid. Return to the explorer and run a new search.", "INVALID_COMPARISON_DRAFT");

function projectDraft(value: unknown): ComparisonDraft {
  if (!record(value) || value.schemaVersion !== 1 || !record(value.request) || !record(value.result) || !record(value.result.data)) throw invalid();
  const request = value.request;
  const result = value.result;
  const data = value.result.data;
  if (!id(request.scenarioId) || !integer(request.scenarioRevision, 0, Number.MAX_SAFE_INTEGER)
      || !id(request.affectedSessionId) || !integer(request.allowedMoveCount, 0, 3)
      || !record(request.limits) || !integer(request.limits.maxCandidates, 1, 50) || !integer(request.limits.timeoutMs, 1, 10000)
      || data.mode !== "fixture" && data.mode !== "live" || data.validationStatus !== "pending"
      || !["direct-only", "single-displacement", "bounded-multi-step"].includes(String(data.scope))
      || !id(data.runId) || data.scenarioId !== request.scenarioId || data.scenarioRevision !== request.scenarioRevision
      || !id(data.facilitiesVersion) || typeof data.truncated !== "boolean" || !textList(data.reasons)
      || !Array.isArray(data.candidates) || data.candidates.length > request.limits.maxCandidates) throw invalid();
  const candidateIds = new Set<string>();
  const candidates = data.candidates.map((candidate): RoomCandidate => {
    if (!record(candidate) || !id(candidate.candidateId) || candidateIds.has(candidate.candidateId)
        || candidate.validationStatus !== "pending" || !integer(candidate.displacedExistingSessions, 0, 2)
        || !textList(candidate.reasons) || !Array.isArray(candidate.moves) || candidate.moves.length < 1 || candidate.moves.length > 3
        || candidate.moves.length !== candidate.displacedExistingSessions + 1
        || candidate.kind !== undefined && !["direct", "relocation", "swap", "chain"].includes(String(candidate.kind))) throw invalid();
    candidateIds.add(candidate.candidateId);
    const sessions = new Set<string>();
    const moves = candidate.moves.map((move): RoomMove => {
      if (!record(move) || !id(move.sessionId) || sessions.has(move.sessionId) || move.fromRoomId !== null && !id(move.fromRoomId)
          || !id(move.toRoomId) || move.fromRoomId === move.toRoomId || !timestamp(move.startAt) || !timestamp(move.endAt)
          || Date.parse(move.endAt) <= Date.parse(move.startAt)) throw invalid();
      sessions.add(move.sessionId);
      return { sessionId: move.sessionId, fromRoomId: move.fromRoomId as string | null, toRoomId: move.toRoomId, startAt: move.startAt, endAt: move.endAt };
    });
    if (!sessions.has(request.affectedSessionId as string)) throw invalid();
    return {
      candidateId: candidate.candidateId, validationStatus: "pending", displacedExistingSessions: candidate.displacedExistingSessions,
      ...(candidate.kind === undefined ? {} : { kind: candidate.kind as RoomCandidate["kind"] }),
      moves, reasons: [...candidate.reasons],
    };
  });
  const persistence = ["enabled", "disabled", "unknown"].includes(String(result.persistence))
    ? result.persistence as SearchResult["persistence"] : "unknown";
  return {
    schemaVersion: 1,
    request: {
      scenarioId: request.scenarioId, scenarioRevision: request.scenarioRevision, affectedSessionId: request.affectedSessionId,
      allowedMoveCount: request.allowedMoveCount, limits: { maxCandidates: request.limits.maxCandidates, timeoutMs: request.limits.timeoutMs },
    },
    result: {
      data: {
        runId: data.runId, mode: data.mode, scope: data.scope as SearchResponse["scope"], validationStatus: "pending",
        scenarioId: request.scenarioId, scenarioRevision: request.scenarioRevision, facilitiesVersion: data.facilitiesVersion,
        truncated: data.truncated, candidates, roomChecks: [], reasons: [...data.reasons],
      },
      persistence,
      storedUrl: persistence === "enabled" && result.storedUrl === `/allocation/api/results/${data.runId}` ? result.storedUrl : null,
    },
  };
}

export function saveComparisonDraft(request: SearchRequest, result: SearchResult): void {
  const text = JSON.stringify(projectDraft({ schemaVersion: 1, request, result }));
  if (text.length > MAX_DRAFT_SIZE) throw invalid();
  try { window.sessionStorage.setItem(STORAGE_KEY, text); }
  catch { throw new AllocationApiError("This browser could not save a temporary comparison. Allow session storage and try again.", "COMPARISON_STORAGE_UNAVAILABLE"); }
}

export function loadComparisonDraft(): ComparisonDraft | null {
  let text: string | null;
  try { text = window.sessionStorage.getItem(STORAGE_KEY); }
  catch { throw new AllocationApiError("This browser could not read the temporary comparison. Return to the explorer and try again.", "COMPARISON_STORAGE_UNAVAILABLE"); }
  if (text === null) return null;
  if (text.length > MAX_DRAFT_SIZE) throw invalid();
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw invalid(); }
  return projectDraft(value);
}
