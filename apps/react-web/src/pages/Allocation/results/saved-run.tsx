import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AllocationApiError } from "../_lib/client";
import { getStoredRun, isStoredRunId, type SavedCandidate, type SavedOperation, type StoredRun } from "../_lib/stored-run";
import base from "../allocation.module.css";
import styles from "./saved-run.module.css";
import AllocationNavigation from "../allocation-navigation";

type Screen = { kind: "empty" | "loading" } | { kind: "error"; error: AllocationApiError } | { kind: "loaded"; run: StoredRun };
const operations: Record<SavedOperation, string> = {
  direct: "Direct search", "single-displacement": "Relocation or swap", "multi-step": "Bounded search",
  score: "Candidate scoring", validate: "Platform assessment",
};
const kinds = { direct: "Direct room", relocation: "Relocation", swap: "Room swap", chain: "Two-displacement chain" };
const states = { pending: "Pending at run time", valid: "Valid at run time", invalid: "Invalid at run time", stale: "Stale at run time" };
const costFields = [
  ["displacedExistingSessions", "Other sessions moved"], ["timeChangedSessions", "Time changes"],
  ["buildingChangedSessions", "Building changes"], ["totalUnusedSeats", "Unused seats"],
] as const;
const number = (value: number) => value.toLocaleString("en-GB", { maximumFractionDigits: 3 });
const localTime = (value: string) => new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Colombo",
}).format(new Date(value));

