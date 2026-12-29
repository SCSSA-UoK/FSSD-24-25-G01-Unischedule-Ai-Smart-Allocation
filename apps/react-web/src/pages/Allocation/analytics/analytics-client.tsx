

import { Link } from "react-router-dom";
import { useEffect, useRef, useState, type FormEvent } from "react";
import base from "../allocation.module.css";
import styles from "./analytics.module.css";
import AllocationNavigation from "../allocation-navigation";

type Metrics = {
  source: "allocation-run-history";
  historical: true;
  window: { from: string; to: string };
  maxRuns: number;
  truncated: boolean;
  totals: { runs: number; completed: number; truncated: number; errors: number; fixtureRuns: number; liveRuns?: number; unknownModeRuns: number; candidateOccurrences: number; validatedCandidateOccurrences: number };
  operations: Record<"direct" | "single-displacement" | "multi-step" | "score" | "validate", number>;
  searchOutcomes: { completeWithCandidates: number; completeWithoutCandidates: number; truncatedWithCandidates: number; truncatedWithoutCandidates: number; errors: number };
  candidateStatuses: { pending: number; invalid: number; stale: number; valid: number; unclassified: number };
  latency: { sampleCount: number; p50Ms: number | null; p95Ms: number | null; maxMs: number | null };
  excluded: { invalidRecords: number; missingLatency: number };
  limitations: string[];
};
type PageError = { message: string; traceId?: string; storage: boolean };
const datePart = (day: Date) => day.toISOString().slice(0, 10);
const operationLabels = { direct: "Direct search", "single-displacement": "Relocation or swap", "multi-step": "Bounded search", score: "Scoring", validate: "Validation request" };
const milliseconds = (value: number | null) => value === null ? "—" : `${value.toLocaleString(undefined, { maximumFractionDigits: 3 })} ms`;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const counts = (value: unknown, keys: string[]) => isRecord(value) && keys.every((key) => Number.isSafeInteger(value[key]) && Number(value[key]) >= 0);

function validMetrics(value: unknown): value is Metrics {
  if (!isRecord(value) || value.source !== "allocation-run-history" || value.historical !== true
      || !isRecord(value.window) || typeof value.window.from !== "string" || typeof value.window.to !== "string"
      || !Number.isFinite(Date.parse(value.window.from)) || !Number.isFinite(Date.parse(value.window.to))
      || typeof value.truncated !== "boolean" || !Number.isSafeInteger(value.maxRuns)
      || !counts(value.totals, ["runs", "completed", "truncated", "errors", "fixtureRuns", "unknownModeRuns", "candidateOccurrences", "validatedCandidateOccurrences"])
      || isRecord(value.totals) && value.totals.liveRuns !== undefined && !counts(value.totals, ["liveRuns"])
      || !counts(value.operations, Object.keys(operationLabels))
      || !counts(value.searchOutcomes, ["completeWithCandidates", "completeWithoutCandidates", "truncatedWithCandidates", "truncatedWithoutCandidates", "errors"])
      || !counts(value.candidateStatuses, ["pending", "invalid", "stale", "valid", "unclassified"])
      || !counts(value.excluded, ["invalidRecords", "missingLatency"]) || !isRecord(value.latency)
      || !Number.isSafeInteger(value.latency.sampleCount)
      || !["p50Ms", "p95Ms", "maxMs"].every((key) => value.latency && isRecord(value.latency)
        && (value.latency[key] === null || typeof value.latency[key] === "number" && Number.isFinite(value.latency[key]) && value.latency[key] >= 0))
      || !Array.isArray(value.limitations) || !value.limitations.every((item) => typeof item === "string")) return false;
  return true;
}

