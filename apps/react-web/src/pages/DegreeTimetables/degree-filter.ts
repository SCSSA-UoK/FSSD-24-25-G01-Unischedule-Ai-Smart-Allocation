
export type ReferenceSession = {
  id?: string | null;
  originalSessionId?: string | null;
  academicYear?: string | null;
  semester?: string | null;
  yearOfStudy?: number | null;
  dayOfWeek?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  roomCode?: string | null;
  moduleCodes?: string[] | null;
  moduleTitle?: string | null;
  sessionType?: string | null;
  group?: string | null;
  reportedLecturerNames?: string[] | null;
  reportedLecturerIds?: string[] | null;
  degreeCode?: string | null;
  degreeCodes?: string[] | null;
};

export type DegreeMatch =
  | "all"
  | "explicit"
  | "module-prefix"
  | "module-group"
  | "shared-provisional";

export type DisplaySession = {
  session: ReferenceSession;
  match: DegreeMatch;
};

export type ProgrammeOption = {
  code: string;
  label: string;
};

export const STUDY_YEARS = [1, 2, 3, 4] as const;

export const DAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;

export const DEFAULT_PROGRAMMES: ProgrammeOption[] = [
  {
    code: "ALL",
    label: "All recorded sessions",
  },
  {
    code: "BECS",
    label: "BECS — Electronics & Computer Science",
  },
  {
    code: "MODULE:COSC",
    label: "COSC — Module group (not a degree)",
  },
  {
    code: "MODULE:PMAT",
    label: "PMAT — Module group (not a degree)",
  },
  {
    code: "MODULE:STAT",
    label: "STAT — Module group (not a degree)",
  },
];

// Some historical first-year modules may be shared.
// These are provisional candidates, not confirmed BECS
// programme allocations.
const BECS_SHARED_YEAR1 = new Set([
  "COSC 12033",
  "COSC 12043",
  "STAT 12643",
  "STAT 12652",
  "PMAT 12253",
  "PMAT 12242",
]);

export function normalized(value?: string | null): string {
  return (value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

export function modulePrefix(
  code?: string | null
): string | null {
  const match = normalized(code).match(
    /^([A-Z]{3,8})[\s-]*\d/
  );

  return match?.[1] || null;
}

function explicitDegrees(
  session: ReferenceSession
): string[] {
  return [
    ...(session.degreeCodes || []),
    ...(session.degreeCode ? [session.degreeCode] : []),
  ]
    .map(normalized)
    .filter(Boolean);
}

// Show the default selections, plus any other recorded
// module groups or programme tags found in MongoDB.
export function getProgrammeOptions(
  sessions: ReferenceSession[]
): ProgrammeOption[] {
  const options = [...DEFAULT_PROGRAMMES];
  const known = new Set(options.map((item) => item.code));

  const foundDegrees = new Set<string>();
  const foundModules = new Set<string>();

  for (const session of sessions) {
    for (const degree of explicitDegrees(session)) {
      foundDegrees.add(degree);
    }

    for (const code of session.moduleCodes || []) {
      const prefix = modulePrefix(code);

      if (prefix) {
        foundModules.add(prefix);
      }
    }
  }

  for (const degree of [...foundDegrees].sort()) {
    if (degree === "ALL" || degree.startsWith("MODULE:")) {
      continue;
    }

    if (!known.has(degree)) {
      options.push({
        code: degree,
        label: `${degree} — Programme-tagged`,
      });
      known.add(degree);
    }
  }

  for (const prefix of [...foundModules].sort()) {
    if (prefix === "BECS") continue;

    const code = `MODULE:${prefix}`;

    if (!known.has(code)) {
      options.push({
        code,
        label: `${prefix} — Module group (not a degree)`,
      });
      known.add(code);
    }
  }

  return options;
}

// Determine whether a session belongs in the
// currently selected view.
export function classifyDegree(
  session: ReferenceSession,
  selection: string
): DegreeMatch | null {
  const requested = normalized(selection);

  if (requested === "ALL") {
    return "all";
  }

  // Module groups are browsing categories.
  // They do NOT prove degree membership.
  if (requested.startsWith("MODULE:")) {
    const prefix = requested.slice("MODULE:".length);

    const matches = (session.moduleCodes || []).some(
      (code) => modulePrefix(code) === prefix
    );

    return matches ? "module-group" : null;
  }

  const mappedDegrees = explicitDegrees(session);

  // Explicit programme mapping, when supplied by API.
  if (mappedDegrees.length > 0) {
    return mappedDegrees.includes(requested)
      ? "explicit"
      : null;
  }

  // Legacy BECS records may be identified by code.
  if (requested === "BECS") {
    const codes = session.moduleCodes || [];

    if (
      codes.some((code) => modulePrefix(code) === "BECS")
    ) {
      return "module-prefix";
    }

    if (
      session.yearOfStudy === 1 &&
      codes.some((code) =>
        BECS_SHARED_YEAR1.has(normalized(code))
      )
    ) {
      return "shared-provisional";
    }
  }

  return null;
}

export function classifySessions(
  sessions: ReferenceSession[],
  selection: string,
  year: number
): DisplaySession[] {
  return sessions.flatMap((session) => {
    if (session.yearOfStudy !== year) return [];

    const match = classifyDegree(session, selection);

    if (!match) return [];

    return [{ session, match }];
  });
}

export function periodKey(
  session: ReferenceSession
): string {
  return JSON.stringify([
    session.academicYear?.trim() || "",
    session.semester?.trim() || "",
  ]);
}

export function periodLabel(
  session: ReferenceSession
): string {
  const academicYear =
    session.academicYear?.trim() ||
    "Academic year unknown";

  const rawSemester = session.semester?.trim();

  if (!rawSemester) {
    return `${academicYear} · Semester unknown`;
  }

  const semester = /^semester\b/i.test(rawSemester)
    ? rawSemester
    : `Semester ${rawSemester}`;

  return `${academicYear} · ${semester}`;
}

export function daySortOrder(
  value?: string | null
): number {
  const day = normalized(value);

  const index = DAYS.indexOf(
    day as (typeof DAYS)[number]
  );

  return index === -1 ? DAYS.length : index;
}

export function sortByTime(
  a: DisplaySession,
  b: DisplaySession
): number {
  return (
    normalized(a.session.startTime).localeCompare(
      normalized(b.session.startTime)
    ) ||
    normalized(a.session.moduleTitle).localeCompare(
      normalized(b.session.moduleTitle)
    ) ||
    normalized(a.session.roomCode).localeCompare(
      normalized(b.session.roomCode)
    )
  );
}

export function matchLabel(
  match: DegreeMatch
): string {
  switch (match) {
    case "explicit":
      return "Programme-tagged";

    case "module-prefix":
      return "BECS code match · provisional";

    case "module-group":
      return "Module group · not degree-verified";

    case "shared-provisional":
      return "Shared module · provisional";

    default:
      return "Reference session";
  }
}