function Candidate({ candidate }: { candidate: SavedCandidate }) {
  return <article className={styles.candidate} aria-label={`Stored candidate ${candidate.candidateId}`}>
    <div className={styles.candidateHeading}><div><h3>{candidate.rank === undefined ? "" : `${candidate.rank}. `}{kinds[candidate.kind]}</h3><code>{candidate.candidateId}</code></div><span className={styles.badge}>{states[candidate.validationStatus]}</span></div>
    <p className={base.help}>{candidate.displacedExistingSessions} other session(s) moved{candidate.cost === undefined ? "" : ` · Recorded cost ${number(candidate.cost)}`}</p>
    <div className={styles.scroll} tabIndex={0} role="region" aria-label={`Recorded moves for ${candidate.candidateId}`}>
      <table><caption>Proposed moves saved with this run</caption><thead><tr><th>Session</th><th>Original room</th><th>Proposed room</th><th>Original interval (Asia/Colombo)</th></tr></thead><tbody>{candidate.moves.map((move) => <tr key={move.sessionId}><td>{move.sessionId}</td><td>{move.fromRoomId ?? "Unassigned"}</td><td>{move.toRoomId}</td><td><time dateTime={move.startAt}>{localTime(move.startAt)}</time><br />to <time dateTime={move.endAt}>{localTime(move.endAt)}</time></td></tr>)}</tbody></table>
    </div>
    {candidate.costBreakdown && <details className={styles.details}><summary>Recorded cost components</summary><dl className={styles.facts}>{costFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{number(candidate.costBreakdown![key])} · contribution {number(candidate.costBreakdown!.weightedCosts[key])}</dd></div>)}</dl></details>}
    {candidate.reasons.length > 0 && <ul className={base.searchReasons}>{candidate.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
    {candidate.evidence && <details className={styles.details}><summary>Recorded validation evidence</summary><p className={base.help}>This assessment describes the saved run. Opening it does not revalidate the plan.</p><dl className={styles.facts}>
      <div><dt>Evidence source</dt><dd>{candidate.evidence.source === "platform" ? "Platform" : "Fixture / mock"}</dd></div><div><dt>Reported status at run time</dt><dd>{candidate.evidence.reportedStatus}</dd></div>
      <div><dt>Reference</dt><dd><code>{candidate.evidence.validationReference}</code></dd></div><div><dt>Assessed at (Asia/Colombo)</dt><dd><time dateTime={candidate.evidence.validatedAt}>{localTime(candidate.evidence.validatedAt)}</time></dd></div>
      <div><dt>Consumed scenario revision</dt><dd>{candidate.evidence.scenarioRevision}</dd></div><div><dt>Consumed facilities version</dt><dd>{candidate.evidence.facilitiesVersion}</dd></div>
    </dl>{candidate.evidence.conflicts.length > 0 && <ul className={base.searchReasons}>{candidate.evidence.conflicts.map((conflict, index) => <li key={index}><strong>{conflict.code}:</strong> {conflict.message}{conflict.sessionIds.length > 0 ? ` (${conflict.sessionIds.join(", ")})` : ""}</li>)}</ul>}</details>}
  </article>;
}

export default function SavedRun() {
  const { runId } = useParams<{ runId: string }>();
  const navigate = useNavigate();
  const [input, setInput] = useState(runId ?? "");
  const [attempt, setAttempt] = useState(0);
  const [screen, setScreen] = useState<Screen>({ kind: runId ? "loading" : "empty" });
  const active = useRef<AbortController | null>(null);
  const version = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    const current = ++version.current;
    setInput(runId ?? "");
    if (!runId) { setScreen({ kind: "empty" }); return () => controller.abort(); }
    if (!isStoredRunId(runId)) {
      setScreen({ kind: "error", error: new AllocationApiError("Enter a run ID in the form run- followed by its full UUID.", "INVALID_RUN_ID") });
      return () => controller.abort();
    }
    setScreen({ kind: "loading" });
    getStoredRun(runId, controller.signal).then((run) => {
      if (!controller.signal.aborted && version.current === current) setScreen({ kind: "loaded", run });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && version.current === current) setScreen({ kind: "error", error: error instanceof AllocationApiError
        ? error : new AllocationApiError("Saved-run storage could not be reached. Please try again.") });
    });
    return () => controller.abort();
  }, [runId, attempt]);

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selected = input.trim();
    if (!isStoredRunId(selected)) {
      version.current++;
      active.current?.abort();
      setScreen({ kind: "error", error: new AllocationApiError("Enter a run ID in the form run- followed by its full UUID.", "INVALID_RUN_ID") });
      return;
    }
    if (selected === runId) setAttempt((value) => value + 1);
    else navigate(`/allocation/results/${selected}`);
  }

  return <div className={base.shell}>
    <header className={base.header}><Link className={base.brand} to="/allocation">UniSchedule <b>AI</b></Link><nav className={base.nav}><Link className={base.backLink} to="/allocation">Allocation explorer</Link><Link className={base.backLink} to="/allocation/analytics">Analytics</Link><Link className={base.backLink} to="/">Timetable</Link></nav></header>
    <main><AllocationNavigation /><section className={base.hero}><div><p className={base.eyebrow}>ALLOCATION RUN HISTORY</p><h1>Saved allocation run</h1><p>Open a recorded search, score or assessment by its run ID.</p></div><span className={base.fixtureBadge}>Historical record</span></section>
      <div className={base.notice}><p>This is a saved record. It does not check current room availability, renew validation evidence or approve timetable changes.</p></div>
      <form className={styles.lookup} onSubmit={lookup} aria-label="Find saved run"><label htmlFor="saved-run-id">Run ID<input id="saved-run-id" type="text" autoCapitalize="none" spellCheck={false} value={input} onChange={(event) => setInput(event.target.value)} placeholder="run-xxxxxxxx-xxxx-4xxx-xxxx-xxxxxxxxxxxx" /></label><button className={base.primary} type="submit">Open saved run</button>{isStoredRunId(runId) && <button className={base.secondary} type="button" disabled={screen.kind === "loading"} onClick={() => setAttempt((value) => value + 1)}>Refresh saved run</button>}</form>
      {screen.kind === "empty" && <section className={styles.panel}><h2>Choose a saved run</h2><p>Enter the run ID from a stored allocation result. Run history is retrieved one record at a time.</p></section>}
      {screen.kind === "loading" && <p className={base.muted} role="status">Loading saved run…</p>}
      {screen.kind === "error" && <div className={base.error} role="alert"><h2>Saved run could not be loaded</h2><p>{screen.error.message}</p>{screen.error.traceId && <p>Reference: <code>{screen.error.traceId}</code></p>}{screen.error.code && <small>{screen.error.code}</small>}{isStoredRunId(runId) && screen.error.code !== "INVALID_RUN_ID" && <p><button className={base.secondary} type="button" onClick={() => setAttempt((value) => value + 1)}>Retry saved run</button></p>}</div>}
      {screen.kind === "loaded" && <section aria-label="Saved run" className={styles.record}>
        <section className={styles.panel}><div className={styles.candidateHeading}><h2>{operations[screen.run.operation]}</h2><span className={styles.badge}>{screen.run.status === "truncated" ? "Search limited" : screen.run.status === "error" ? "Recorded error" : "Completed"}</span></div><p className={styles.runId}><code data-testid="saved-run-identity">{screen.run.runId}</code></p>
          <dl className={styles.facts}><div><dt>Created (Asia/Colombo)</dt><dd><time dateTime={screen.run.createdAt}>{localTime(screen.run.createdAt)}</time></dd></div><div><dt>Completed (Asia/Colombo)</dt><dd><time dateTime={screen.run.completedAt}>{localTime(screen.run.completedAt)}</time></dd></div>
            <div><dt>Input source</dt><dd>{screen.run.mode === "fixture" ? "Fixture" : screen.run.mode === "live" ? "Live service" : "Not recorded"}</dd></div><div><dt>Scenario</dt><dd>{screen.run.scenarioId}</dd></div><div><dt>Scenario revision</dt><dd>{screen.run.scenarioRevision}</dd></div><div><dt>Facilities version</dt><dd>{screen.run.facilitiesVersion ?? "Not recorded"}</dd></div>
            <div><dt>Recorded computation time</dt><dd>{number(screen.run.elapsedMs)} ms</dd></div><div><dt>Scoring policy</dt><dd>{screen.run.scoringVersion ?? "Not recorded"}</dd></div><div><dt>Candidate count</dt><dd>{screen.run.candidateCount}</dd></div><div><dt>Valid assessments at run time</dt><dd>{screen.run.validatedCount}</dd></div>
            <div><dt>Search limits</dt><dd>{screen.run.limits ? `${screen.run.limits.maxCandidates} candidates · ${screen.run.limits.timeoutMs} ms` : "Not recorded for this operation"}</dd></div>
          </dl><p className={base.help}>Computation time excludes the final database write. This stored record is read without changing the original run.</p>
        </section>
        {screen.run.status === "truncated" && <div className={base.warning}><strong>The recorded search was incomplete.</strong><p>Its limits stopped the search. Saved candidates do not establish that every alternative was explored.</p></div>}
        {screen.run.error && <section className={styles.panel} aria-label="Recorded error"><h2>Recorded error</h2><p><strong>{screen.run.error.code}</strong> · HTTP {screen.run.error.status}</p><p>{screen.run.error.message}</p><p>Recorded reference: <code>{screen.run.error.traceId}</code></p></section>}
        {screen.run.reasons.length > 0 && <section className={styles.panel}><h2>Recorded explanation</h2><ul className={base.searchReasons}>{screen.run.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul></section>}
        {!screen.run.error && <section aria-label="Stored candidates"><h2>Stored candidates ({screen.run.candidateCount})</h2>{screen.run.candidates.length === 0 ? <p className={styles.panel}>No candidates were recorded. This describes this request and its recorded search scope.</p> : screen.run.candidates.map((candidate) => <Candidate key={candidate.candidateId} candidate={candidate} />)}</section>}
      </section>}
    </main>
  </div>;
}
