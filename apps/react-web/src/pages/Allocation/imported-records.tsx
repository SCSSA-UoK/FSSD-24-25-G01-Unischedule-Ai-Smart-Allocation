import { useEffect, useMemo, useState } from "react";
import { Database, RefreshCw } from "lucide-react";
import { AllocationApiError } from "./_lib/client";
import { getReferenceRecords, type PlatformReferenceRecords } from "./_lib/reference-records";
import ConnectionHelp from "./connection-help";
import styles from "./imported-records.module.css";

const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
const show = (value: string | number | null) => value === null || value === "" ? "Not recorded" : value;
const flag = (value: boolean | null) => value === null ? "Not recorded" : value ? "Yes" : "No";
const reportedList = (value: string[] | null) => value === null ? "Not recorded" : value.length ? value.join(", ") : "None reported";
const retrievedTime = (value: string) => new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Colombo",
}).format(new Date(value));

export default function ImportedRecords() {
  const [snapshot, setSnapshot] = useState<PlatformReferenceRecords | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<AllocationApiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [day, setDay] = useState("ALL");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setSnapshot(null); setError(null); setSelectedId("");
    getReferenceRecords(controller.signal).then((data) => {
      if (!controller.signal.aborted) setSnapshot(data);
    }).catch((reason) => {
      if (!controller.signal.aborted) setError(reason instanceof AllocationApiError ? reason
        : new AllocationApiError("Imported Platform records could not be reached. Please try again.", "ALLOCATION_UNAVAILABLE"));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  const sessions = useMemo(() => {
    const filter = query.toLowerCase().trim();
    return (snapshot?.sessions ?? []).filter((session) => (day === "ALL" || session.dayOfWeek?.trim().toUpperCase() === day)
      && [session.id, session.moduleTitle, ...session.moduleCodes, session.roomCode, session.group,
        ...session.reportedLecturerIds].join(" ").toLowerCase().includes(filter));
  }, [snapshot, day, query]);
  const selected = sessions.find((session) => session.id === selectedId);

  return <section className={styles.panel} aria-labelledby="imported-records-heading">
    <div className={styles.heading}>
      <div><p className={styles.eyebrow}>PLATFORM CONNECTION</p><h2 id="imported-records-heading"><Database size={19} aria-hidden="true" />Imported Platform records</h2></div>
      <span className={styles.badge}>{loading ? "Connecting to Platform" : snapshot ? "Connected · reference only" : "Connection unavailable"}</span>
    </div>
    <p className={styles.intro}>Browse the records read from Platform and review what is missing before allocation. These weekly reference records stay separate from the scenario search below.</p>
    <div className={styles.toolbar}>
      <button className={styles.refresh} onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={15} aria-hidden="true" />{error ? "Retry imported records" : "Refresh imported records"}</button>
      {snapshot && <p>Retrieved <time dateTime={snapshot.fetchedAt} title={snapshot.fetchedAt}>{retrievedTime(snapshot.fetchedAt)}</time> · Asia/Colombo. Refresh reads Platform again.</p>}
    </div>
    {loading && <p className={styles.status} role="status">Loading imported Platform records…</p>}
    {error && <div className={styles.error} role="status"><strong>Imported records unavailable</strong><p>{error.message}</p>{error.traceId && <small>Reference: <code>{error.traceId}</code></small>}<ConnectionHelp error={error} context="reference" /></div>}
    {snapshot && <>
      <div className={styles.source}>
        <strong>Source: Platform reference API</strong><span>Purpose: reference only</span><span>Official timetable: {flag(snapshot.officialTimetable)}</span>
      </div>
      <dl className={styles.counts}>
        <div><dt>Reported lecturers</dt><dd>{show(snapshot.counts.lecturers)}</dd></div>
        <div><dt>Reported reference sessions</dt><dd>{show(snapshot.counts.referenceSessions)}</dd></div>
        <div><dt>Reported course associations</dt><dd>{show(snapshot.counts.courseAssociations)}</dd></div>
        <div><dt>Sessions received</dt><dd>{snapshot.counts.receivedSessions}</dd></div>
      </dl>
      {!snapshot.countMatchesReported && <p className={styles.warning}>The received session count does not establish complete source coverage. Missing records cannot prove that a room is free.</p>}
      {snapshot.warnings.length > 0 && <ul className={styles.warnings}>{snapshot.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
      {snapshot.sessions.length === 0 ? <p className={styles.status}>Platform returned no imported reference sessions. No allocation facts have been invented.</p> : <div className={styles.workspace}>
        <div className={styles.picker}>
          <label htmlFor="imported-record-query">Filter imported records</label><input id="imported-record-query" value={query} placeholder="Module, room, lecturer or group" onChange={(event) => { setQuery(event.target.value); setSelectedId(""); }} />
          <label htmlFor="imported-record-day">Imported weekday</label><select id="imported-record-day" value={day} onChange={(event) => { setDay(event.target.value); setSelectedId(""); }}><option value="ALL">All weekdays</option>{DAYS.map((value) => <option key={value} value={value}>{value[0] + value.slice(1).toLowerCase()}</option>)}</select>
          <p className={styles.help}>{sessions.length} of {snapshot.sessions.length} received sessions match.</p>
          <label htmlFor="imported-record-session">Imported session</label><select id="imported-record-session" value={selectedId} disabled={!sessions.length} onChange={(event) => setSelectedId(event.target.value)}><option value="">Choose a reference record</option>{sessions.map((session) => <option key={session.id} value={session.id}>{session.moduleCodes.join(" / ") || session.moduleTitle || session.id} · {session.dayOfWeek ?? "Day unknown"} · {session.roomCode ?? "Room unknown"} · {session.id}</option>)}</select>
          {!sessions.length && <p className={styles.status} role="status">No imported records match these filters.</p>}
        </div>
        <div className={styles.details}>
          {selected ? <>
            <h3>{selected.moduleTitle || "Selected reference record"}</h3>
            <p className={styles.recordId}>{selected.id}</p>
            <dl className={styles.facts}>
              <div><dt>Original record ID</dt><dd>{show(selected.originalSessionId)}</dd></div>
              <div><dt>Record edit version</dt><dd>{show(selected.editVersion)}</dd></div>
              <div><dt>Module codes</dt><dd>{selected.moduleCodes.join(" / ") || "Not recorded"}</dd></div>
              <div><dt>Academic year / semester</dt><dd>{show(selected.academicYear)} / {show(selected.semester)}</dd></div>
              <div><dt>Year of study / session type</dt><dd>{show(selected.yearOfStudy)} / {show(selected.sessionType)}</dd></div>
              <div><dt>Weekly time</dt><dd>{show(selected.dayOfWeek)} · {show(selected.startTime)} – {show(selected.endTime)}<small>No calendar date is supplied by this weekly record.</small></dd></div>
              <div><dt>Reported room / group</dt><dd>{show(selected.roomCode)} / {show(selected.group)}</dd></div>
              <div><dt>Reported lecturer IDs</dt><dd>{selected.reportedLecturerIds.join(", ") || "Not recorded"}</dd></div>
              <div><dt>Registered students reported</dt><dd>{show(selected.registeredStudents)}</dd></div>
              <div><dt>Required facilities reported</dt><dd>{reportedList(selected.requiredFacilities)}</dd></div>
              <div><dt>Working computers required</dt><dd>{show(selected.requiredWorkingComputers)}</dd></div>
              <div><dt>Student group IDs reported</dt><dd>{reportedList(selected.studentGroupIds)}</dd></div>
              <div><dt>Lecturer assignment</dt><dd>{show(selected.lecturerAssignmentStatus)}</dd></div>
              <div><dt>Room occupancy known</dt><dd>{flag(selected.roomOccupancyKnown)}</dd></div>
              <div><dt>Student groups verified</dt><dd>{flag(selected.studentGroupsVerified)}</dd></div>
              <div><dt>Simulation only</dt><dd>{flag(selected.simulationOnly)}</dd></div>
              <div><dt>Faculty authorized for live use</dt><dd>{flag(selected.facultyAuthorizedForLiveUse)}</dd></div>
              <div><dt>Source file</dt><dd>{show(selected.sourceFile)}</dd></div>
              <div><dt>Source revision</dt><dd>{show(selected.sourceRevision)}</dd></div>
            </dl>
            <div className={styles.readiness}>
              <h3>Missing allocation requirements</h3>
              {selected.readiness.missing.length ? <ul>{selected.readiness.missing.map((item, index) => <li key={`${item.code}-${index}`}>{item.message}</li>)}</ul> : <p>No allocation-ready scenario is available for this reference record.</p>}
              <button type="button" disabled>Room search unavailable</button>
              <p>No allocation scenario or timetable booking is created by selecting a record.</p>
            </div>
          </> : <p className={styles.status}>Choose an imported session to inspect its source and missing allocation requirements.</p>}
        </div>
      </div>}
    </>}
  </section>;
}
