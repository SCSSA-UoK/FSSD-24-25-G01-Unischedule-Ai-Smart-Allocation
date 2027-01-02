

import { Link } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Building2, Info, LoaderCircle } from "lucide-react";
import { AllocationApiError, checkResponseSource, getScenario, operationHistory, parseDependencyDetails, responseSourceMode, type OperationHistory } from "../_lib/client";
import { loadComparisonDraft, type ComparisonDraft } from "../_lib/comparison-transfer";
import type { AllocationSession, DataMode, RoomMove, ScenarioDetails } from "../_lib/types";
import { parseValidationAssessment, type CandidateAssessment } from "../_lib/validation-assessment";
import styles from "./comparison.module.css";
import AllocationNavigation from "../allocation-navigation";
import ConnectionHelp from "../connection-help";

type Components = { displacedExistingSessions: number; timeChangedSessions: number; buildingChangedSessions: number; totalUnusedSeats: number };
type RankedCandidate = {
  candidateId: string; rank: number; kind: "direct" | "relocation" | "swap" | "chain";
  validationStatus: "pending"; moves: RoomMove[]; cost: number;
  costBreakdown: Components & { weightedCosts: Components }; reasons: string[];
};
type ScoreResponse = {
  runId: string; mode: DataMode; scope: "submitted-candidates"; validationStatus: "pending";
  scenarioId: string; scenarioRevision: number; facilitiesVersion: string;
  scoringPolicy: { version: string; weights: Components }; rankedCandidates: RankedCandidate[]; reasons: string[];
};
type Loaded = { draft: ComparisonDraft; scenario: ScenarioDetails; score: ScoreResponse };
type Screen = { kind: "loading" } | { kind: "empty" } | { kind: "error" | "stale"; error: AllocationApiError } | { kind: "loaded"; value: Loaded };
const componentNames = [
  ["displacedExistingSessions", "Other lectures moved"], ["timeChangedSessions", "Time changes"],
  ["buildingChangedSessions", "Building changes"], ["totalUnusedSeats", "Unused seats"],
] as const;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value);
const textList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 50 && value.every((item) => typeof item === "string" && item.length <= 2000);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const numeric = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const invalidResponse = () => new AllocationApiError("The allocation service returned an unexpected comparison response. Run a new search before comparing again.");
const label = (kind: RankedCandidate["kind"]) => ({ direct: "Direct room", relocation: "Relocation", swap: "Room swap", chain: "Two-displacement chain" })[kind];
const time = (value: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo" }).format(new Date(value));

function sameMove(first: RoomMove, second: RoomMove) {
  return first.sessionId === second.sessionId && first.fromRoomId === second.fromRoomId && first.toRoomId === second.toRoomId
    && first.startAt === second.startAt && first.endAt === second.endAt;
}

function copiedPreview(sessions: AllocationSession[], moves: RoomMove[]): AllocationSession[] {
  const originals = new Map(sessions.map((session) => [session.sessionId, session]));
  if (originals.size !== sessions.length || new Set(moves.map((move) => move.sessionId)).size !== moves.length) throw invalidResponse();
  const assignments = new Map<string, string>();
  for (const move of moves) {
    const original = originals.get(move.sessionId);
    if (!original || original.roomId !== move.fromRoomId || original.startAt !== move.startAt || original.endAt !== move.endAt
        || original.roomId === move.toRoomId) throw invalidResponse();
    assignments.set(move.sessionId, move.toRoomId);
  }
  return structuredClone(sessions).map((session) => ({ ...session, roomId: assignments.get(session.sessionId) ?? session.roomId }));
}

async function post(path: "score" | "validate", body: unknown, signal: AbortSignal): Promise<{ data: unknown; headers: Headers }> {
  const response = await fetch(`/allocation/api/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal,
  });
  const sourceMode = responseSourceMode(response.headers);
  let data: unknown;
  try { data = await response.json(); } catch { throw invalidResponse(); }
  if (!response.ok) throw new AllocationApiError(
    record(data) && typeof data.message === "string" ? data.message : "The allocation request failed. Please try again.",
    record(data) && id(data.code) ? data.code : undefined,
    record(data) && id(data.traceId) ? data.traceId : response.headers.get("x-request-id") ?? undefined,
    sourceMode,
    record(data) ? parseDependencyDetails(data.details) : undefined,
  );
  checkResponseSource(data, response.headers);
  return { data, headers: response.headers };
}

function scoreRequest(draft: ComparisonDraft, candidates = draft.result.data.candidates) {
  return {
    scenarioId: draft.request.scenarioId, scenarioRevision: draft.request.scenarioRevision,
    facilitiesVersion: draft.result.data.facilitiesVersion, affectedSessionId: draft.request.affectedSessionId,
    allowedMoveCount: draft.request.allowedMoveCount,
    candidates: candidates.map((candidate) => ({ candidateId: candidate.candidateId, moves: candidate.moves })),
  };
}

function parseScore(data: unknown, draft: ComparisonDraft, scenario: ScenarioDetails): ScoreResponse {
  if (!record(data) || !id(data.runId) || data.mode !== scenario.mode || scenario.mode !== draft.result.data.mode
      || data.scope !== "submitted-candidates" || data.validationStatus !== "pending"
      || data.scenarioId !== scenario.scenarioId || data.scenarioRevision !== scenario.scenarioRevision || data.facilitiesVersion !== scenario.facilitiesVersion
      || !record(data.scoringPolicy) || data.scoringPolicy.version !== "allocation-cost-v1" || !record(data.scoringPolicy.weights)
      || !Array.isArray(data.rankedCandidates) || data.rankedCandidates.length !== draft.result.data.candidates.length || !textList(data.reasons)) throw invalidResponse();
  const weights = { displacedExistingSessions: 100, timeChangedSessions: 200, buildingChangedSessions: 10, totalUnusedSeats: 0.1 };
  for (const [key] of componentNames) if (data.scoringPolicy.weights[key] !== weights[key]) throw invalidResponse();
  const originals = new Map(draft.result.data.candidates.map((candidate) => [candidate.candidateId, candidate]));
  const seen = new Set<string>();
  let previous: { cost: number; candidateId: string } | null = null;
  for (const [index, candidate] of data.rankedCandidates.entries()) {
    if (!record(candidate) || !id(candidate.candidateId) || seen.has(candidate.candidateId) || !originals.has(candidate.candidateId)
        || candidate.rank !== index + 1 || candidate.validationStatus !== "pending" || !numeric(candidate.cost)
        || !["direct", "relocation", "swap", "chain"].includes(String(candidate.kind)) || !textList(candidate.reasons)
        || !Array.isArray(candidate.moves) || candidate.moves.length < 1 || candidate.moves.length > 3
        || !record(candidate.costBreakdown) || !record(candidate.costBreakdown.weightedCosts)) throw invalidResponse();
    seen.add(candidate.candidateId);
    const original = originals.get(candidate.candidateId)!;
    if (candidate.moves.length !== original.moves.length) throw invalidResponse();
    const moves = candidate.moves as RoomMove[];
    if (moves.length === 1 && candidate.kind !== "direct"
        || moves.length === 2 && !["relocation", "swap"].includes(String(candidate.kind))
        || moves.length === 3 && candidate.kind !== "chain") throw invalidResponse();
    if (!moves.every((move) => record(move) && original.moves.some((known) => sameMove(move, known)))) throw invalidResponse();
    copiedPreview(scenario.sessions, moves);
    let tenths = 0;
    for (const [key] of componentNames) {
      const amount = candidate.costBreakdown[key];
      const weighted = candidate.costBreakdown.weightedCosts[key];
      if (!count(amount) || !numeric(weighted) || weighted !== amount * Math.round(weights[key] * 10) / 10) throw invalidResponse();
      tenths += Math.round(weighted * 10);
    }
    if (candidate.cost !== tenths / 10 || candidate.costBreakdown.displacedExistingSessions !== moves.length - 1
        || candidate.costBreakdown.timeChangedSessions !== 0 || Number(candidate.costBreakdown.buildingChangedSessions) > moves.length
        || previous && (previous.cost > candidate.cost || previous.cost === candidate.cost && previous.candidateId > candidate.candidateId)) throw invalidResponse();
    previous = { cost: candidate.cost, candidateId: candidate.candidateId };
  }
  return data as ScoreResponse;
}

function asError(error: unknown) {
  return error instanceof AllocationApiError ? error : new AllocationApiError("The allocation service could not be reached. Please try again.");
}

export default function ComparisonClient() {
  const [screen, setScreen] = useState<Screen>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [validationBusy, setValidationBusy] = useState(false);
  const [validationError, setValidationError] = useState<AllocationApiError | null>(null);
  const [assessment, setAssessment] = useState<CandidateAssessment | null>(null);
  const [assessmentHistory, setAssessmentHistory] = useState<OperationHistory | null>(null);
  const [staleValidationError, setStaleValidationError] = useState<AllocationApiError | null>(null);
  const validationController = useRef<AbortController | null>(null);
  const validating = useRef(false);

  function clearValidation() {
    validationController.current?.abort(); validationController.current = null; validating.current = false;
    setValidationBusy(false); setValidationError(null); setAssessment(null); setAssessmentHistory(null);
  }

  useEffect(() => {
    const controller = new AbortController();
    setScreen({ kind: "loading" });
    clearValidation();
    setStaleValidationError(null);
    (async () => {
      const draft = loadComparisonDraft();
      if (!draft || !draft.result.data.candidates.length) { setScreen({ kind: "empty" }); return; }
      const scenario = await getScenario(draft.request.scenarioId, controller.signal);
      if (scenario.mode !== draft.result.data.mode || scenario.scenarioRevision !== draft.request.scenarioRevision || scenario.facilitiesVersion !== draft.result.data.facilitiesVersion) {
        throw new AllocationApiError("The data source, scenario or room facts changed after this search. Return to the explorer and regenerate its proposals.", "STALE_SCENARIO");
      }
      const response = await post("score", scoreRequest(draft), controller.signal);
      const score = parseScore(response.data, draft, scenario);
      if (controller.signal.aborted) return;
      setSelectedId(score.rankedCandidates[0]?.candidateId ?? "");
      setScreen({ kind: "loaded", value: { draft, scenario, score } });
    })().catch((error) => {
      if (controller.signal.aborted) return;
      const failure = asError(error);
      setScreen({ kind: failure.code === "STALE_SCENARIO" || failure.code === "STALE_FACILITIES" ? "stale" : "error", error: failure });
    });
    return () => { controller.abort(); validationController.current?.abort(); };
  }, [attempt]);

  useEffect(() => {
    if (!assessment || assessment.source !== "platform" || assessment.status !== "valid") return;
    const delay = Math.max(0, Date.parse(assessment.validatedAt) + 60001 - Date.now());
    const timer = setTimeout(() => setAssessment((current) => current === assessment ? { ...current, status: "stale" } : current), delay);
    return () => clearTimeout(timer);
  }, [assessment]);

  const loaded = screen.kind === "loaded" ? screen.value : null;
  const selected = loaded?.score.rankedCandidates.find((candidate) => candidate.candidateId === selectedId);
  const after = loaded && selected ? copiedPreview(loaded.scenario.sessions, selected.moves) : [];
  const movedIds = new Set(selected?.moves.map((move) => move.sessionId));

  async function requestValidation() {
    if (!loaded || !selected || validating.current || staleValidationError) return;
    validating.current = true; setValidationBusy(true); setValidationError(null); setAssessment(null); setAssessmentHistory(null);
    const controller = new AbortController(); validationController.current = controller;
    try {
      const chosen = loaded.draft.result.data.candidates.filter((candidate) => candidate.candidateId === selected.candidateId);
      const result = await post("validate", scoreRequest(loaded.draft, chosen), controller.signal);
      if (controller.signal.aborted) return;
      const data = result.data;
      if (!record(data) || !id(data.runId)) throw invalidResponse();
      const checked = parseValidationAssessment(data, {
        mode: loaded.scenario.mode, scenarioId: loaded.scenario.scenarioId,
        scenarioRevision: loaded.scenario.scenarioRevision, facilitiesVersion: loaded.scenario.facilitiesVersion,
        candidate: selected,
      });
      setAssessment(checked); setAssessmentHistory(operationHistory(data.runId, result.headers));
    } catch (error) {
      if (!controller.signal.aborted) {
        const failure = asError(error);
        if (["STALE_SCENARIO", "STALE_FACILITIES"].includes(failure.code ?? "")) setStaleValidationError(failure);
        else setValidationError(failure);
      }
    }
    finally {
      if (validationController.current === controller) { validating.current = false; validationController.current = null; setValidationBusy(false); }
    }
  }

  return <div className={styles.shell}>
    <header className={styles.header}><Link to="/allocation" className={styles.brand}><Building2 size={24} aria-hidden="true" /><span>UniSchedule <b>AI</b><small>Room allocation</small></span></Link><nav><Link to="/allocation">Explorer</Link><Link to="/allocation/analytics">Analytics</Link></nav></header>
    <main>
      <AllocationNavigation />
      <section className={styles.hero}><div><p className={styles.eyebrow}>COMPARE &amp; PREVIEW</p><h1>Candidate comparison</h1><p>Compare explained costs and inspect every proposed room move.</p></div><span className={styles.badge}>{loaded ? loaded.scenario.mode === "live" ? "Live service data" : "Fixture data" : "Data source pending"}</span></section>
      <div className={styles.notice}><Info size={19} aria-hidden="true" /><p>The preview changes a copy of the scenario; it does not update timetable bookings.</p></div>
      {screen.kind === "loading" && <div className={styles.panel} role="status"><LoaderCircle size={23} className={styles.spin} aria-hidden="true" /><p>Checking scenario versions and loading server-calculated costs…</p></div>}
      {screen.kind === "empty" && <section className={styles.panel}><h2>No candidates to compare</h2><p>Run a search in the explorer and choose Compare options to bring its proposals here.</p><Link to="/allocation" className={styles.action}>Open allocation explorer <ArrowRight size={15} aria-hidden="true" /></Link></section>}
      {(screen.kind === "error" || screen.kind === "stale") && <section className={styles.panel}>
        <div className={styles.error} role="alert"><h2>{screen.kind === "stale" ? "Comparison is stale" : screen.error.code === "INVALID_CANDIDATE" || screen.error.code === "INVALID_INPUT" ? "Comparison could not be accepted" : "Comparison unavailable"}</h2><p>{screen.error.message}</p>{screen.error.traceId && <small>Reference: <code>{screen.error.traceId}</code></small>}</div>
        <div className={styles.actions}><Link to="/allocation" className={styles.action}>Run a new search</Link>{screen.kind !== "stale" && <button onClick={() => setAttempt((value) => value + 1)} className={styles.secondary}>Retry comparison</button>}</div>
      </section>}
      {loaded && selected && <>
        <div className={styles.context}><span>Scenario revision <strong>{loaded.scenario.scenarioRevision}</strong></span><span>Room facts <code>{loaded.scenario.facilitiesVersion}</code></span><span>Policy <code>{loaded.score.scoringPolicy.version}</code></span></div>
        {loaded.draft.result.data.truncated && <div className={styles.warning}><strong>Original search incomplete</strong><p>Only the submitted alternatives are ranked. Search limits may have left other plans unexplored.</p></div>}
        <div className={styles.workspace}>
          <section className={styles.panel} aria-labelledby="alternatives-heading"><h2 id="alternatives-heading">Ranked alternatives</h2><p className={styles.help}>Lower cost is preferred under the fixed policy; it is not proof of a global optimum.</p><div className={styles.candidates}>
            {loaded.score.rankedCandidates.map((candidate) => <article key={candidate.candidateId} className={`${styles.candidate} ${candidate.candidateId === selectedId ? styles.selected : ""}`}>
              <div className={styles.optionHeader}><div><span className={styles.eyebrow}>RANK {candidate.rank}</span><h3>{label(candidate.kind)}</h3></div><div className={styles.cost}><strong data-testid="candidate-cost">{candidate.cost}</strong><span>penalty cost</span></div></div>
              <p className={styles.help}>{candidate.moves.length} moves · {candidate.costBreakdown.displacedExistingSessions} other lectures moved</p><span className={`${styles.pending} ${assessment?.candidateId === candidate.candidateId && assessment.status === "valid" ? styles.validated : ""}`}>{assessment?.candidateId === candidate.candidateId && assessment.source === "platform" ? assessment.status === "valid" ? "Platform validated" : assessment.status === "invalid" ? "Platform invalid" : "Platform evidence stale" : "Pending validation"}</span>
              <button aria-pressed={candidate.candidateId === selectedId} aria-label={`Preview option ${candidate.rank}`} className={styles.previewButton} onClick={() => { clearValidation(); setSelectedId(candidate.candidateId); }}>Show preview <ArrowRight size={14} aria-hidden="true" /></button>
            </article>)}
          </div></section>
          <div className={styles.detail}>
            <section className={styles.panel} aria-labelledby="preview-heading"><div className={styles.sectionHeading}><h2 id="preview-heading">Before and after allocation</h2><span className={styles.badge}>Preview only</span></div>
              <p className={styles.help}>{selected.moves.length} moved sessions · <span data-testid="unchanged-count">{loaded.scenario.sessions.length - selected.moves.length} unchanged sessions</span>. Every session keeps its original time.</p>
              <div className={styles.tableScroll} tabIndex={0} aria-label="Before and after room preview"><table><thead><tr><th>Session</th><th>Before room</th><th>Proposed room</th><th>Students</th><th>Original time · Asia/Colombo</th></tr></thead><tbody>
                {loaded.scenario.sessions.map((session, index) => <tr key={session.sessionId} className={movedIds.has(session.sessionId) ? styles.changed : ""} data-testid={`preview-${session.sessionId}`}>
                  <td><strong>{session.sessionId}</strong>{movedIds.has(session.sessionId) && <small>Moved</small>}</td><td>{session.roomId ?? "Unassigned"}</td><td><strong>{after[index].roomId ?? "Unassigned"}</strong></td><td>{session.registeredStudents}</td><td>{time(session.startAt)}<br />to {time(session.endAt)}</td>
                </tr>)}
              </tbody></table></div>
            </section>
            <section className={styles.panel} aria-labelledby="cost-heading"><div className={styles.sectionHeading}><h2 id="cost-heading">Cost breakdown</h2><strong className={styles.total}>{selected.cost}</strong></div>
              <div className={styles.tableScroll} tabIndex={0} aria-label="Server-calculated cost components"><table><thead><tr><th>Component</th><th>Count</th><th>Weight</th><th>Contribution</th></tr></thead><tbody>{componentNames.map(([key, name]) => <tr key={key}><td>{name}</td><td>{selected.costBreakdown[key]}</td><td>{loaded.score.scoringPolicy.weights[key]}</td><td>{selected.costBreakdown.weightedCosts[key]}</td></tr>)}</tbody></table></div>
              <ul className={styles.reasons}>{selected.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
              <button className={styles.secondary} disabled={validationBusy || !!staleValidationError} onClick={requestValidation}>{validationBusy ? "Requesting validation…" : "Request Platform validation"}</button>
              <p className={styles.help}>{loaded.scenario.mode === "fixture" ? "Fixture-backed proposals cannot receive authoritative validation. An unavailable Platform is shown as an error." : "A Platform assessment must match this complete plan and its current versions. Validation does not approve or apply a timetable change."}</p>
              {staleValidationError && <div className={styles.error} role="alert"><strong>Scenario or room facts changed</strong><p>{staleValidationError.message}</p><p>Generate new proposals from the current inputs before requesting another assessment.</p>{staleValidationError.traceId && <small>Reference: <code>{staleValidationError.traceId}</code></small>}<Link className={styles.action} to="/allocation">Run a new search</Link></div>}
              {validationError && <div className={styles.error} role="alert"><strong>{validationError.code === "INVALID_VALIDATION_EVIDENCE" ? "Platform response could not be trusted" : "Platform validation unavailable"}</strong><p>{validationError.message}</p>{validationError.traceId && <small>Reference: <code>{validationError.traceId}</code></small>}<ConnectionHelp error={validationError} context="validation" /></div>}
              {assessment && <div className={`${styles.assessment} ${assessment.source === "platform" && assessment.status === "valid" ? styles.validated : ""}`} role="status" data-testid="validation-assessment">
                <h3>{assessment.source === "platform" ? "Platform" : "Fixture"} validation: {assessment.status}</h3>
                <p>{assessment.source === "fixture" ? "This is mock evidence and does not establish authoritative validity." : "This assessment is evidence for the versions shown below. It is not approval or a timetable update."}</p>
                <p>Reference: <code>{assessment.validationReference}</code><br />Assessed at {time(assessment.validatedAt)} · Asia/Colombo<br />Scenario revision {assessment.scenarioRevision} · Room facts <code>{assessment.facilitiesVersion}</code></p>
                {assessment.conflicts.length > 0 && <ul>{assessment.conflicts.map((conflict, index) => <li key={index}>{conflict.message}</li>)}</ul>}
              </div>}
              {assessmentHistory && <div className={styles.source} aria-label="Assessment history"><div><strong>{assessmentHistory.storedUrl ? "Saved assessment" : assessmentHistory.persistence === "disabled" ? "Temporary assessment · storage is off" : "Assessment storage link unavailable"}</strong><code>{assessmentHistory.runId}</code></div>{assessmentHistory.storedUrl && <Link to={assessmentHistory.storedUrl}>View saved assessment</Link>}</div>}
            </section>
          </div>
        </div>
        <footer className={styles.source}><div><strong>{loaded.draft.result.persistence === "enabled" ? "Source search was saved" : "Temporary browser selection"}</strong><code>{loaded.draft.result.data.runId}</code></div>{loaded.draft.result.storedUrl && <Link to={`/allocation/results/${loaded.draft.result.data.runId}`}>View historical search</Link>}</footer>
      </>}
      <footer className={styles.footer}><Link to="/allocation"><ArrowLeft size={14} aria-hidden="true" /> Back to allocation explorer</Link><span>Recommendations only. Approval and application belong to the Platform workflow.</span></footer>
    </main>
  </div>;
}
