export type Session = {
  id?: string;
  originalSessionId?: string;
  dayOfWeek?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  roomCode?: string | null;
  moduleCodes?: string[] | null;
  moduleTitle?: string | null;
  sessionType?: string | null;
  group?: string | null;
  academicYear?: string | null;
  yearOfStudy?: number | null;
  reportedLecturerIds?: string[] | null;
  lecturerAssignmentStatus?: string | null;
  reportedLecturerNames?: string[] | null;
};

