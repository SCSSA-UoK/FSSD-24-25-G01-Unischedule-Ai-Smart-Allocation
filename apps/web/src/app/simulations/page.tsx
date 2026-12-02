
"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Plus,
  RefreshCw,
  Trash2,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  GitCompareArrows,
  CalendarDays,
  Search,
  ArrowRight,
} from "lucide-react";
import styles from "./simulations.module.css";

type Move = {
  sessionId: string;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  roomCode: string;
};

type Scenario = {
  id: string;
  name: string;
  description?: string | null;
  academicYear: string;
  semester: string;
  moves?: Move[];
};

type ReferenceSession = {
  id: string;
  academicYear: string;
  semester: string;
  dayOfWeek?: string;
  startTime?: string;
  endTime?: string;
  roomCode?: string;
};

type Session = {
  sessionId: string;
  moduleCodes?: string[];
  moduleTitle?: string;
  yearOfStudy?: number;
  dayOfWeek?: string;
  startTime?: string;
  endTime?: string;
  roomCode?: string;
  group?: string;
  lecturerNames?: string[];
  modified: boolean;
};

type Preview = {
  sessions: Session[];
  warning?: string;
};

type Conflict = {
  type: string;
  firstSessionId: string;
  secondSessionId: string;
  dayOfWeek: string;
  explanation: string;
};

type ConflictReport = {
  roomConflictDetected: boolean;
  roomConflicts: Conflict[];
  possibleConflicts: Conflict[];
  warnings: string[];
};

const DAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
];

const niceDay = (day?: string) =>
  day ? day[0] + day.slice(1).toLowerCase() : "Unknown";

const time = (value?: string) => value?.slice(0, 5) || "--:--";

async function api<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(`/platform-api${path}`, {
    ...options,
    cache: "no-store",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  const raw = await response.text();
  let data: any = null;

  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    // Keep error handling safe for non-JSON responses.
  }

  if (!response.ok) {
    throw new Error(
      data?.message ||
        data?.detail ||
        `API error ${response.status}. Check Spring Boot on port 8081.`
    );
  }

  return data as T;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Request failed.";
}

function schedule(session?: {
  dayOfWeek?: string;
  startTime?: string;
  endTime?: string;
  roomCode?: string;
}) {
  if (!session) return "Not available";

  return `${niceDay(session.dayOfWeek)} · ${time(
    session.startTime
  )} - ${time(session.endTime)} · ${
    session.roomCode || "No room"
  }`;
}

