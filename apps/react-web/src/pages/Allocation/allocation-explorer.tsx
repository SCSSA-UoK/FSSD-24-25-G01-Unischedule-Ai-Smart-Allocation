

import { Link } from "react-router-dom";
import { useNavigate } from "react-router-dom";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, ArrowUpRight, Building2, Clock3, Info, LoaderCircle, Search, Users } from "lucide-react";
import { AllocationApiError, findRooms, getScenario, getScenarios } from "./_lib/client";
import type { DataMode, RoomCandidate, ScenarioChoice, ScenarioDetails, SearchResult } from "./_lib/types";
import { saveComparisonDraft } from "./_lib/comparison-transfer";
import ImportedRecords from "./imported-records";
import ConnectionHelp from "./connection-help";
import AllocationNavigation from "./allocation-navigation";
import styles from "./allocation.module.css";

const localTime = (value: string) => new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo",
}).format(new Date(value));

function errorFor(error: unknown) {
  return error instanceof AllocationApiError ? error
    : new AllocationApiError("The allocation service could not be reached. Please try again.", "ALLOCATION_UNAVAILABLE");
}

function ErrorNotice({ error, context = "scenarios" }: { error: AllocationApiError; context?: "scenarios" | "search" }) {
  return <div className={styles.error} role="alert">
    <strong>Request could not be completed</strong><p>{error.message}</p>
    {error.traceId && <small>Reference: <code>{error.traceId}</code></small>}
    <ConnectionHelp error={error} context={context} />
  </div>;
}

