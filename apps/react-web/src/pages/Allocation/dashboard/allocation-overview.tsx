import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, BarChart3, Building2 } from "lucide-react";
import { AllocationApiError, getScenarios } from "../_lib/client";
import type { ScenarioCatalog } from "../_lib/types";
import styles from "./allocation-overview.module.css";

type Period = { from: string; to: string };
type RunSummary = { runs: number; candidateOccurrences: number; truncated: boolean; maxRuns: number };
type LoadState<T> = { kind: "loading" } | { kind: "loaded"; value: T } | { kind: "error"; error: AllocationApiError };
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

function lastSevenUtcDays(): Period {
  const today = new Date();
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1);
  return { from: new Date(end - 7 * 86400000).toISOString(), to: new Date(end).toISOString() };
}

async function getRunSummary(period: Period, signal: AbortSignal): Promise<RunSummary> {
  const response = await fetch(`/allocation/api/analytics?${new URLSearchParams(period)}`, { signal, cache: "no-store" });
  let value: unknown;
  try { value = await response.json(); } catch {
    throw new AllocationApiError("The run summary service returned an unexpected response.");
  }
  if (!response.ok) {
    throw new AllocationApiError(
      record(value) && typeof value.message === "string" ? value.message : "Saved run history could not be loaded.",
      record(value) && typeof value.code === "string" ? value.code : undefined,
      record(value) && typeof value.traceId === "string" ? value.traceId : undefined,
    );
  }
  if (!record(value) || value.source !== "allocation-run-history" || value.historical !== true
      || !record(value.window) || value.window.from !== period.from || value.window.to !== period.to
      || typeof value.truncated !== "boolean" || !count(value.maxRuns) || value.maxRuns < 1
      || !record(value.totals) || !count(value.totals.runs) || !count(value.totals.candidateOccurrences)
      || value.totals.runs > value.maxRuns) {
    throw new AllocationApiError("The run summary service returned an unexpected response.");
  }
  return { runs: value.totals.runs, candidateOccurrences: value.totals.candidateOccurrences,
    truncated: value.truncated, maxRuns: value.maxRuns };
}

function Failure({ error, fallback }: { error: AllocationApiError; fallback: string }) {
  return <div className={styles.failure} role="status"><strong>{error.code === "RUN_STORAGE_UNAVAILABLE" ? "Run storage unavailable" : fallback}</strong><p>{error.message}</p>{error.traceId && <small>Reference: <code>{error.traceId}</code></small>}</div>;
}

export default function AllocationOverview() {
  const [catalog, setCatalog] = useState<LoadState<ScenarioCatalog>>({ kind: "loading" });
  const [history, setHistory] = useState<LoadState<RunSummary>>({ kind: "loading" });
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [period] = useState(lastSevenUtcDays);

  useEffect(() => {
    const controller = new AbortController();
    setCatalog({ kind: "loading" });
    getScenarios(controller.signal).then((value) => {
      if (!controller.signal.aborted) setCatalog({ kind: "loaded", value });
    }).catch((error) => {
      if (!controller.signal.aborted) setCatalog({ kind: "error", error: error instanceof AllocationApiError ? error
        : new AllocationApiError("The scenario service could not be reached. Please try again.") });
    });
    return () => controller.abort();
  }, [catalogAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    setHistory({ kind: "loading" });
    getRunSummary(period, controller.signal).then((value) => {
      if (!controller.signal.aborted) setHistory({ kind: "loaded", value });
    }).catch((error) => {
      if (!controller.signal.aborted) setHistory({ kind: "error", error: error instanceof AllocationApiError ? error
        : new AllocationApiError("Saved run history could not be reached. Please try again.") });
    });
    return () => controller.abort();
  }, [period, historyAttempt]);

  return <section className={styles.overview} aria-labelledby="allocation-overview-heading">
    <div className={styles.heading}>
      <div><p className={styles.eyebrow}>ROOM ALLOCATION</p><h2 id="allocation-overview-heading">Allocation workspace</h2><p>Explore room proposals, compare complete moves and inspect recorded results.</p></div>
      <div className={styles.links}><Link className={styles.primary} to="/allocation">Open allocation explorer <ArrowUpRight size={15} aria-hidden="true" /></Link><Link className={styles.secondary} to="/allocation/results">Saved results <ArrowUpRight size={15} aria-hidden="true" /></Link><Link className={styles.secondary} to="/allocation/analytics">Run analytics <ArrowUpRight size={15} aria-hidden="true" /></Link></div>
    </div>
    <div className={styles.panels}>
      <section className={styles.panel} aria-labelledby="allocation-overview-scenarios">
        <div className={styles.panelHeading}><Building2 size={18} aria-hidden="true" /><h3 id="allocation-overview-scenarios">Scenario inputs</h3></div>
        {catalog.kind === "loading" && <p role="status" className={styles.help}>Loading allocation scenarios…</p>}
        {catalog.kind === "error" && <Failure error={catalog.error} fallback="Scenario inputs unavailable" />}
        {catalog.kind === "loaded" && <>
          <p className={styles.mode}>{catalog.value.mode === "fixture" ? "Fixture scenarios · demonstration data" : "Live service scenarios · proposals remain pending"}</p>
          <dl className={styles.metrics}><div><dt>Published scenarios</dt><dd data-testid="dashboard-scenario-count">{catalog.value.scenarios.length}</dd></div></dl>
          {catalog.value.scenarios.length === 0 && <p className={styles.help}>No searchable scenarios are currently published by the service.</p>}
        </>}
        <button className={styles.refresh} disabled={catalog.kind === "loading"} onClick={() => setCatalogAttempt((value) => value + 1)}>{catalog.kind === "error" ? "Retry scenario overview" : "Refresh scenario overview"}</button>
      </section>
      <section className={styles.panel} aria-labelledby="allocation-overview-history">
        <div className={styles.panelHeading}><BarChart3 size={18} aria-hidden="true" /><h3 id="allocation-overview-history">Recorded run history</h3></div>
        <p className={styles.period}>Seven UTC dates: {period.from.slice(0, 10)} through {new Date(Date.parse(period.to) - 86400000).toISOString().slice(0, 10)}.</p>
        {history.kind === "loading" && <p role="status" className={styles.help}>Loading recorded run counts…</p>}
        {history.kind === "error" && <Failure error={history.error} fallback="Run summary unavailable" />}
        {history.kind === "loaded" && <>
          <dl className={styles.metrics}><div><dt>Stored runs</dt><dd data-testid="dashboard-run-count">{history.value.runs}</dd></div><div><dt>Candidate occurrences</dt><dd data-testid="dashboard-candidate-count">{history.value.candidateOccurrences}</dd></div></dl>
          {history.value.runs === 0 && <p className={styles.help}>No saved allocation runs were recorded in this period.</p>}
          {history.value.truncated && <p className={styles.warning}>Limited history sample: these counts describe at most the newest {history.value.maxRuns} runs in this period.</p>}
        </>}
        <button className={styles.refresh} disabled={history.kind === "loading"} onClick={() => setHistoryAttempt((value) => value + 1)}>{history.kind === "error" ? "Retry run summary" : "Refresh run summary"}</button>
      </section>
    </div>
    <p className={styles.limitations}>Scenario inputs and saved history are loaded independently. Recorded counts can include fixture runs; candidate occurrences can repeat across operations. These measurements do not represent applied room bookings or lecturer availability.</p>
  </section>;
}
