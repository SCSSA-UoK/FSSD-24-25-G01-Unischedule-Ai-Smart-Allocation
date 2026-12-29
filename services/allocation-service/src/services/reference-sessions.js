const path = require('node:path');
const { z } = require('zod');
const { AllocationInputError, ID_PATTERN } = require('../validation/allocation-input');

const MAX_SESSIONS = 500;
const id = z.string().regex(ID_PATTERN);
const text = z.string().max(500).nullable().optional().transform((value) => value ?? null);
const flag = z.boolean().nullable().optional().transform((value) => value ?? null);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().optional().transform((value) => value ?? null);
const words = z.array(z.string().min(1).max(100)).max(100).nullable().optional().transform((value) => value ?? []);
const optionalIds = z.array(id).max(100).refine((values) => new Set(values).size === values.length)
  .nullable().optional().transform((value) => value ?? null);
const requirementCount = (minimum) => z.number().int().min(minimum).max(100000)
  .nullable().optional().transform((value) => value ?? null);
const SessionSchema = z.object({
  id, originalSessionId: text, academicYear: text, semester: text,
  yearOfStudy: z.number().int().min(1).max(20).nullable().optional().transform((value) => value ?? null),
  dayOfWeek: text, startTime: text, endTime: text, roomCode: text,
  moduleCodes: words, moduleTitle: text, sessionType: text, group: text,
  reportedLecturerIds: z.array(id).max(100).nullable().optional().transform((value) => value ?? []),
  lecturerAssignmentStatus: text, roomOccupancyKnown: flag, studentGroupsVerified: flag,
  sourceFile: text, sourceRevision: text, simulationOnly: flag, facultyAuthorizedForLiveUse: flag,
  editVersion: count, registeredStudents: requirementCount(1), requiredFacilities: optionalIds,
  requiredWorkingComputers: requirementCount(0), studentGroupIds: optionalIds,
});
const StatusSchema = z.object({
  lecturers: count, referenceSessions: count, courseAssociations: count, officialTimetable: flag,
});
const SessionsSchema = z.array(SessionSchema).max(MAX_SESSIONS).refine(
  (sessions) => new Set(sessions.map((session) => session.id)).size === sessions.length,
);

function missingFacts(session) {
  const missing = [
    { code: 'DATED_OCCURRENCE_REQUIRED', message: 'A verified dated occurrence is needed; weekday and clock times do not identify a calendar date.' },
    { code: 'VERIFIED_ROOM_FACTS_REQUIRED', message: 'Verified room capacities, facilities and working computers are required; a room code is only an identifier.' },
    { code: 'VERSIONED_SCENARIO_REQUIRED', message: 'A versioned dated scenario and current room restrictions are required; sourceRevision is source provenance.' },
    { code: 'LECTURER_CONSTRAINTS_REQUIRED', message: 'Reported lecturer IDs do not establish verified availability for the dated interval.' },
    { code: 'STUDENT_GROUP_CONSTRAINTS_REQUIRED', message: session.studentGroupIds?.length && session.studentGroupsVerified === true
      ? 'Recorded student-group IDs still require dated availability constraints.'
      : 'Verified student-group identities and dated availability constraints are required.' },
  ];
  if (session.registeredStudents === null) {
    missing.push({ code: 'ENROLLMENT_REQUIRED', message: 'Registered student count is not recorded.' });
  }
  if (session.requiredFacilities === null || session.requiredWorkingComputers === null) {
    missing.push({ code: 'SESSION_REQUIREMENTS_REQUIRED', message: 'Required facilities and working-computer requirements are not completely recorded.' });
  }
  if (session.roomCode === null || session.roomCode === '' || session.roomOccupancyKnown !== true) {
    missing.push({ code: 'ROOM_OCCUPANCY_UNVERIFIED', message: 'The record does not establish a known room assignment and complete room availability.' });
  }
  if (session.facultyAuthorizedForLiveUse !== true) {
    missing.push({ code: 'LIVE_USE_UNAUTHORIZED', message: 'The source does not establish faculty authorization for live scheduling use.' });
  }
  return missing;
}

function projectReferenceData(raw, { now = () => new Date() } = {}) {
  const sessionsResult = SessionsSchema.safeParse(raw?.sessions);
  const statusResult = StatusSchema.safeParse(raw?.status);
  if (!sessionsResult.success || !statusResult.success) {
    throw new AllocationInputError(502, 'PLATFORM_REFERENCE_INVALID_RESPONSE', 'Platform returned unusable reference data.');
  }
  const sessions = sessionsResult.data.map((session) => ({
    ...session,
    // Never expose an imported workstation/user directory or unstructured source notes.
    sourceFile: session.sourceFile === null ? null : path.win32.basename(path.posix.basename(session.sourceFile)),
    readiness: { canSearch: false, missing: missingFacts(session) },
  }));
  const status = statusResult.data;
  const countMatchesReported = status.referenceSessions !== null && status.referenceSessions === sessions.length;
  const warnings = [
    'This read-only reference connection does not generate candidates, establish allocation readiness or change timetable records.',
    'Weekly times require a dated occurrence. Requirement fields are shown as reported and do not establish verified allocation readiness.',
    'Known imported room assignments and reported lecturer IDs do not establish complete room, lecturer or student-group availability.',
    'Source revisions describe imported provenance and editVersion identifies one reference-row edit, not an authoritative scenario revision; records from different source revisions remain visible together.',
  ];
  if (sessions.some((session) => session.registeredStudents === null || session.requiredFacilities === null || session.requiredWorkingComputers === null)) {
    warnings.push('Some reference records still lack enrollment or complete equipment/computer requirements.');
  }
  if (status.officialTimetable !== true) warnings.push('Platform does not mark this collection as an official timetable.');
  if (status.referenceSessions === null) warnings.push('Platform did not report the source collection total; returned-record completeness is unknown.');
  else if (!countMatchesReported) warnings.push('Returned session count differs from the reported source total; the read may be capped or the source may have changed.');
  if (sessions.length === MAX_SESSIONS) warnings.push('The Platform reference endpoint caps lists at 500 records; count agreement does not prove this read is a complete timetable.');
  return {
    source: 'platform-reference', purpose: 'reference-only', fetchedAt: new Date(now()).toISOString(),
    officialTimetable: status.officialTimetable,
    counts: {
      lecturers: status.lecturers, referenceSessions: status.referenceSessions,
      courseAssociations: status.courseAssociations, receivedSessions: sessions.length,
    },
    countMatchesReported, warnings, sessions,
  };
}

async function getReferenceSessions(referenceClient, { signal, now } = {}) {
  if (!referenceClient || typeof referenceClient.getReferenceData !== 'function') {
    throw new AllocationInputError(503, 'PLATFORM_REFERENCE_UNAVAILABLE', 'Platform reference data is unavailable.');
  }
  let raw;
  try {
    raw = await referenceClient.getReferenceData({ signal });
  } catch (error) {
    if (error instanceof AllocationInputError) throw error;
    throw new AllocationInputError(503, 'PLATFORM_REFERENCE_UNAVAILABLE', 'Platform reference data is unavailable.');
  }
  return projectReferenceData(raw, { now });
}

module.exports = { MAX_SESSIONS, projectReferenceData, getReferenceSessions };
