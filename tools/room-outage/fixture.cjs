// Owned synthetic records for regression checks. Never import or seed faculty data.
const startAt = '2027-01-11T09:00:00+05:30';
const endAt = '2027-01-11T11:00:00+05:30';
const closureEnd = '2027-01-11T12:00:00+05:30';

function createFixture(variant = 'direct') {
  if (!['direct', 'relocation', 'no-match'].includes(variant)) throw Error('Unknown outage fixture variant.');
  const scenarioId = `room-outage-2027-01-11-${variant}`;
  const sessions = [{
    sessionId: 'OUTAGE_TARGET', lecturerId: 'LECTURER_TARGET', studentGroupId: 'GROUP_TARGET',
    roomId: 'A7406', registeredStudents: 60, requiredFacilities: ['projector'], requiredWorkingComputers: 0,
    startAt, endAt,
  }];
  if (variant === 'direct') sessions.push({
    ...sessions[0], sessionId: 'OUTAGE_AFTER', startAt: closureEnd, endAt: '2027-01-11T13:00:00+05:30',
  });
  if (variant === 'relocation') sessions.push({
    sessionId: 'OUTAGE_SMALL_CLASS', lecturerId: 'LECTURER_SMALL', studentGroupId: 'GROUP_SMALL',
    roomId: 'A11201', registeredStudents: 25, requiredFacilities: ['projector'], requiredWorkingComputers: 0,
    startAt, endAt,
  });
  const rooms = [
    { roomId: 'A7406', seats: 80, features: ['projector'], usableComputers: 0, building: 'A7' },
    { roomId: 'A11201', seats: 80, features: ['projector'], usableComputers: 0, building: 'A11' },
    { roomId: 'A7308', seats: 30, features: ['projector'], usableComputers: 0, building: 'A7' },
    { roomId: 'A11207', seats: 100, features: [], usableComputers: 0, building: 'A11' },
  ];
  const restrictions = [{
    restrictionId: 'A7406-CLOSURE', roomId: 'A7406', kind: 'closure', startAt, endAt: closureEnd,
    unavailableFacilities: [], usableComputers: null, reason: 'Emergency maintenance',
  }];
  if (variant === 'no-match') restrictions.push({
    ...restrictions[0], restrictionId: 'A11201-CLOSURE', roomId: 'A11201', reason: 'Synthetic backup room closure.',
  });
  return {
    name: 'Faculty of Science Room Outage Demonstration', moduleCode: 'TEST-CS-301',
    // No per-room availability flag exists in the consumer schema.
    unpublished: [{ code: 'A7 309', platformRoomId: 'A7309', capacity: null, availability: 'unknown' }],
    provenance: 'isolated synthetic room-outage records', scenarioId, scenarioRevision: 1,
    facilitiesVersion: `outage-${variant}-v1`, timezone: 'Asia/Colombo',
    constraints: { allowTimeChanges: false, lecturerUnavailability: [], studentGroupUnavailability: [] },
    sessions, rooms, restrictions,
    roomLabels: { A7406: 'A7 406', A11201: 'A11 201', A7308: 'A7 308', A11207: 'A11 207' },
    request: { scenarioId, scenarioRevision: 1, affectedSessionId: 'OUTAGE_TARGET', allowedMoveCount: variant === 'relocation' ? 1 : 0 },
    referenceRecords: [{ referenceId: 'SYNTHETIC_REFERENCE', roomCode: 'A7 406', weekday: 'Monday', startTime: '09:00', endTime: '11:00' }],
  };
}

module.exports = { createFixture };
