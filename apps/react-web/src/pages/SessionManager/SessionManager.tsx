import { useEffect, useRef, useState, type FormEvent } from "react";
import { Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import type { ReferenceSession } from "../DegreeTimetables/degree-filter";
import "./manager.css";

type Session = ReferenceSession & { id: string; editVersion?: number;
  registeredStudents?: number | null;
  requiredFacilities?: string[] | null;
  requiredWorkingComputers?: number | null;
  studentGroupIds?: string[] | null;
};

function AllocationSummary({ session: s }: { session: Session }) {
  const review: string[] = [];
  if (s.registeredStudents == null) review.push("enrolment");
  if (s.requiredWorkingComputers == null) review.push("computers");
  if (s.requiredFacilities == null) review.push("equipment");
  if (!s.studentGroupIds?.length) review.push("group ID");
  else if (s.studentGroupIds.length > 1) review.push("multiple groups");
  if (!s.reportedLecturerIds?.length) review.push("lecturer ID");
  else if (s.reportedLecturerIds.length > 1) review.push("multiple lecturers");
  return <>
    <small>{s.registeredStudents ?? "?"} students · {s.requiredWorkingComputers ?? "?"} computers · {s.requiredFacilities?.join(", ") ?? "Equipment unknown"}{s.requiredFacilities?.length === 0 && "No equipment required"}</small>
    {!!s.studentGroupIds?.length && <small>{s.studentGroupIds.join(", ")}</small>}
    {review.length > 0 && <small className="tm-review">Allocation review needed — {review.join(", ")}</small>}
  </>;
}
type Person = { id: string; displayName?: string; name?: string };
type Action = { mode: "add" } | { mode: "edit" | "delete"; session: Session };
const api = "/platform-api/reference-sessions";
const days = ["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY","SATURDAY","SUNDAY"];
const pretty = (d?: string | null) => d ? d[0] + d.slice(1).toLowerCase() : "Unknown";
const slot = (s: Session) => pretty(s.dayOfWeek) + " " + (s.startTime || "").slice(0,5) + " – " + (s.endTime || "").slice(0,5);
const name = (p: Person) => p.displayName || p.name || p.id;
const label = (s: Session) => [s.moduleTitle, s.moduleCodes?.join(" "), s.roomCode, s.group, s.studentGroupIds?.join(" "), s.requiredFacilities?.join(" "),
  s.reportedLecturerNames?.join(" "), s.academicYear, s.semester, s.sessionType, s.originalSessionId].join(" ").toLowerCase();

async function read<T>(url: string, signal: AbortSignal): Promise<T[]> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw Error("Could not load timetable records. Check Platform and refresh.");
  const data = await response.json();
  if (!Array.isArray(data)) throw Error("Unexpected Platform response.");
  return data;
}

