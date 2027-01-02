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
  if (variant === 'relocation') sessions.push({
    sessionId: 'OUTAGE_SMALL_CLASS', lecturerId: 'LECTURER_SMALL', studentGroupId: 'GROUP_SMALL',
    roomId: 'ROOM70', registeredStudents: 40, requiredFacilities: ['projector'], requiredWorkingComputers: 0,
    startAt, endAt,
  });
  const rooms = [
    { roomId: 'A7406', seats: 80, features: ['projector'], usableComputers: 0, building: 'A7' },
    { roomId: 'ROOM70', seats: 70, features: ['projector'], usableComputers: 0, building: 'A7' },
    { roomId: 'ROOM45', seats: 45, features: ['projector'], usableComputers: 0, building: 'A7' },
  ];
  const restrictions = [{
    restrictionId: 'A7406-CLOSURE', roomId: 'A7406', kind: 'closure', startAt, endAt: closureEnd,
    unavailableFacilities: [], usableComputers: null, reason: 'Synthetic room closure for the demonstration.',
  }];
  if (variant === 'no-match') restrictions.push({
    ...restrictions[0], restrictionId: 'ROOM70-CLOSURE', roomId: 'ROOM70', reason: 'Synthetic backup room closure.',
  });
  return {
    provenance: 'isolated synthetic room-outage records', scenarioId, scenarioRevision: 1,
    facilitiesVersion: `outage-${variant}-v1`, timezone: 'Asia/Colombo',
    constraints: { allowTimeChanges: false, lecturerUnavailability: [], studentGroupUnavailability: [] },
    sessions, rooms, restrictions,
    roomLabels: { A7406: 'A7 406', ROOM70: 'Synthetic 70-seat room', ROOM45: 'Synthetic 45-seat room' },
    request: { scenarioId, scenarioRevision: 1, affectedSessionId: 'OUTAGE_TARGET', allowedMoveCount: variant === 'relocation' ? 1 : 0 },
    referenceRecords: [{ referenceId: 'SYNTHETIC_REFERENCE', roomCode: 'A7 406', weekday: 'Monday', startTime: '09:00', endTime: '11:00' }],
  };
}

module.exports = { createFixture };