export default function AnalyticsClient() {
  const [fromDate, setFromDate] = useState(() => datePart(new Date(Date.now() - 6 * 86400000)));
  const [throughDate, setThroughDate] = useState(() => datePart(new Date()));
  const [attempt, setAttempt] = useState(0);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState<PageError | null>(null);
  const [loading, setLoading] = useState(true);
  const [window, setWindow] = useState(() => ({ from: datePart(new Date(Date.now() - 6 * 86400000)), through: datePart(new Date()) }));
  const currentRequest = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const version = ++currentRequest.current;
    setLoading(true); setError(null); setMetrics(null);
    const from = new Date(`${window.from}T00:00:00Z`).toISOString();
    const to = new Date(Date.parse(`${window.through}T00:00:00Z`) + 86400000).toISOString();
    const query = new URLSearchParams({ from, to });
    fetch(`/allocation/api/analytics?${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        let body: unknown;
        try { body = await response.json(); } catch { throw new Error("The analytics service returned an unexpected response."); }
        if (!response.ok) {
          const failure = isRecord(body) ? body : {};
          if (!controller.signal.aborted && version === currentRequest.current) setError({
            message: typeof failure.message === "string" ? failure.message : "Stored analytics could not be loaded.",
            traceId: typeof failure.traceId === "string" ? failure.traceId : undefined,
            storage: failure.code === "RUN_STORAGE_UNAVAILABLE",
          });
          return;
        }
        if (!validMetrics(body)) throw new Error("The analytics service returned an unexpected response.");
        if (!controller.signal.aborted && version === currentRequest.current) setMetrics(body);
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted && version === currentRequest.current) setError({ message: failure instanceof Error ? failure.message : "Analytics could not be reached.", storage: false });
      }).finally(() => { if (!controller.signal.aborted && version === currentRequest.current) setLoading(false); });
    return () => controller.abort();
  }, [window, attempt]);

  function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const from = Date.parse(`${fromDate}T00:00:00Z`);
    const to = Date.parse(`${throughDate}T00:00:00Z`) + 86400000;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 31 * 86400000) {
      setMetrics(null); setError({ message: "Choose an ordered period of no more than 31 calendar days.", storage: false }); return;
    }
    setWindow({ from: fromDate, through: throughDate });
  }

  return <div className={base.shell}>
    <header className={base.header}><Link className={base.brand} to="/allocation">UniSchedule <b>AI</b></Link><nav className={base.nav}><Link className={base.backLink} to="/allocation">Allocation explorer</Link><Link className={base.backLink} to="/allocation/results">Saved results</Link><Link className={base.backLink} to="/">Timetable</Link></nav></header>
    <main><AllocationNavigation /><section className={base.hero}><div><p className={base.eyebrow}>MEASURED RUN HISTORY</p><h1>Allocation analytics</h1><p>Recorded search outcomes and computation times.</p></div><span className={base.fixtureBadge}>Historical data</span></section>
      <div className={base.notice}><p>Finding a candidate is not an applied recovery or authoritative validation. Fixture runs remain separate from live scheduling outcomes.</p></div>
      <form className={styles.filters} onSubmit={update}><label>From date (UTC)<input type="date" required value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label><label>Through date (UTC)<input type="date" required value={throughDate} onChange={(event) => setThroughDate(event.target.value)} /></label><button className={base.secondary} type="submit" disabled={loading}>Update period</button><button className={base.secondary} type="button" disabled={loading} onClick={() => setAttempt((value) => value + 1)}>Refresh analytics</button></form>
      {loading && <p role="status" className={base.muted}>Loading stored run measurements…</p>}
      {error && <div className={base.error} role="alert"><strong>{error.storage ? "Stored analytics unavailable" : "Analytics could not be loaded"}</strong><p>{error.message}</p>{error.storage && <p>Enable allocation run storage on the service to record measurable history.</p>}{error.traceId && <small>Reference: <code>{error.traceId}</code></small>}</div>}
      {metrics && <section aria-label="Run analytics">
        <p className={base.help}>Loaded period: {metrics.window.from} to {metrics.window.to} (end exclusive). Newest {metrics.maxRuns} records at most.</p>
        {metrics.truncated && <div className={base.warning}><strong>History sample is limited</strong><p>More records exist in this period. These totals describe only the returned sample.</p></div>}
        <div className={styles.cards}>
          <div><span>Stored runs</span><strong data-testid="analytics-run-count">{metrics.totals.runs}</strong></div><div><span>Fixture runs</span><strong>{metrics.totals.fixtureRuns}</strong></div><div><span>Live service runs</span><strong data-testid="analytics-live-count">{metrics.totals.liveRuns ?? "Not reported"}</strong></div><div><span>Candidate occurrences</span><strong>{metrics.totals.candidateOccurrences}</strong></div><div><span>Validated candidate occurrences</span><strong>{metrics.totals.validatedCandidateOccurrences}</strong></div>
        </div>
        <p className={base.help}>Run outcomes: {metrics.totals.completed} completed · {metrics.totals.truncated} limited · {metrics.totals.errors} errors. Completion does not imply scheduling approval.</p>
        {metrics.totals.runs === 0 ? <div className={styles.panel}><h2>No stored runs in this period</h2><p className={base.muted}>Run allocation searches with persistence enabled, or choose another date range.</p></div> : <div className={styles.columns}>
          <section className={styles.panel}><h2>Runs by operation</h2><ul className={styles.bars}>{Object.entries(operationLabels).map(([operation, label]) => <li key={operation}><div><span>{label}</span><strong>{metrics.operations[operation as keyof typeof operationLabels]}</strong></div><div className={styles.track}><span style={{ width: `${100 * metrics.operations[operation as keyof typeof operationLabels] / Math.max(1, metrics.totals.runs)}%` }} /></div></li>)}</ul></section>
          <section className={styles.panel}><h2>Search outcomes</h2><p className={base.help}>Direct, relocation and bounded searches only. Score and validation requests are excluded.</p><dl className={styles.list}>
            <div><dt>Complete with candidates</dt><dd>{metrics.searchOutcomes.completeWithCandidates}</dd></div><div><dt>Complete without candidates</dt><dd>{metrics.searchOutcomes.completeWithoutCandidates}</dd></div><div><dt>Limited with candidates</dt><dd>{metrics.searchOutcomes.truncatedWithCandidates}</dd></div><div><dt>Limited without candidates</dt><dd>{metrics.searchOutcomes.truncatedWithoutCandidates}</dd></div><div><dt>Search errors</dt><dd>{metrics.searchOutcomes.errors}</dd></div>
          </dl></section>
        </div>}
        <div className={styles.columns}><section className={styles.panel}><h2>Recorded computation latency</h2><p className={base.help}>{metrics.latency.sampleCount} usable samples. Includes input preparation; excludes the final database write.</p><dl className={styles.list}><div><dt>Median (p50)</dt><dd>{milliseconds(metrics.latency.p50Ms)}</dd></div><div><dt>p95</dt><dd>{milliseconds(metrics.latency.p95Ms)}</dd></div><div><dt>Maximum</dt><dd>{milliseconds(metrics.latency.maxMs)}</dd></div></dl></section>
          <section className={styles.panel}><h2>Candidate assessment states</h2><dl className={styles.list}>{Object.entries(metrics.candidateStatuses).map(([state, total]) => <div key={state}><dt>{state}</dt><dd>{total}</dd></div>)}</dl><p className={base.help}>Occurrences may repeat across search and scoring runs. Fixture evidence cannot establish authoritative validity.</p></section></div>
        <section className={styles.panel}><h2>Data quality and limits</h2><p className={base.help}>{metrics.excluded.invalidRecords} invalid records excluded · {metrics.excluded.missingLatency} missing latency samples · {metrics.totals.unknownModeRuns} runs with unknown data mode.</p><ul className={base.searchReasons}>{metrics.limitations.map((limit, index) => <li key={index}>{limit}</li>)}</ul></section>
      </section>}
    </main>
  </div>;
}