export default function SessionManager() {
  const [rows, setRows] = useState<Session[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [search, setSearch] = useState("");
  const [day, setDay] = useState("");
  const [year, setYear] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<Action | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setLoading(true);
    setError("");
    Promise.all([read<Session>(api, signal), read<Person>("/platform-api/lecturers", signal)])
      .then(([sessions, lecturers]) => {
        if (!signal.aborted) { setRows(sessions); setPeople(lecturers); }
      }).catch(() => {
        if (!signal.aborted) setError("Cannot load sessions or lecturers. Check Platform and refresh.");
      }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  const visible = rows.filter(s => (!day || day === s.dayOfWeek) && (!year || String(s.yearOfStudy) === year)
    && label(s).includes(search.trim().toLowerCase()));
  function saved(message: string) {
    setNotice(message);
    setAction(null);
    setRevision(v => v + 1);
  }
  return <main className="tm">
    <header><div><p className="us-eyebrow">Weekly timetable</p><h1>Manage sessions</h1>
      <p>Changes update reference timetables for everyone, including the source for simulations.</p></div>
      <button className="us-button us-button--primary" disabled={loading || !!error} onClick={() => setAction({mode:"add"})}>
        <Plus size={17}/> Add session</button></header>
    <section className="tm-panel">
      <div className="tm-tools">
        <input type="search" aria-label="Search sessions" placeholder="Module, lecturer, room or group" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="Filter by weekday" value={day} onChange={e=>setDay(e.target.value)}>
          <option value="">All days</option>{days.map(d=><option key={d} value={d}>{pretty(d)}</option>)}</select>
        <select aria-label="Filter by year" value={year} onChange={e=>setYear(e.target.value)}>
          <option value="">All years</option>{[1,2,3,4].map(y=><option key={y} value={y}>Year {y}</option>)}</select>
        <button className="us-button" disabled={loading} onClick={()=>{setNotice(""); setRevision(v=>v+1);}}><RefreshCw size={15}/> Refresh</button>
      </div>
      {notice && <p className="tm-success" role="status">{notice}</p>}
      {error ? <p role="alert">{error}</p> : loading ? <p>Loading timetable…</p> : <>
        <p>{visible.length} of {rows.length} sessions</p>
        {!visible.length && <p>No sessions match. Clear your filters or add a session.</p>}
        {visible.map(s=><article key={s.id}>
          <div><strong>{s.moduleTitle || "Untitled session"}</strong><small>{s.moduleCodes?.join(" / ")} · {s.sessionType} {s.group}</small>
            <small>{s.reportedLecturerNames?.join(", ") || "Lecturer unassigned"}</small><AllocationSummary session={s}/></div>
          <div><strong>{slot(s)}</strong><small>{s.roomCode || "Room unassigned"}</small></div>
          <div>Year {s.yearOfStudy || "—"}<small>{s.academicYear} · {s.semester}</small></div>
          <div className="tm-actions">
            <button className="us-button" onClick={()=>setAction({mode:"edit",session:s})}><Pencil size={14}/> Edit</button>
            <button className="us-button tm-danger" onClick={()=>setAction({mode:"delete",session:s})}><Trash2 size={14}/> Delete</button>
          </div>
        </article>)}
      </>}
    </section>
    {action && <Editor action={action} people={people} rows={rows}
      close={()=>setAction(null)} saved={saved}/>}
  </main>;
}

function Editor({action, people, rows, close, saved}: {
  action: Action; people: Person[]; rows: Session[];
  close: ()=>void; saved: (message:string)=>void;
}) {
  const s = action.mode === "add" ? undefined : action.session;
  const deleting = action.mode === "delete";
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [ids,setIds] = useState(s?.reportedLecturerIds ?? []);
  const [none, setNone] = useState(s?.requiredFacilities?.length === 0);
  const [filter,setFilter] = useState("");
  useEffect(()=>{
    const el = dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const val = (field:string)=>String(data.get(field) ?? "").trim();
    if (!deleting && val("startTime") >= val("endTime")) {
      setError("End time must be after start time."); return;
    }
    const fields = Object.fromEntries(data);
    const tokens = (field: string) => val(field) ? val(field).split(",").map(v => v.trim()) : null;
    const count = (field: string) => val(field) ? Number(val(field)) : null;
    const body = deleting ? undefined : JSON.stringify({...fields, yearOfStudy:Number(val("yearOfStudy")),
      moduleCodes:val("moduleCodes").split(",").map(c=>c.trim()).filter(Boolean), reportedLecturerIds:ids,
      registeredStudents:count("registeredStudents"), requiredWorkingComputers:count("requiredWorkingComputers"),
      requiredFacilities:none ? [] : tokens("requiredFacilities"), studentGroupIds:tokens("studentGroupIds"),
      replaceRequirements:true});
    setError(""); setBusy(true);
    try {
      const url = s ? api + "/" + encodeURIComponent(s.id) + "?version=" + (s.editVersion ?? 0) : api;
      const response = await fetch(url, {method:deleting ? "DELETE" : s ? "PUT" : "POST",
        headers:{"Content-Type":"application/json","X-Timetable-Editor":"local"}, body});
      if (!response.ok) {
        const detail = await response.json().catch(()=>null);
        setError(detail?.message || "Could not save changes. Check the fields and try again.");
        return;
      }
      saved(deleting ? "Session deleted." : s ? "Session updated." : "Session added.");
    } catch { setError("Connection lost. Refresh the session list before retrying."); }
    finally { setBusy(false); }
  }
  return <dialog className="tm-dialog" ref={dialog} aria-labelledby="tm-title" onCancel={e=>{e.preventDefault(); if(!busy) close();}}>
    <form onSubmit={submit}>
      <header><h2 id="tm-title">{deleting ? "Delete session?" : s ? "Edit session" : "Add session"}</h2>
        <button type="button" className="us-button" aria-label="Close" disabled={busy} onClick={close}><X size={16}/></button></header>
      {deleting && s ? <p><strong>{s.moduleTitle} · {slot(s)} · {s.roomCode}</strong><br/>This permanently deletes this weekly reference session for everyone.</p> :
        <div className="tm-grid">
          <label className="tm-full">Module title<input required name="moduleTitle" defaultValue={s?.moduleTitle ?? ""}/></label>
          <label>Module codes, comma separated<input required name="moduleCodes" placeholder="COSC 12033, BECS 12233" defaultValue={s?.moduleCodes?.join(", ")}/></label>
          <label>Session type<input required name="sessionType" list="tm-types" defaultValue={s?.sessionType || "LECTURE"}/></label>
          <datalist id="tm-types">{["LECTURE","PRACTICAL","TUTORIAL","LAB"].map(t=><option key={t}>{t}</option>)}</datalist>
          <label>Academic year<input required name="academicYear" list="tm-periods" placeholder="2024/2025" defaultValue={s?.academicYear ?? ""}/></label>
          <datalist id="tm-periods">{Array.from(new Set(rows.map(r=>r.academicYear))).filter(Boolean).map(y=><option key={y}>{y}</option>)}</datalist>
          <label>Semester<input required name="semester" list="tm-sem" defaultValue={s?.semester || "II"}/></label>
          <datalist id="tm-sem"><option>I</option><option>II</option></datalist>
          <label>Study year<select name="yearOfStudy" required defaultValue={s?.yearOfStudy ?? ""}><option value="">Select year</option>
            {[1,2,3,4].map(y=><option key={y} value={y}>Year {y}</option>)}</select></label>
          <label>Day<select name="dayOfWeek" defaultValue={s?.dayOfWeek || "MONDAY"}>{days.map(d=><option key={d} value={d}>{pretty(d)}</option>)}</select></label>
          <label>Start time<input name="startTime" type="time" required defaultValue={s?.startTime?.slice(0,5)}/></label>
          <label>End time<input name="endTime" type="time" required defaultValue={s?.endTime?.slice(0,5)}/></label>
          <label>Room (optional)<input name="roomCode" list="tm-rooms" defaultValue={s?.roomCode ?? ""}/></label>
          <datalist id="tm-rooms">{Array.from(new Set(rows.map(r=>r.roomCode))).filter(Boolean).map(r=><option key={r}>{r}</option>)}</datalist>
          <label>Group (optional)<input name="group" defaultValue={s?.group ?? ""}/></label>
          <fieldset className="tm-full tm-requirements">
            <legend>Allocation requirements</legend>
            <p>Leave unknown values blank. Enter 0 only if no working computers are needed.</p>
            <div className="tm-grid">
              <label>Registered students<input name="registeredStudents" type="number" min="1" max="100000" step="1" placeholder="Unknown" defaultValue={s?.registeredStudents ?? ""}/></label>
              <label>Working computers required<input name="requiredWorkingComputers" type="number" min="0" max="100000" step="1" placeholder="Unknown" defaultValue={s?.requiredWorkingComputers ?? ""}/></label>
              <label className="tm-full">Student group IDs<input name="studentGroupIds" placeholder="BECS-Y2-G1, BECS-Y2-G2" defaultValue={s?.studentGroupIds?.join(", ")}/></label>
              <label className="tm-full">Required facility codes<input name="requiredFacilities" placeholder="projector, whiteboard" disabled={none} defaultValue={s?.requiredFacilities?.join(", ")}/></label>
            </div>
            <label className="tm-none"><input type="checkbox" checked={none} onChange={e=>setNone(e.target.checked)}/> No equipment required</label>
            <p>Separate IDs and codes with commas. Multiple groups or lecturers need review before allocation.</p>
          </fieldset>
          <div className="tm-full"><label>Lecturers ({ids.length})<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Find lecturer"/></label>
            <div className="tm-people">{ids.filter(id=>!people.some(p=>p.id===id)).map(id=><label key={id}>
              <input type="checkbox" checked onChange={()=>setIds(ids.filter(i=>i!==id))}/>{id} (missing from directory)</label>)}
              {people.filter(p=>ids.includes(p.id)||name(p).toLowerCase().includes(filter.toLowerCase()))
                .sort((a,b)=>Number(ids.includes(b.id))-Number(ids.includes(a.id))).map(p=><label key={p.id}>
                <input type="checkbox" checked={ids.includes(p.id)} onChange={e=>setIds(e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/>{name(p)}</label>)}</div>
          </div>
        </div>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" className="us-button" disabled={busy} onClick={close}>Cancel</button>
        <button className={"us-button " + (deleting ? "tm-remove" : "us-button--primary")} disabled={busy}>
          {busy ? "Saving…" : deleting ? "Delete permanently" : "Save session"}</button></footer>
    </form>
  </dialog>;
}