export default function SimulationsPage() {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [references, setReferences] = useState<ReferenceSession[]>([]);

  const [scenarioId, setScenarioId] = useState("");
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [report, setReport] = useState<ConflictReport | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [conflictError, setConflictError] = useState("");

  // Create scenario
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [period, setPeriod] = useState("");

  // Timetable filtering
  const [search, setSearch] = useState("");
  const [dayFilter, setDayFilter] = useState("ALL");
  const [onlyMoved, setOnlyMoved] = useState(false);

  // Move form
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [moveDay, setMoveDay] = useState("MONDAY");
  const [moveStart, setMoveStart] = useState("09:00");
  const [moveEnd, setMoveEnd] = useState("10:00");
  const [moveRoom, setMoveRoom] = useState("");

  // Initial data
  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const [items, sessions] = await Promise.all([
          api<Scenario[]>("/simulations"),
          api<ReferenceSession[]>("/reference-sessions"),
        ]);

        if (!active) return;

        setScenarios(items);
        setReferences(sessions);
        setScenarioId(items[0]?.id || "");

        const first = sessions.find(
          (s) => s.academicYear && s.semester
        );

        if (first) {
          setPeriod(`${first.academicYear}::${first.semester}`);
        }
      } catch (e) {
        if (active) setError(errorMessage(e));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();

    return () => {
      active = false;
    };
  }, []);

  // Load chosen simulation
  useEffect(() => {
    if (!scenarioId) {
      setScenario(null);
      setPreview(null);
      setReport(null);
      return;
    }

    let active = true;

    async function loadScenario() {
      setLoading(true);
      setConflictError("");

      try {
        const id = encodeURIComponent(scenarioId);

        const [current, timetable, conflicts] =
          await Promise.all([
            api<Scenario>(`/simulations/${id}`),
            api<Preview>(`/simulations/${id}/preview`),
            api<ConflictReport>(`/simulations/${id}/conflicts`)
              .then((value) => ({
                value,
                error: "",
              }))
              .catch((e: unknown) => ({
                value: null,
                error: errorMessage(e),
              })),
          ]);

        if (!active) return;

        setScenario(current);
        setPreview(timetable);
        setReport(conflicts.value);
        setConflictError(conflicts.error);

        setSelectedSessionId((previous) =>
          timetable.sessions.some(
            (s) => s.sessionId === previous
          )
            ? previous
            : timetable.sessions[0]?.sessionId || ""
        );
      } catch (e) {
        if (active) {
          setError(errorMessage(e));
          setScenario(null);
          setPreview(null);
          setReport(null);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadScenario();

    return () => {
      active = false;
    };
  }, [scenarioId, revision]);

  const periods = useMemo(() => {
    const unique = new Map<string, string>();

    references.forEach((s) => {
      if (s.academicYear && s.semester) {
        const key = `${s.academicYear}::${s.semester}`;
        unique.set(
          key,
          `${s.academicYear} · Semester ${s.semester}`
        );
      }
    });

    return [...unique.entries()];
  }, [references]);

  const originalById = useMemo(
    () => new Map(references.map((s) => [s.id, s])),
    [references]
  );

  const sessions = preview?.sessions || [];

  const selectedSession =
    sessions.find((s) => s.sessionId === selectedSessionId) ||
    null;

  useEffect(() => {
    if (!selectedSession) return;

    setMoveDay(selectedSession.dayOfWeek || "MONDAY");
    setMoveStart(time(selectedSession.startTime));
    setMoveEnd(time(selectedSession.endTime));
    setMoveRoom(selectedSession.roomCode || "");
  }, [selectedSessionId, preview]);

  const filteredSessions = useMemo(() => {
    const query = search.toLowerCase().trim();

    return sessions
      .filter(
        (s) =>
          dayFilter === "ALL" || s.dayOfWeek === dayFilter
      )
      .filter((s) => !onlyMoved || s.modified)
      .filter((s) => {
        const content = [
          s.sessionId,
          s.moduleTitle,
          s.moduleCodes?.join(" "),
          s.roomCode,
          s.group,
          s.lecturerNames?.join(" "),
        ]
          .join(" ")
          .toLowerCase();

        return content.includes(query);
      })
      .sort(
        (a, b) =>
          DAYS.indexOf(a.dayOfWeek || "") -
            DAYS.indexOf(b.dayOfWeek || "") ||
          (a.startTime || "").localeCompare(b.startTime || "")
      );
  }, [sessions, search, dayFilter, onlyMoved]);

  const movedCount = sessions.filter((s) => s.modified).length;
  const roomCount = report?.roomConflicts?.length || 0;
  const possibleCount = report?.possibleConflicts?.length || 0;

  function clearMessages() {
    setError("");
    setSuccess("");
  }

  async function createScenario(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    clearMessages();

    const [academicYear, semester] = period.split("::");

    if (!newName.trim() || !academicYear || !semester) {
      setError("Enter a scenario name and select a valid period.");
      return;
    }

    setBusy(true);

    try {
      const created = await api<Scenario>("/simulations", {
        method: "POST",
        body: JSON.stringify({
          name: newName.trim(),
          description: newDescription.trim(),
          academicYear,
          semester,
        }),
      });

      setScenarios((previous) => [created, ...previous]);
      setScenarioId(created.id);
      setRevision((n) => n + 1);
      setShowCreate(false);
      setNewName("");
      setNewDescription("");
      setSuccess("Scenario created successfully.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveMove(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    clearMessages();

    if (!selectedSession || !scenarioId) return;

    if (
      !moveRoom.trim() ||
      !moveStart ||
      !moveEnd ||
      moveStart >= moveEnd
    ) {
      setError("Enter valid times and a room.");
      return;
    }

    setBusy(true);

    try {
      const updated = await api<Scenario>(
        `/simulations/${encodeURIComponent(scenarioId)}/moves`,
        {
          method: "POST",
          body: JSON.stringify({
            sessionId: selectedSession.sessionId,
            dayOfWeek: moveDay,
            startTime: moveStart,
            endTime: moveEnd,
            roomCode: moveRoom.trim(),
          }),
        }
      );

      setScenarios((previous) =>
        previous.map((s) =>
          s.id === updated.id ? updated : s
        )
      );

      setRevision((n) => n + 1);
      setSuccess("Move saved. Conflict report refreshed.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function undoMove() {
    if (!selectedSession?.modified || !scenarioId) return;

    clearMessages();
    setBusy(true);

    try {
      const updated = await api<Scenario>(
        `/simulations/${encodeURIComponent(
          scenarioId
        )}/moves/${encodeURIComponent(selectedSession.sessionId)}`,
        { method: "DELETE" }
      );

      setScenarios((previous) =>
        previous.map((s) =>
          s.id === updated.id ? updated : s
        )
      );

      setRevision((n) => n + 1);
      setSuccess("Proposed movement undone.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteScenario() {
    if (!scenarioId || !scenario) return;

    if (!window.confirm(`Delete "${scenario.name}"?`)) return;

    clearMessages();
    setBusy(true);

    try {
      await api<null>(
        `/simulations/${encodeURIComponent(scenarioId)}`,
        { method: "DELETE" }
      );

      const remaining = scenarios.filter(
        (s) => s.id !== scenarioId
      );

      setScenarios(remaining);
      setScenarioId(remaining[0]?.id || "");
      setSuccess("Scenario deleted.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <div className={styles.logo}>U</div>
          <div>
            <strong>
              UniSchedule <span>AI</span>
            </strong>
            <small>Simulation Workspace</small>
          </div>
        </div>

        <Link href="/" className={styles.back}>
          <ArrowLeft size={16} /> Timetable Explorer
        </Link>
      </header>

      <section className={styles.hero}>
        <div>
          <p className={styles.eyebrow}>
            TIMETABLE SIMULATION SYSTEM
          </p>
          <h1>
            Simulate changes.
            <br />
            <span>Detect conflicts.</span>
          </h1>
          <p>
            Explore alternative lecture arrangements without
            changing the original timetable.
          </p>
        </div>

        <div className={styles.heroBadge}>
          <GitCompareArrows size={20} />
          Simulation Only
        </div>
      </section>

      <div className={styles.warning}>
        <AlertTriangle size={19} />
        <span>
          Historical reference data may be incomplete.
          Conflict detection is advisory and does not prove
          that a room or lecturer is available.
        </span>
      </div>

      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}

      {success && (
        <div className={styles.success} role="status">
          {success}
        </div>
      )}

      <div className={styles.layout}>
        <aside className={styles.sidebar}>
          <div className={styles.sideHeading}>
            <h2>Scenarios</h2>
            <button
              className={styles.iconButton}
              title="New scenario"
              onClick={() => setShowCreate(!showCreate)}
            >
              <Plus size={18} />
            </button>
          </div>

          {showCreate && (
            <form
              className={styles.createForm}
              onSubmit={createScenario}
            >
              <label>
                Scenario name
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Room maintenance test"
                />
              </label>

              <label>
                Academic period
                <select
                  required
                  value={period}
                  onChange={(e) => setPeriod(e.target.value)}
                >
                  <option value="">Select period</option>
                  {periods.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Description
                <textarea
                  rows={3}
                  value={newDescription}
                  onChange={(e) =>
                    setNewDescription(e.target.value)
                  }
                  placeholder="What are you testing?"
                />
              </label>

              <button
                className={styles.primary}
                disabled={busy || !periods.length}
              >
                <Plus size={15} /> Create Scenario
              </button>
            </form>
          )}

          <div className={styles.scenarioList}>
            {scenarios.map((s) => (
              <button
                key={s.id}
                className={`${styles.scenarioItem} ${
                  scenarioId === s.id ? styles.selected : ""
                }`}
                onClick={() => {
                  setScenarioId(s.id);
                  clearMessages();
                }}
              >
                <GitCompareArrows size={17} />
                <span>
                  <strong>{s.name}</strong>
                  <small>
                    {s.academicYear} · Sem {s.semester}
                    {" · "}{s.moves?.length || 0} moves
                  </small>
                </span>
              </button>
            ))}

            {!loading && !scenarios.length && (
              <p className={styles.empty}>
                No scenarios yet. Create one to begin.
              </p>
            )}
          </div>
        </aside>

        <div className={styles.content}>
          {loading && (
            <div className={styles.panel}>
              Loading simulation data...
            </div>
          )}

          {!loading && !scenarioId && (
            <div className={styles.panel}>
              Select or create a simulation scenario.
            </div>
          )}

          {scenario && preview && (
            <>
              <section className={styles.scenarioHeader}>
                <div>
                  <p className={styles.eyebrow}>
                    ACTIVE SIMULATION
                  </p>
                  <h2>{scenario.name}</h2>
                  <p>
                    {scenario.description ||
                      "Test proposed timetable changes."}
                  </p>
                  <small>
                    {scenario.academicYear} · Semester{" "}
                    {scenario.semester}
                  </small>
                </div>

                <div className={styles.actions}>
                  <button
                    onClick={() =>
                      setRevision((n) => n + 1)
                    }
                    disabled={busy}
                    className={styles.secondary}
                  >
                    <RefreshCw size={15} /> Refresh
                  </button>

                  <button
                    onClick={() => void deleteScenario()}
                    disabled={busy}
                    className={styles.danger}
                  >
                    <Trash2 size={15} /> Delete
                  </button>
                </div>
              </section>

              <div className={styles.stats}>
                <div>
                  <span>Weekly Sessions</span>
                  <strong>{sessions.length}</strong>
                  <small>Reference timetable</small>
                </div>
                <div>
                  <span>Simulated Moves</span>
                  <strong>{movedCount}</strong>
                  <small>Changes proposed</small>
                </div>
                <div>
                  <span>Room Conflicts</span>
                  <strong className={roomCount ? styles.red : ""}>
                    {report ? roomCount : "—"}
                  </strong>
                  <small>Overlapping bookings</small>
                </div>
                <div>
                  <span>Possible Issues</span>
                  <strong className={possibleCount ? styles.orange : ""}>
                    {report ? possibleCount : "—"}
                  </strong>
                  <small>Lecturer / group</small>
                </div>
              </div>

              <section className={styles.panel} id="move-editor">
                <div className={styles.sectionHeading}>
                  <div>
                    <p className={styles.eyebrow}>
                      SCENARIO EDITOR
                    </p>
                    <h3>Move a Lecture</h3>
                  </div>
                </div>

                <form
                  onSubmit={saveMove}
                  className={styles.moveForm}
                >
                  <label className={styles.full}>
                    Select lecture
                    <select
                      value={selectedSessionId}
                      onChange={(e) =>
                        setSelectedSessionId(e.target.value)
                      }
                      required
                    >
                      {sessions.map((s) => (
                        <option
                          value={s.sessionId}
                          key={s.sessionId}
                        >
                          {s.moduleCodes?.join(" / ") ||
                            s.sessionId}
                          {" · "}
                          {niceDay(s.dayOfWeek)}
                          {" · "}
                          {time(s.startTime)}
                          {" · "}
                          {s.roomCode}
                          {" ("}{s.sessionId}{")"}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Day
                    <select
                      value={moveDay}
                      onChange={(e) => setMoveDay(e.target.value)}
                    >
                      {DAYS.map((day) => (
                        <option key={day} value={day}>
                          {niceDay(day)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Start Time
                    <input
                      type="time"
                      required
                      value={moveStart}
                      onChange={(e) =>
                        setMoveStart(e.target.value)
                      }
                    />
                  </label>

                  <label>
                    End Time
                    <input
                      type="time"
                      required
                      value={moveEnd}
                      onChange={(e) =>
                        setMoveEnd(e.target.value)
                      }
                    />
                  </label>

                  <label>
                    Room Code
                    <input
                      required
                      value={moveRoom}
                      onChange={(e) =>
                        setMoveRoom(e.target.value)
                      }
                      placeholder="A7 406"
                    />
                  </label>

                  <div className={styles.full}>
                    <div className={styles.comparison}>
                      <div>
                        <span>Original</span>
                        <strong>
                          {schedule(
                            selectedSession
                              ? originalById.get(
                                  selectedSession.sessionId
                                ) || selectedSession
                              : undefined
                          )}
                        </strong>
                      </div>

                      <ArrowRight size={19} />

                      <div>
                        <span>Proposed</span>
                        <strong>
                          {niceDay(moveDay)} · {moveStart}–
                          {moveEnd} · {moveRoom || "No room"}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className={styles.formActions}>
                    {selectedSession?.modified && (
                      <button
                        type="button"
                        className={styles.secondary}
                        disabled={busy}
                        onClick={() => void undoMove()}
                      >
                        <RotateCcw size={15} /> Undo Move
                      </button>
                    )}

                    <button
                      className={styles.primary}
                      disabled={busy || !selectedSession}
                      type="submit"
                    >
                      {busy ? "Saving..." : "Save Simulated Move"}
                    </button>
                  </div>
                </form>
              </section>

              <section className={styles.panel}>
                <div className={styles.sectionHeading}>
                  <div>
                    <p className={styles.eyebrow}>
                      CONFLICT ANALYSIS
                    </p>
                    <h3>Conflict Report</h3>
                  </div>
                  <span className={styles.advisory}>
                    Advisory Only
                  </span>
                </div>

                {conflictError && (
                  <div className={styles.error}>
                    Conflict API unavailable: {conflictError}
                  </div>
                )}

                {report && (
                  <>
                    <div className={styles.conflictSummary}>
                      <div
                        className={
                          roomCount
                            ? styles.conflictDanger
                            : styles.conflictOkay
                        }
                      >
                        {roomCount ? (
                          <AlertTriangle size={21} />
                        ) : (
                          <CheckCircle2 size={21} />
                        )}
                        <div>
                          <strong>
                            {roomCount
                              ? `${roomCount} room conflicts`
                              : "No room overlaps detected"}
                          </strong>
                          <small>
                            {roomCount
                              ? "Review conflicting sessions"
                              : "Not a guarantee of availability"}
                          </small>
                        </div>
                      </div>

                      <div className={styles.conflictPossible}>
                        <AlertTriangle size={21} />
                        <div>
                          <strong>
                            {possibleCount} possible conflicts
                          </strong>
                          <small>
                            Student groups / lecturers
                          </small>
                        </div>
                      </div>
                    </div>

                    {[...report.roomConflicts, ...report.possibleConflicts]
                      .map((conflict, index) => (
                        <div
                          key={`${conflict.type}-${index}`}
                          className={styles.conflictRow}
                        >
                          <span
                            className={
                              conflict.type === "ROOM_OVERLAP"
                                ? styles.red
                                : styles.orange
                            }
                          >
                            <AlertTriangle size={18} />
                          </span>

                          <div>
                            <strong>
                              {conflict.type.replaceAll("_", " ")}
                            </strong>
                            <p>{conflict.explanation}</p>
                            <small>
                              {conflict.firstSessionId} ↔{" "}
                              {conflict.secondSessionId} ·{" "}
                              {niceDay(conflict.dayOfWeek)}
                            </small>
                          </div>
                        </div>
                      ))}

                    <div className={styles.reportWarnings}>
                      {report.warnings?.map((w, index) => (
                        <p key={index}>• {w}</p>
                      ))}
                    </div>
                  </>
                )}
              </section>

              <section className={styles.panel}>
                <div className={styles.sectionHeading}>
                  <div>
                    <p className={styles.eyebrow}>
                      TIMETABLE PREVIEW
                    </p>
                    <h3>Simulated Timetable</h3>
                  </div>
                  <span>{filteredSessions.length} sessions</span>
                </div>

                <div className={styles.filters}>
                  <div className={styles.search}>
                    <Search size={17} />
                    <input
                      placeholder="Search modules, rooms, lecturers..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>

                  <select
                    value={dayFilter}
                    onChange={(e) =>
                      setDayFilter(e.target.value)
                    }
                  >
                    <option value="ALL">All Days</option>
                    {DAYS.map((day) => (
                      <option key={day} value={day}>
                        {niceDay(day)}
                      </option>
                    ))}
                  </select>

                  <label className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={onlyMoved}
                      onChange={(e) =>
                        setOnlyMoved(e.target.checked)
                      }
                    />
                    Only moved
                  </label>
                </div>

                <div className={styles.sessionList}>
                  {filteredSessions.map((s) => (
                    <div
                      className={`${styles.sessionRow} ${
                        s.modified ? styles.modified : ""
                      }`}
                      key={s.sessionId}
                    >
                      <div className={styles.sessionInfo}>
                        <div className={styles.sessionTags}>
                          <span>
                            {s.moduleCodes?.join(" / ") ||
                              s.sessionId}
                          </span>

                          {s.modified && <b>Moved</b>}

                          {s.yearOfStudy != null && (
                            <span>Year {s.yearOfStudy}</span>
                          )}
                        </div>

                        <strong>
                          {s.moduleTitle || "Module unavailable"}
                        </strong>

                        <small>
                          {s.lecturerNames?.join(", ") ||
                            "Lecturer unverified"}
                          {s.group ? ` · ${s.group}` : ""}
                        </small>
                      </div>

                      <div className={styles.scheduleInfo}>
                        <span>
                          <CalendarDays size={14} />
                          {niceDay(s.dayOfWeek)}
                        </span>

                        <span>
                          {time(s.startTime)} – {time(s.endTime)}
                        </span>

                        <strong>
                          {s.roomCode || "No room"}
                        </strong>

                        {s.modified &&
                          originalById.has(s.sessionId) && (
                            <small>
                              Originally:{" "}
                              {schedule(
                                originalById.get(s.sessionId)
                              )}
                            </small>
                          )}
                      </div>

                      <button
                        className={styles.editButton}
                        onClick={() => {
                          setSelectedSessionId(s.sessionId);
                          document
                            .getElementById("move-editor")
                            ?.scrollIntoView({
                              behavior: "smooth",
                            });
                        }}
                      >
                        Edit
                      </button>
                    </div>
                  ))}

                  {!filteredSessions.length && (
                    <p className={styles.empty}>
                      No matching sessions found.
                    </p>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      <footer className={styles.footer}>
        UniSchedule AI · Historical Reference Timetable ·
        Simulation Only
      </footer>
    </main>
  );
}
