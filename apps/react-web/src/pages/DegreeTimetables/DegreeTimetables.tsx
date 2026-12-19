


import { Link } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  Clock3,
  GraduationCap,
  MapPin,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";

import styles from "./degree-timetables.module.css";

import {
  classifySessions,
  daySortOrder,
  DAYS,
  getProgrammeOptions,
  matchLabel,
  normalized,
  periodKey,
  periodLabel,
  sortByTime,
  STUDY_YEARS,
  type DisplaySession,
  type ReferenceSession,
} from "./degree-filter";

type DisplayMode = "week" | "list";

function prettyDay(value?: string | null): string {
  const day = normalized(value);

  if (!day) return "Unknown";

  return day.charAt(0) + day.slice(1).toLowerCase();
}

function formatTime(value?: string | null): string {
  return value?.slice(0, 5) || "--:--";
}

function getSessionKey(
  session: ReferenceSession,
  index: number
): string {
  return [
    session.id || session.originalSessionId || index,
    session.dayOfWeek,
    session.startTime,
    session.roomCode,
  ].join("-");
}

function LectureCard({
  item,
}: {
  item: DisplaySession;
}) {
  const { session, match } = item;

  return (
    <article className={styles.lectureCard}>
      <div className={styles.lectureTime}>
        <Clock3 size={14} aria-hidden="true" />

        <span>
          {formatTime(session.startTime)} –{" "}
          {formatTime(session.endTime)}
        </span>
      </div>

      <div className={styles.moduleCode}>
        {session.moduleCodes?.join(" / ") ||
          "Module code unavailable"}
      </div>

      <h3>
        {session.moduleTitle ||
          "Module title unavailable"}
      </h3>

      <div className={styles.lectureDetails}>
        <div>
          <MapPin size={14} aria-hidden="true" />
          <span>
            {session.roomCode ||
              "Room not recorded"}
          </span>
        </div>

        <div>
          <Users size={14} aria-hidden="true" />
          <span>
            {session.reportedLecturerNames?.join(", ") ||
              "Lecturer not verified"}
          </span>
        </div>

        {(session.sessionType || session.group) && (
          <div>
            <BookOpen size={14} aria-hidden="true" />
            <span>
              {[
                session.sessionType,
                session.group,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        )}
      </div>

      <div className={styles.matchLabel}>
        {matchLabel(match)}
      </div>
    </article>
  );
}

export default function DegreeTimetablesPage() {
  const [selection, setSelection] = useState("BECS");
  const [studyYear, setStudyYear] = useState(3);

  const [sessions, setSessions] = useState<
    ReferenceSession[]
  >([]);

  const [period, setPeriod] = useState("");
  const [search, setSearch] = useState("");
  const [selectedDay, setSelectedDay] = useState("ALL");

  const [mode, setMode] = useState<DisplayMode>("week");
  const [showShared, setShowShared] = useState(true);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  // Fetch sessions from Spring Boot.
  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError("");
      setSessions([]);

      try {
        const url =
          "/platform-api/reference-sessions" +
          `?yearOfStudy=${studyYear}`;

        const response = await fetch(url, {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(
            `Timetable API error (${response.status}). ` +
              "Make sure Spring Boot is running on port 8081."
          );
        }

        const data: unknown = await response.json();

        if (!Array.isArray(data)) {
          throw new Error(
            "Unexpected response from timetable API."
          );
        }

        if (!controller.signal.aborted) {
          setSessions(data as ReferenceSession[]);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load timetable."
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void load();

    return () => controller.abort();
  }, [studyYear, refresh]);

  // Build dropdown based on all fetched modules.
  const programmeOptions = useMemo(
    () => getProgrammeOptions(sessions),
    [sessions]
  );

  const selectedOption = programmeOptions.find(
    (option) => option.code === selection
  );

  const selectedName =
    selectedOption?.label || selection;

  // Apply programme or module-group filtering.
  const matchingSessions = useMemo(
    () =>
      classifySessions(
        sessions,
        selection,
        studyYear
      ),
    [sessions, selection, studyYear]
  );

  // Build academic-year / semester choices.
  const availablePeriods = useMemo(() => {
    const periods = new Map<string, string>();

    matchingSessions.forEach(({ session }) => {
      periods.set(
        periodKey(session),
        periodLabel(session)
      );
    });

    return [...periods].map(([key, label]) => ({
      key,
      label,
    })).sort((a, b) =>
      b.label.localeCompare(a.label)
    );
  }, [matchingSessions]);

  const effectivePeriod = availablePeriods.some(
    (item) => item.key === period
  )
    ? period
    : availablePeriods[0]?.key || "";

  // Limit results to the chosen academic period.
  const periodSessions = useMemo(
    () =>
      matchingSessions.filter(
        ({ session, match }) =>
          periodKey(session) === effectivePeriod &&
          (showShared ||
            match !== "shared-provisional")
      ),
    [matchingSessions, effectivePeriod, showShared]
  );

  // Search module, lecturer, room or group.
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();

    return periodSessions.filter(({ session }) => {
      if (
        selectedDay !== "ALL" &&
        normalized(session.dayOfWeek) !== selectedDay
      ) {
        return false;
      }

      if (!term) return true;

      const searchable = [
        session.moduleTitle,
        session.roomCode,
        session.sessionType,
        session.group,
        ...(session.moduleCodes || []),
        ...(session.reportedLecturerNames || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return searchable.includes(term);
    });
  }, [periodSessions, selectedDay, search]);

  const sortedSessions = useMemo(
    () =>
      [...filtered].sort(
        (a, b) =>
          daySortOrder(a.session.dayOfWeek) -
            daySortOrder(b.session.dayOfWeek) ||
          sortByTime(a, b)
      ),
    [filtered]
  );

  const daysToShow = DAYS.filter((day) => {
    if (selectedDay !== "ALL") {
      return selectedDay === day;
    }

    const isWeekday =
      DAYS.indexOf(day) < 5;

    const hasSession = filtered.some(
      ({ session }) =>
        normalized(session.dayOfWeek) === day
    );

    return isWeekday || hasSession;
  });

  const unknownDaySessions =
    selectedDay === "ALL"
      ? filtered.filter(
          ({ session }) =>
            daySortOrder(session.dayOfWeek) ===
            DAYS.length
        )
      : [];

  const uniqueModules = new Set(
    filtered.flatMap(({ session }) =>
      (session.moduleCodes || []).map(normalized)
    )
  );

  function resetFilters() {
    setSearch("");
    setSelectedDay("ALL");
  }

  return (
    <main className={styles.shell}>
      {/* HEADER */}
      <header className={styles.header}>
        <Link to="/" className={styles.brand}>
          <div className={styles.logo}>U</div>

          <div className={styles.brandText}>
            <strong>
              UniSchedule <em>AI</em>
            </strong>

            <small>
              University timetable workspace
            </small>
          </div>
        </Link>

        <Link to="/" className={styles.backLink}>
          <ArrowLeft size={16} />
          Back to dashboard
        </Link>
      </header>

      {/* INTRODUCTION */}
      <section className={styles.intro}>
        <div className={styles.introIcon}>
          <GraduationCap
            size={23}
            aria-hidden="true"
          />
        </div>

        <div>
          <p className={styles.eyebrow}>
            DEGREE & MODULE TIMETABLES
          </p>

          <h1>
            Find your <em>timetable.</em>
          </h1>

          <p className={styles.subtitle}>
            Browse weekly sessions by programme,
            module group, year of study and semester.
          </p>
        </div>
      </section>

      <Link className="us-button" to="/manage-sessions">Manage sessions</Link>
      {/* MAIN FILTERS */}
      <section
        className={styles.controls}
        aria-label="Timetable selection"
      >
        <label>
          <span>Degree / module group</span>

          <select
            value={selection}
            onChange={(event) => {
              setSelection(event.target.value);
              setPeriod("");
              resetFilters();
            }}
          >
            {programmeOptions.map((option) => (
              <option
                key={option.code}
                value={option.code}
              >
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span>Year of study</span>

          <select
            value={studyYear}
            onChange={(event) => {
              setStudyYear(
                Number(event.target.value)
              );
              setPeriod("");
              resetFilters();
            }}
          >
            {STUDY_YEARS.map((year) => (
              <option key={year} value={year}>
                Year {year}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span>Academic year / semester</span>

          <select
            value={effectivePeriod}
            disabled={!availablePeriods.length}
            onChange={(event) => {
              setPeriod(event.target.value);
              resetFilters();
            }}
          >
            {!availablePeriods.length && (
              <option value="">
                No recorded period
              </option>
            )}

            {availablePeriods.map((item) => (
              <option
                key={item.key}
                value={item.key}
              >
                {item.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className={styles.refreshButton}
          disabled={loading}
          onClick={() =>
            setRefresh((value) => value + 1)
          }
        >
          <RefreshCw size={16} />
          Refresh
        </button>
      </section>

      {/* DATA NOTICE */}
      <div className={styles.notice} role="note">
        <strong>Historical reference data.</strong>{" "}
        BECS uses provisional module-code matches.
        COSC, PMAT and STAT are module groups,
        not degree programmes. Sessions may be
        incomplete, and availability is not verified.
      </div>

      {selection === "BECS" && studyYear === 1 && (
        <label className={styles.sharedToggle}>
          <input
            type="checkbox"
            checked={showShared}
            onChange={(event) =>
              setShowShared(event.target.checked)
            }
          />

          Include provisional Year 1 shared
          modules (COSC, PMAT, STAT)
        </label>
      )}

      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}

      {!error && sessions.length >= 500 && (
        <div className={styles.notice} role="note">
          The API returned 500 sessions, which is
          its current query limit. Some records
          could be missing from this view.
        </div>
      )}

      {loading ? (
        <div
          className={styles.loading}
          role="status"
        >
          <RefreshCw size={24} />
          Loading timetable records...
        </div>
      ) : error ? null : (
        <>
          {/* SUMMARY CARDS */}
          <section className={styles.summary}>
            <div className={styles.statCard}>
              <span>Selected view</span>
              <strong>
                {selection.startsWith("MODULE:")
                  ? selection.replace(
                      "MODULE:",
                      ""
                    )
                  : selection}
              </strong>
            </div>

            <div className={styles.statCard}>
              <span>Year of study</span>
              <strong>Year {studyYear}</strong>
            </div>

            <div className={styles.statCard}>
              <span>Sessions in period</span>
              <strong>
                {periodSessions.length}
              </strong>
            </div>

            <div className={styles.statCard}>
              <span>Module codes shown</span>
              <strong>
                {uniqueModules.size}
              </strong>
            </div>
          </section>

          {/* TIMETABLE PANEL */}
          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <div>
                <p className={styles.eyebrow}>
                  WEEKLY SCHEDULE
                </p>

                <h2>
                  {selection === "ALL"
                    ? "All recorded sessions"
                    : selectedName}
                </h2>

                <p>
                  Year {studyYear} ·{" "}
                  {availablePeriods.find(
                    (item) =>
                      item.key === effectivePeriod
                  )?.label || "No recorded period"}
                </p>
              </div>

              <div
                className={styles.viewSwitch}
                role="group"
                aria-label="Select timetable view"
              >
                <button
                  type="button"
                  className={
                    mode === "week"
                      ? styles.activeView
                      : ""
                  }
                  onClick={() => setMode("week")}
                >
                  Week
                </button>

                <button
                  type="button"
                  className={
                    mode === "list"
                      ? styles.activeView
                      : ""
                  }
                  onClick={() => setMode("list")}
                >
                  List
                </button>
              </div>
            </div>

            {/* SECONDARY FILTERS */}
            <div className={styles.filterRow}>
              <label className={styles.searchBox}>
                <Search size={17} />

                <input
                  aria-label="Search timetable"
                  type="search"
                  placeholder="Search module, lecturer, room..."
                  value={search}
                  onChange={(event) =>
                    setSearch(event.target.value)
                  }
                />
              </label>

              <select
                aria-label="Filter by day"
                value={selectedDay}
                onChange={(event) =>
                  setSelectedDay(
                    event.target.value
                  )
                }
              >
                <option value="ALL">
                  All days
                </option>

                {DAYS.map((day) => (
                  <option key={day} value={day}>
                    {prettyDay(day)}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className={styles.clearButton}
                onClick={resetFilters}
              >
                Clear
              </button>
            </div>

            {/* RESULTS */}
            {!periodSessions.length ? (
              <div className={styles.emptyState}>
                <CalendarDays size={32} />

                <h3>
                  No matching sessions found
                </h3>

                <p>
                  There are no recorded classes
                  for this selection and year.
                  Try another module group or
                  academic period.
                </p>
              </div>
            ) : !filtered.length ? (
              <div className={styles.emptyState}>
                <Search size={30} />

                <h3>
                  Nothing matches your filters
                </h3>

                <p>
                  Try another day, room,
                  module or lecturer.
                </p>
              </div>
            ) : mode === "week" ? (
              /* WEEK VIEW */
              <div
                className={`${styles.weekGrid} ${
                  selectedDay !== "ALL"
                    ? styles.singleDay
                    : ""
                }`}
              >
                {daysToShow.map((day) => {
                  const entries = filtered
                    .filter(
                      ({ session }) =>
                        normalized(
                          session.dayOfWeek
                        ) === day
                    )
                    .sort(sortByTime);

                  return (
                    <section
                      key={day}
                      className={styles.dayColumn}
                    >
                      <header
                        className={styles.dayHeader}
                      >
                        <strong>
                          {prettyDay(day)}
                        </strong>

                        <small>
                          {entries.length}{" "}
                          {entries.length === 1
                            ? "class"
                            : "classes"}
                        </small>
                      </header>

                      <div
                        className={styles.dayContent}
                      >
                        {entries.length ? (
                          entries.map(
                            (item, index) => (
                              <LectureCard
                                key={getSessionKey(
                                  item.session,
                                  index
                                )}
                                item={item}
                              />
                            )
                          )
                        ) : (
                          <p
                            className={
                              styles.noClasses
                            }
                          >
                            No documented
                            sessions
                          </p>
                        )}
                      </div>
                    </section>
                  );
                })}

                {unknownDaySessions.length > 0 && (
                  <section
                    className={styles.dayColumn}
                  >
                    <header
                      className={styles.dayHeader}
                    >
                      <strong>
                        Day unknown
                      </strong>

                      <small>
                        {unknownDaySessions.length}{" "}
                        classes
                      </small>
                    </header>

                    <div
                      className={styles.dayContent}
                    >
                      {[...unknownDaySessions]
                        .sort(sortByTime)
                        .map((item, index) => (
                          <LectureCard
                            key={getSessionKey(
                              item.session,
                              index
                            )}
                            item={item}
                          />
                        ))}
                    </div>
                  </section>
                )}
              </div>
            ) : (
              /* LIST VIEW */
              <div className={styles.tableScroll}>
                <table
                  className={styles.timetableTable}
                >
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th>Time</th>
                      <th>Module</th>
                      <th>Room</th>
                      <th>Lecturer</th>
                      <th>Group</th>
                    </tr>
                  </thead>

                  <tbody>
                    {sortedSessions.map(
                      ({ session }, index) => (
                        <tr
                          key={getSessionKey(
                            session,
                            index
                          )}
                        >
                          <td>
                            {prettyDay(
                              session.dayOfWeek
                            )}
                          </td>

                          <td>
                            {formatTime(
                              session.startTime
                            )}
                            {" – "}
                            {formatTime(
                              session.endTime
                            )}
                          </td>

                          <td>
                            <strong>
                              {session.moduleTitle ||
                                "Unknown module"}
                            </strong>

                            <small>
                              {session.moduleCodes?.join(
                                " / "
                              ) || "Code unavailable"}
                            </small>
                          </td>

                          <td>
                            {session.roomCode ||
                              "Not recorded"}
                          </td>

                          <td>
                            {session.reportedLecturerNames?.join(
                              ", "
                            ) ||
                              "Not verified"}
                          </td>

                          <td>
                            {session.group || "—"}
                          </td>
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <footer className={styles.footer}>
        UniSchedule AI · Historical timetable
        reference · Not for official scheduling
      </footer>
    </main>
  );
}