function CandidateCard({ candidate, index }: { candidate: RoomCandidate; index: number }) {
  const label = candidate.kind === "chain" ? "Two-displacement chain" : candidate.kind === "swap" ? "Room swap" : candidate.kind === "relocation" ? "Relocation" : "Direct room";
  return <article className={styles.candidate}>
    <div className={styles.candidateHeader}>
      <div><span className={styles.eyebrow}>OPTION {index + 1}</span><h3>{label}</h3></div>
      <span className={styles.pending}>Pending validation</span>
    </div>
    <p className={styles.muted}>{candidate.moves.length} move{candidate.moves.length === 1 ? "" : "s"} · {candidate.displacedExistingSessions} other lecture{candidate.displacedExistingSessions === 1 ? "" : "s"} moved</p>
    <div className={styles.tableScroll} tabIndex={0} aria-label={`Moves for option ${index + 1}`}>
      <table><thead><tr><th>Session</th><th>From</th><th>To</th><th>Time · Asia/Colombo</th></tr></thead>
        <tbody>{candidate.moves.map((move) => <tr key={move.sessionId}>
          <td><strong>{move.sessionId}</strong></td><td>{move.fromRoomId ?? "Unassigned"}</td><td><strong>{move.toRoomId}</strong></td>
          <td>{localTime(move.startAt)}<br />to {localTime(move.endAt)}</td>
        </tr>)}</tbody></table>
    </div>
    <ul className={styles.reasons}>{candidate.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>
  </article>;
}

export default function AllocationExplorer() {
  const navigate = useNavigate();
  const [catalog, setCatalog] = useState<ScenarioChoice[]>([]);
  const [catalogMode, setCatalogMode] = useState<DataMode | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<AllocationApiError | null>(null);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [fixtureDemoExplicit, setFixtureDemoExplicit] = useState(false);
  const [demoAccepted, setDemoAccepted] = useState(false);
  const [scenarioId, setScenarioId] = useState("");
  const [scenario, setScenario] = useState<ScenarioDetails | null>(null);
  const [scenarioLoading, setScenarioLoading] = useState(false);
  const [scenarioError, setScenarioError] = useState<AllocationApiError | null>(null);
  const [scenarioAttempt, setScenarioAttempt] = useState(0);
  const [sessionId, setSessionId] = useState("");
  const [kind, setKind] = useState<"direct" | "swap" | "multi">("direct");
  const [allowance, setAllowance] = useState(0);
  const [maxCandidates, setMaxCandidates] = useState("10");
  const [timeoutMs, setTimeoutMs] = useState("2000");
  const [busy, setBusy] = useState(false);
  const [searchError, setSearchError] = useState<AllocationApiError | null>(null);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const activeSearch = useRef<AbortController | null>(null);
  const searchVersion = useRef(0);
  const inFlight = useRef(false);
  const selected = scenario?.sessions.find((session) => session.sessionId === sessionId);
  const demoReady = catalogMode !== "fixture" || fixtureDemoExplicit || demoAccepted;
  const catalogReady = !catalogLoading && !catalogError && !!catalogMode && catalog.length > 0 && demoReady;
  const searchReady = catalogReady && !scenarioLoading && !scenarioError && !!selected
    && scenario?.scenarioId === scenarioId && scenario.mode === catalogMode;

  useEffect(() => {
    const controller = new AbortController();
    setCatalogLoading(true); setCatalogError(null); setCatalogMode(null); setCatalog([]); setScenarioId("");
    setFixtureDemoExplicit(false); setDemoAccepted(false);
    setScenario(null); setScenarioError(null); setScenarioLoading(false); setSessionId(""); clearSearch();
    getScenarios(controller.signal).then(({ mode, scenarios: items, fixtureDemoExplicit: explicit }) => {
      if (controller.signal.aborted) return;
      setCatalog(items);
      setCatalogMode(mode);
      setFixtureDemoExplicit(explicit);
      setScenarioId(mode === "fixture" && !explicit ? "" : items[0]?.scenarioId ?? "");
    }).catch((error) => {
      if (!controller.signal.aborted) {
        const failure = errorFor(error);
        setCatalogError(failure); setCatalogMode(failure.sourceMode ?? null);
      }
    })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [catalogAttempt]);

  useEffect(() => {
    if (!scenarioId || !catalogMode || !demoReady) {
      setScenario(null); setScenarioLoading(false); setScenarioError(null); setSessionId("");
      return;
    }
    const controller = new AbortController();
    setScenarioLoading(true); setScenarioError(null); setScenario(null); setSessionId("");
    getScenario(scenarioId, controller.signal).then((details) => {
      if (controller.signal.aborted) return;
      if (details.mode !== catalogMode) throw new AllocationApiError("The scenario data source changed. Reload the scenario catalog before searching.", "SOURCE_MODE_CHANGED");
      const suggested = catalog.find((item) => item.scenarioId === scenarioId)?.affectedSessionId;
      setScenario(details);
      setSessionId(details.sessions.find((session) => session.sessionId === suggested)?.sessionId ?? details.sessions[0].sessionId);
    }).catch((error) => { if (!controller.signal.aborted) setScenarioError(errorFor(error)); })
      .finally(() => { if (!controller.signal.aborted) setScenarioLoading(false); });
    return () => controller.abort();
  }, [scenarioId, scenarioAttempt, catalog, catalogMode, demoReady]);

  useEffect(() => () => { activeSearch.current?.abort(); }, []);

  function clearSearch() {
    searchVersion.current++;
    activeSearch.current?.abort(); activeSearch.current = null; inFlight.current = false;
    setBusy(false); setResult(null); setSearchError(null); setCancelled(false);
  }

  function reloadScenario() {
    clearSearch();
    if (catalogError || !catalogMode || !scenarioId || ["SOURCE_MODE_CHANGED", "SCENARIO_NOT_FOUND"].includes(scenarioError?.code ?? searchError?.code ?? "")) setCatalogAttempt((value) => value + 1);
    else setScenarioAttempt((value) => value + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !searchReady || !scenario) return;
    const limit = Number(maxCandidates);
    const timeout = Number(timeoutMs);
    if (!sessionId || !Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(timeout) || timeout < 1 || timeout > 10000) {
      setSearchError(new AllocationApiError("Select a session, 1–50 candidates and a timeout of 1–10000 milliseconds."));
      return;
    }
    inFlight.current = true;
    const version = ++searchVersion.current;
    const controller = new AbortController(); activeSearch.current = controller;
    setBusy(true); setResult(null); setSearchError(null); setCancelled(false);
    try {
      const next = await findRooms(kind, {
        scenarioId: scenario.scenarioId, scenarioRevision: scenario.scenarioRevision, affectedSessionId: sessionId,
        allowedMoveCount: kind === "direct" ? 0 : allowance, limits: { maxCandidates: limit, timeoutMs: timeout },
      }, scenario.facilitiesVersion, controller.signal, scenario.mode);
      if (!controller.signal.aborted && version === searchVersion.current) setResult(next);
    } catch (error) {
      if (!controller.signal.aborted && version === searchVersion.current) setSearchError(errorFor(error));
    } finally {
      if (version === searchVersion.current) { inFlight.current = false; activeSearch.current = null; setBusy(false); }
    }
  }

  function compareOptions() {
    if (!result || !scenario || !searchReady) return;
    try {
      saveComparisonDraft({
        scenarioId: result.data.scenarioId, scenarioRevision: result.data.scenarioRevision,
        affectedSessionId: sessionId, allowedMoveCount: kind === "direct" ? 0 : allowance,
        limits: { maxCandidates: Number(maxCandidates), timeoutMs: Number(timeoutMs) },
      }, result);
      navigate("/allocation/compare");
    } catch {
      setSearchError(new AllocationApiError("Your browser could not keep the comparison draft. Allow session storage and try again."));
    }
  }

  const waitingForInputs = catalogLoading || scenarioLoading;
  const inputFailure = !!catalogError || !!scenarioError;
  const resultsHeading = inputFailure ? "Search unavailable" : waitingForInputs ? "Loading search inputs"
    : !catalog.length ? "No scenarios to search" : !demoReady ? "Choose demonstration mode" : !searchReady ? "Select search inputs"
      : cancelled ? "Search cancelled" : "Ready when you are";
  const resultsDescription = inputFailure ? "Scenario data or session requirements could not be loaded. Use the retry controls to restore the connection before searching."
    : waitingForInputs ? "Waiting for the scenario source and session requirements before a search can start."
      : !catalog.length ? "The connected source has not published any allocation scenarios. Imported weekly records remain reference only."
        : !demoReady ? "Choose Use demo scenarios to work with the fictional examples. They do not use live timetable records."
          : !searchReady ? "Select an available scenario and session to load the requirements."
          : cancelled ? "No results from the cancelled request will be shown." : "Choose a scenario, review its requirements and find room proposals.";

  return <div className={styles.shell}>
    <header className={styles.header}>
      <Link to="/" className={styles.brand}><span className={styles.brandIcon}><Building2 size={23} aria-hidden="true" /></span><span>UniSchedule <b>AI</b><small>Room allocation</small></span></Link>
      <nav className={styles.nav}><Link to="/allocation/results" className={styles.backLink}>Saved results</Link><Link to="/allocation/analytics" className={styles.backLink}>Run analytics</Link><Link to="/" className={styles.backLink}>Timetable explorer <ArrowUpRight size={16} aria-hidden="true" /></Link></nav>
    </header>
    <main>
      <AllocationNavigation />
      <section className={styles.hero}>
        <div><p className={styles.eyebrow}>ROOMS &amp; RECOVERY</p><h1>Allocation explorer</h1><p>Find a suitable room and compare bounded recovery proposals.</p></div>
        <div><p className={styles.help}>Scenario search mode</p><span className={styles.fixtureBadge}><span />{catalogMode === "live" ? "Live service data" : catalogError ? "Connection unavailable" : catalogLoading ? "Data source pending" : catalogMode === "fixture" ? "Fixture data" : "Connection unavailable"}</span></div>
      </section>
      <ImportedRecords />
      <div className={styles.notice}><Info size={19} aria-hidden="true" /><p>{catalogMode === "fixture" ? "These are fictional scenarios. " : catalogMode === "live" ? "Scenario and room facts come from the configured services. " : "The scenario data source has not been confirmed. "}Proposals are pending Platform validation and do not change timetable bookings.</p></div>
      {!catalogLoading && !catalogError && catalogMode === "fixture" && !demoReady && catalog.length > 0 && <section className={styles.warning} aria-label="Demonstration mode">
        <strong>Demonstration scenarios are available</strong><p>The service is using fictional examples. Choose this mode explicitly before loading their requirements.</p>
        <button className={styles.secondary} onClick={() => { setDemoAccepted(true); setScenarioId(catalog[0]?.scenarioId ?? ""); }}>Use demo scenarios</button>
      </section>}

      <div className={styles.workspace}>
        <section className={styles.searchPanel} aria-labelledby="search-heading">
          <div className={styles.panelTitle}><Search size={19} aria-hidden="true" /><h2 id="search-heading">Set up a search</h2></div>
          <button className={styles.secondary} disabled={catalogLoading || busy} onClick={() => setCatalogAttempt((value) => value + 1)}>Refresh scenarios</button>
          {catalogError && <><ErrorNotice error={catalogError} /><button className={styles.secondary} onClick={() => setCatalogAttempt((value) => value + 1)}>Retry loading scenarios</button></>}
          {!catalogLoading && !catalogError && catalog.length === 0 && <p role="status" className={styles.help}>No allocation scenarios are available from the configured source. Imported weekly records need complete requirements before they can become search scenarios.</p>}
          <form onSubmit={submit}>
            <fieldset disabled={busy || !catalogReady}>
              <label htmlFor="allocation-scenario">Scenario</label>
              <select id="allocation-scenario" value={scenarioId} onChange={(event) => { clearSearch(); setScenarioId(event.target.value); }} required>
                <option value="" disabled>{catalogLoading ? "Loading scenarios…" : "Select a scenario"}</option>
                {catalog.map((item) => <option key={item.scenarioId} value={item.scenarioId}>{item.name}</option>)}
              </select>
              <label htmlFor="allocation-session">Affected session</label>
              <select id="allocation-session" value={sessionId} disabled={!scenario || scenarioLoading || !!scenarioError} onChange={(event) => { clearSearch(); setSessionId(event.target.value); }} required>
                <option value="" disabled>{scenarioLoading ? "Loading sessions…" : "Select a session"}</option>
                {scenario?.sessions.map((session) => <option key={session.sessionId} value={session.sessionId}>{session.sessionId} · {session.registeredStudents} students</option>)}
              </select>
              <label htmlFor="allocation-kind">Search type</label>
              <select id="allocation-kind" value={kind} disabled={!searchReady} onChange={(event) => { clearSearch(); const next = event.target.value as "direct" | "swap" | "multi"; setKind(next); setAllowance(next === "multi" ? 2 : next === "swap" ? 1 : 0); }}>
                <option value="direct">Direct room</option><option value="swap">One lecture relocation or swap</option><option value="multi">Bounded search (up to two other lectures)</option>
              </select>
              {kind !== "direct" && <><label htmlFor="allocation-allowance">Other lectures allowed</label><select id="allocation-allowance" value={allowance} disabled={!searchReady} onChange={(event) => { clearSearch(); setAllowance(Number(event.target.value)); }}>
                <option value={0}>0 — keep other lectures in place</option><option value={1}>1 — allow one lecture to move</option>{kind === "multi" && <option value={2}>2 — allow two lectures to move</option>}
              </select></>}
              <p className={styles.help}>Every lecture keeps its original start and end time.</p>
              <details className={styles.limits}><summary>Search limits</summary><div className={styles.limitFields}>
                <label htmlFor="allocation-limit">Max candidates<input id="allocation-limit" type="number" min={1} max={50} step={1} value={maxCandidates} disabled={!searchReady} onChange={(event) => { clearSearch(); setMaxCandidates(event.target.value); }} required /></label>
                <label htmlFor="allocation-timeout">Search timeout (ms)<input id="allocation-timeout" type="number" min={1} max={10000} step={1} value={timeoutMs} disabled={!searchReady} onChange={(event) => { clearSearch(); setTimeoutMs(event.target.value); }} required /></label>
              </div></details>
              <button className={styles.primary} disabled={!searchReady} type="submit">
                {busy ? <><LoaderCircle className={styles.spin} size={17} aria-hidden="true" /> Searching…</> : <><Search size={17} aria-hidden="true" /> Find rooms</>}
              </button>
            </fieldset>
          </form>
          {busy && <button className={styles.cancel} onClick={() => { clearSearch(); setCancelled(true); }}>Cancel search</button>}
          {scenarioError && <><ErrorNotice error={scenarioError} /><button className={styles.secondary} onClick={reloadScenario}>Reload scenario</button></>}
        </section>

        <div className={styles.content}>
          <section className={styles.requirements} aria-labelledby="requirements-heading" aria-busy={scenarioLoading}>
            <div className={styles.sectionHeading}><h2 id="requirements-heading">Session requirements</h2>{selected && <span className={styles.sessionTag}>{selected.sessionId}</span>}</div>
            {waitingForInputs ? <p role="status" className={styles.muted}>Loading session requirements…</p> : inputFailure ? <p className={styles.muted}>Session requirements are unavailable until the scenario source loads successfully.</p> : selected ? <>
              <div className={styles.requirementHighlights}><div><Users size={19} aria-hidden="true" /><strong>{selected.registeredStudents}</strong><span>students</span></div><div><Building2 size={19} aria-hidden="true" /><strong>{selected.roomId ?? "Unassigned"}</strong><span>current room</span></div></div>
              <dl className={styles.facts}>
                <div><dt><Clock3 size={14} aria-hidden="true" /> Original time</dt><dd>{localTime(selected.startAt)} to {localTime(selected.endAt)}<small>Asia/Colombo</small></dd></div>
                <div><dt>Required equipment</dt><dd>{selected.requiredFacilities.length ? selected.requiredFacilities.map((facility) => <span className={styles.chip} key={facility}>{facility.replaceAll("_", " ")}</span>) : "No equipment required"}</dd></div>
                <div><dt>Working computers required</dt><dd>{selected.requiredWorkingComputers}</dd></div>
              </dl>
              <div className={styles.source}>Scenario revision {scenario?.scenarioRevision} <span>·</span> Room facts {scenario?.facilitiesVersion}</div>
            </> : <p className={styles.muted}>Choose a scenario and session to load its requirements.</p>}
          </section>

          <section className={styles.results} role="region" aria-label="Search results" aria-live="polite" aria-busy={busy}>
            <div className={styles.sectionHeading}><h2>Search results</h2>{result && <span className={styles.count}>{result.data.candidates.length} option{result.data.candidates.length === 1 ? "" : "s"}</span>}</div>
            {searchError && <><ErrorNotice error={searchError} context="search" /><button className={styles.secondary} onClick={reloadScenario}>Reload scenario</button></>}
            {busy && <div className={styles.empty} role="status"><LoaderCircle className={styles.spin} size={27} aria-hidden="true" /><h3>Searching rooms…</h3><p>Checking requirements, restrictions and overlapping sessions.</p></div>}
            {!busy && !result && !searchError && <div className={styles.empty}><Search size={28} aria-hidden="true" /><h3>{resultsHeading}</h3><p>{resultsDescription}</p></div>}
            {result && <>
              {result.data.truncated && <div className={styles.warning}><strong>Search incomplete</strong><p>Only a limited set of alternatives is shown because a result or time limit was reached. This does not prove that no solution exists.</p></div>}
              {!result.data.candidates.length && <div className={styles.empty}><Building2 size={28} aria-hidden="true" /><h3>{result.data.truncated ? "No options found in the checked search" : result.data.scope === "direct-only" ? "No suitable empty room found" : result.data.scope === "bounded-multi-step" ? "No plan found within the displacement limit" : "No single-displacement plan found"}</h3><p>{result.data.scope === "direct-only" ? "A relocation may still be possible. Try the relocation search to explore moving one other lecture." : "Review the move allowance and room rejection reasons below."}</p></div>}
              <div className={styles.candidates}>{result.data.candidates.map((candidate, index) => <CandidateCard key={candidate.candidateId} candidate={candidate} index={index} />)}</div>
              {result.data.candidates.length > 0 && <button className={styles.secondary} onClick={compareOptions}>Compare options</button>}
              {result.data.searchStats && <p className={styles.help}>{result.data.searchStats.exploredStates} assignment states checked. Search is limited to {result.data.searchStats.maxDisplaced} other lectures and {result.data.searchStats.maxStates} generated states.</p>}
              <details className={styles.checks}><summary>Room checks before proposed moves <span>{result.data.roomChecks.length} checked</span></summary>
                <p className={styles.help}>These checks describe the original room assignments. A relocation can free a room currently marked occupied. {result.data.truncated && "Only part of the search was checked."}</p>
                {result.data.roomChecks.length ? <div className={styles.tableScroll} tabIndex={0} aria-label="Original room checks"><table><thead><tr><th>Room</th><th>Original status</th><th>Reasons</th></tr></thead><tbody>{result.data.roomChecks.map((check) => <tr key={check.roomId}><td><strong>{check.roomId}</strong></td><td>{check.eligible ? "Suitable and free" : !check.suitable ? "Requirements not met" : "Occupied"}</td><td>{check.reasons.length ? check.reasons.map((reason, index) => <p key={index}>{reason.message}</p>) : "Passes local room checks."}</td></tr>)}</tbody></table></div> : <p className={styles.help}>No rooms were checked for this request.</p>}
              </details>
              <ul className={styles.searchReasons}>{result.data.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
              <footer className={styles.run}><div><strong>{result.persistence === "enabled" ? "Saved run" : result.persistence === "disabled" ? "Temporary result · storage is off" : "Storage status unavailable"}</strong><code>{result.data.runId}</code></div>{result.storedUrl && <Link to={`/allocation/results/${result.data.runId}`}>View saved run <ArrowUpRight size={14} aria-hidden="true" /></Link>}</footer>
            </>}
          </section>
        </div>
      </div>
    </main>
  </div>;
}
