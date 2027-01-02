import { AllocationApiError, parseDependencyDetails, responseSourceMode } from "./client";

export type PlatformReferenceSession = {
  id: string;
  editVersion: number | null;
  registeredStudents: number | null;
  requiredFacilities: string[] | null;
  requiredWorkingComputers: number | null;
  studentGroupIds: string[] | null;
  originalSessionId: string | null;
  academicYear: string | null;
  semester: string | null;
  yearOfStudy: number | null;
  dayOfWeek: string | null;
  startTime: string | null;
  endTime: string | null;
  roomCode: string | null;
  moduleCodes: string[];
  moduleTitle: string | null;
  sessionType: string | null;
  group: string | null;
  reportedLecturerIds: string[];
  lecturerAssignmentStatus: string | null;
  roomOccupancyKnown: boolean | null;
  studentGroupsVerified: boolean | null;
  sourceFile: string | null;
  sourceRevision: string | null;
  simulationOnly: boolean | null;
  facultyAuthorizedForLiveUse: boolean | null;
  readiness: { canSearch: false; missing: { code: string; message: string }[] };
};

export type PlatformReferenceRecords = {
  source: "platform-reference";
  purpose: "reference-only";
  fetchedAt: string;
  officialTimetable: boolean | null;
  counts: {
    lecturers: number | null;
    referenceSessions: number | null;
    courseAssociations: number | null;
    receivedSessions: number;
  };
  countMatchesReported: boolean;
  warnings: string[];
  sessions: PlatformReferenceSession[];
};

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length <= 4000;
const nullableText = (value: unknown) => value === null || text(value);
const nullableFlag = (value: unknown) => value === null || typeof value === "boolean";
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const nullableCount = (value: unknown) => value === null || count(value);
const strings = (value: unknown): value is string[] => Array.isArray(value)
  && value.length <= 100 && value.every(text);
const nullableFields = [
  "originalSessionId", "academicYear", "semester", "dayOfWeek", "startTime", "endTime", "roomCode",
  "moduleTitle", "sessionType", "group", "lecturerAssignmentStatus", "sourceFile", "sourceRevision",
];
const flagFields = ["roomOccupancyKnown", "studentGroupsVerified", "simulationOnly", "facultyAuthorizedForLiveUse"];

function validSession(value: unknown): value is PlatformReferenceSession {
  return record(value) && text(value.id) && value.id.trim().length > 0 && value.id.length <= 200
    && nullableFields.every((field) => nullableText(value[field]))
    && nullableCount(value.yearOfStudy) && strings(value.moduleCodes) && strings(value.reportedLecturerIds)
    && nullableCount(value.editVersion)
    && (value.registeredStudents === null || count(value.registeredStudents) && value.registeredStudents > 0)
    && nullableCount(value.requiredWorkingComputers)
    && (value.requiredFacilities === null || strings(value.requiredFacilities))
    && (value.studentGroupIds === null || strings(value.studentGroupIds))
    && flagFields.every((field) => nullableFlag(value[field]))
    && record(value.readiness) && value.readiness.canSearch === false
    && Array.isArray(value.readiness.missing) && value.readiness.missing.length <= 100
    && value.readiness.missing.every((item) => record(item) && text(item.code) && item.code.trim().length > 0
      && text(item.message) && item.message.trim().length > 0);
}

export async function getReferenceRecords(signal: AbortSignal): Promise<PlatformReferenceRecords> {
  const response = await fetch("/allocation/api/reference-sessions", { signal, cache: "no-store" });
  const sourceMode = responseSourceMode(response.headers);
  let data: unknown;
  try { data = await response.json(); } catch {
    throw new AllocationApiError("The imported-records service returned an unexpected response.");
  }
  if (!response.ok) {
    throw new AllocationApiError(
      record(data) && text(data.message) ? data.message : "Imported Platform records could not be loaded.",
      record(data) && text(data.code) ? data.code : undefined,
      record(data) && text(data.traceId) ? data.traceId : response.headers.get("x-request-id") ?? undefined,
      sourceMode, record(data) ? parseDependencyDetails(data.details) : undefined,
    );
  }
  if (!record(data) || data.source !== "platform-reference" || data.purpose !== "reference-only"
      || !text(data.fetchedAt) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(data.fetchedAt) || !Number.isFinite(Date.parse(data.fetchedAt))
      || !nullableFlag(data.officialTimetable) || !record(data.counts)
      || !nullableCount(data.counts.lecturers) || !nullableCount(data.counts.referenceSessions)
      || !nullableCount(data.counts.courseAssociations) || !count(data.counts.receivedSessions)
      || typeof data.countMatchesReported !== "boolean" || !strings(data.warnings)
      || data.countMatchesReported !== (data.counts.referenceSessions !== null
        && data.counts.referenceSessions === data.counts.receivedSessions)
      || !Array.isArray(data.sessions) || data.sessions.length > 500 || !data.sessions.every(validSession)
      || data.counts.receivedSessions !== data.sessions.length
      || new Set(data.sessions.map((item) => item.id)).size !== data.sessions.length) {
    throw new AllocationApiError("The imported-records service returned an unexpected response.");
  }
  return data as PlatformReferenceRecords;
}
