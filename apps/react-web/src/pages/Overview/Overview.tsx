import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight, BarChart3, BookOpen, BrainCircuit, Building2,
  CalendarDays, ClipboardList, GitBranch, RefreshCw, Users,
} from "lucide-react";
import "./Overview.css";

type Totals = {
  lecturers?: number;
  referenceSessions?: number;
  courseAssociations?: number;
};
type ReferenceSession = {
  id?: string;
  moduleCodes?: string[] | null;
  moduleTitle?: string | null;
  dayOfWeek?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  roomCode?: string | null;
  yearOfStudy?: number | null;
};
const days = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Unable to retrieve data (HTTP ${res.status}).`);
  return (await res.json()) as T;
}

export default function Overview() {
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<Totals | null>(null);
  const [sessions, setSessions] = useState<ReferenceSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState("");
  const [sessionError, setSessionError] = useState("");
  const [selectedDay, setSelectedDay] = useState("MONDAY");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setStatusError("");
    setSessionError("");
    Promise.allSettled([
      getJson<Totals>("/platform-api/reference-data/status", controller.signal),
      getJson<ReferenceSession[]>("/platform-api/reference-sessions", controller.signal),
    ]).then(([totals, timetable]) => {
      if (controller.signal.aborted) return;
      if (totals.status === "fulfilled") setStatus(totals.value);
      else { setStatus(null); setStatusError("The Platform summary is unavailable."); }
      if (timetable.status === "fulfilled" && Array.isArray(timetable.value)) setSessions(timetable.value);
      else { setSessions([]); setSessionError("The timetable service is unavailable."); }
      setLoading(false);
    });
    return () => controller.abort();
  }, [revision]);

  const roomCount = useMemo(() => new Set(sessions.map(s => s.roomCode?.trim()).filter(Boolean)).size, [sessions]);
  const moduleCount = useMemo(() => new Set(sessions.flatMap(s => s.moduleCodes ?? [])).size, [sessions]);
  const daySessions = useMemo(() => sessions
    .filter(s => s.dayOfWeek?.toUpperCase() === selectedDay)
    .sort((a,b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""))
    .slice(0, 8), [sessions, selectedDay]);

  const indicators = [
    { label: "Lecturer directory", value: status?.lecturers, icon: Users, note: "Lecturer records" },
    { label: "Weekly sessions", value: status?.referenceSessions, icon: CalendarDays, note: "Scheduled entries" },
    { label: "Rooms recorded", value: sessionError ? undefined : roomCount, icon: Building2, note: "Distinct room codes in returned sessions" },
    { label: "Modules recorded", value: sessionError ? undefined : moduleCount, icon: BookOpen, note: "Distinct module codes in returned sessions" },
  ];

  return <main className="us-overview">
    <div className="us-overview-heading">
      <div><p className="us-eyebrow">UNIVERSITY OF KELANIYA · FACULTY OF SCIENCE</p>
        <h1>Academic dashboard</h1><p>Manage schedules, campus resources and academic operations from one workspace.</p>
      </div>
      <div className="us-overview-actions">
        <button type="button" className="us-button" onClick={() => setRevision(x => x + 1)} disabled={loading}>
          <RefreshCw size={15} className={loading ? "us-spinning" : ""} /> Refresh
        </button>
        <Link className="us-button us-button--primary" to="/simulations"><GitBranch size={15} /> New simulation</Link>
      </div>
    </div>
    {(statusError || sessionError) && <div className="us-overview-message" role="status">
      {statusError || sessionError} {statusError && sessionError ? "Please check that the Platform service is running." : "Other available sections can still be used."}
      <button onClick={() => setRevision(x => x + 1)} type="button">Retry</button>
    </div>}
    <section className="us-kpis" aria-label="Academic overview">
      {indicators.map(({label,value,icon:Icon,note}) => <article className="us-kpi" key={label}>
        <div className="us-kpi-top"><span>{label}</span><span className="us-kpi-icon"><Icon size={17}/></span></div>
        <strong>{loading && value === undefined ? "…" : value ?? "—"}</strong><small>{note}</small>
      </article>)}
    </section>
    <div className="us-overview-grid">
      <section className="us-overview-panel">
        <div className="us-overview-panel-heading"><div><h2>Weekly schedule</h2><p>Recorded sessions by weekday</p></div>
          <select aria-label="Select weekday" value={selectedDay} onChange={e=>setSelectedDay(e.target.value)}>
            {days.map(day=><option value={day} key={day}>{day.charAt(0)+day.slice(1).toLowerCase()}</option>)}
          </select>
        </div>
        <div className="us-table-wrap"><table className="us-table"><thead><tr><th>Module</th><th>Time</th><th>Room</th><th>Study year</th></tr></thead>
          <tbody>{daySessions.map((s,i)=><tr key={s.id ?? `${s.moduleCodes?.[0] ?? "session"}-${i}`}>
            <td><strong>{s.moduleCodes?.join(" / ") || "Not recorded"}</strong><small>{s.moduleTitle || "Title not recorded"}</small></td>
            <td>{s.startTime?.slice(0,5) ?? "—"} – {s.endTime?.slice(0,5) ?? "—"}</td>
            <td>{s.roomCode || "Not recorded"}</td><td>{s.yearOfStudy ? `Year ${s.yearOfStudy}` : "—"}</td>
          </tr>)}</tbody></table>
          {!loading && !daySessions.length && <p className="us-no-data">No sessions found for this weekday.</p>}
          {loading && <p className="us-no-data">Loading timetable…</p>}
        </div>
        <div className="us-panel-footer"><Link to="/degree-timetables">Open full timetable <ArrowRight size={14}/></Link></div>
      </section>
      <section className="us-overview-panel">
        <div className="us-overview-panel-heading"><div><h2>Quick access</h2><p>Go directly to a scheduling task</p></div></div>
        <div className="us-quick-links">
          {[
            {to:"/timetable",icon:CalendarDays,title:"Timetable Explorer",description:"Lecturer schedules and room/day lookup"},
            {to:"/degree-timetables",icon:BookOpen,title:"Programme & Modules",description:"BECS, COSC, PMAT, AMAT and STAT filters"},
            {to:"/simulations",icon:GitBranch,title:"Simulations",description:"Create, preview and inspect scenarios"},
            {to:"/allocation",icon:Building2,title:"Room Allocation",description:"Search, compare and review room alternatives"},
          ].map(item=>{const Icon=item.icon;return <Link className="us-quick-link" key={item.to} to={item.to}>
            <span className="us-quick-icon"><Icon size={18}/></span><span><strong>{item.title}</strong><small>{item.description}</small></span><ArrowRight size={15} className="us-quick-chevron"/>
          </Link>;})}
        </div>
      </section>
    </div>
    <section className="us-overview-panel us-workflow-panel">
      <div className="us-overview-panel-heading"><div><h2>Timetable recovery workflow</h2><p>Coordinate disruptions, allocations and approvals within a single process</p></div></div>
      <div className="us-workflow">
        {[
          {icon:ClipboardList,title:"Report disruption",description:"Record the affected lecture or room"},
          {icon:BrainCircuit,title:"Investigate",description:"Collect scheduling and facility details"},
          {icon:Building2,title:"Generate alternatives",description:"Compare room allocation proposals"},
          {icon:BarChart3,title:"Review and validate",description:"Check conflicts before approval"},
        ].map((item,i)=>{const Icon=item.icon;return <div className="us-workflow-step" key={item.title}>
          <span className="us-workflow-number">0{i+1}</span><span className="us-workflow-icon"><Icon size={18}/></span>
          <strong>{item.title}</strong><small>{item.description}</small>
        </div>;})}
      </div>
      <p className="us-workflow-note">The complete Operations and AI integration is still under development. Existing simulation and allocation functions remain available from the sidebar.</p>
    </section>
  </main>;
}
