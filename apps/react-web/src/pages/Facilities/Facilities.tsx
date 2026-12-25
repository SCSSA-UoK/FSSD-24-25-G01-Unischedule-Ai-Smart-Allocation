

import { Link } from "react-router-dom";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { getFacilities, getFacility, createFacility, updateFacility, deleteFacility, type FacilityUpdate } from "@/lib/facilities/facilities-service";
import { matchesFacilitySearch, normalizeRoomCode, type Facility } from "@/lib/facilities/faculty-data";
import "./facilities.css";

const types: NonNullable<Facility["type"]>[] = ["Lecture Room", "Computer Lab", "Laboratory", "Hall", "Lecture Theatre", "Meeting Room"];
const statuses: Facility["status"][] = ["Unknown", "Available", "In Use", "Maintenance"];
const roomFields = [
  { name: "code", label: "Room code", placeholder: "A7 308" },
  { name: "name", label: "Room name", placeholder: "Applied Computing Lab" },
  { name: "building", label: "Building", list: "room-buildings" },
  { name: "floor", label: "Floor (optional)", placeholder: "Ground or 2" },
  { name: "type", label: "Facility type" },
  { name: "capacity", label: "Seating capacity (if confirmed)" },
  { name: "status", label: "Status" },
  { name: "equipment", label: "Equipment (optional)", placeholder: "Projector, 30 computers" },
  { name: "notes", label: "Notes (optional)" },
] as const;

export default function FacilitiesPage() {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [editEnabled, setEditEnabled] = useState(false);
  const [referenceMode, setReferenceMode] = useState<"fixture" | "unavailable">("unavailable");
  const [mode, setMode] = useState<"details" | "create" | "edit" | "delete">("details");
  const [detailState, setDetailState] = useState<"loading" | "ready" | "error">("loading");
  const detailRequest = useRef<AbortController | null>(null);
  const [created, setCreated] = useState<Facility | null>(null);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [roomNotice, setRoomNotice] = useState("");
  const [deleteNotice, setDeleteNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    getFacilities(controller.signal).then(({ rooms, editEnabled: enabled, referenceMode: references }) => {
      if (controller.signal.aborted) return;
      setFacilities(rooms);
      setEditEnabled(enabled);
      setReferenceMode(references);
      setLoadState("ready");
    }).catch(() => {
      if (!controller.signal.aborted) { setEditEnabled(false); setLoadState("error"); }
    });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => () => detailRequest.current?.abort(), []);

  function retry() {
    setLoadState("loading");
    setAttempt((current) => current + 1);
  }
  const [search, setSearch] = useState("");
  const [building, setBuilding] = useState("");
  const [type, setType] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [selected, setSelected] = useState<Facility | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const buildings = useMemo(() => [...new Set([...facilities.map(item => item.building), ...(building ? [building] : [])])].sort(), [facilities, building]);
  const summary = useMemo(() => ({
    total: facilities.length,
    available: facilities.filter((item) => item.status === "Available").length,
    maintenance: facilities.filter((item) => item.status === "Maintenance").length,
    unknown: facilities.filter((item) => item.status === "Unknown").length,
    capacity: facilities.every((item) => item.capacity !== null)
      ? facilities.reduce((total, item) => total + (item.capacity ?? 0), 0) : null,
  }), [facilities]);
  const matches = useMemo(() => {
    return facilities.filter((item) =>
      (!building || item.building === building) &&
      (type === "ALL" || (type === "UNKNOWN" ? item.type === null : item.type === type)) &&
      (status === "ALL" || item.status === status) &&
      matchesFacilitySearch(item, search)
    );
  }, [facilities, search, building, type, status]);

  async function loadDetails(id: string) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setDetailState("loading");
    setEditError("");
    try {
      const { room, editEnabled: enabled, referenceMode: references } = await getFacility(id, controller.signal);
      if (controller.signal.aborted) return;
      setSelected(room);
      setEditEnabled(enabled);
      setReferenceMode(references);
      setDetailState("ready");
    } catch (error) {
      if (controller.signal.aborted) return;
      setDetailState("error");
      setEditError(error instanceof Error ? error.message : "Room details could not be loaded.");
    }
  }

  function openDetails(item: Facility) {
    setMode("details");
    setSelected(item);
    setEditError("");
    setRoomNotice("");
    dialogRef.current?.showModal();
    void loadDetails(item._id);
  }

  function openCreate() {
    setSelected(null);
    setMode("create");
    setEditError("");
    setRoomNotice("");
    dialogRef.current?.showModal();
  }

  async function refreshDirectory() {
    try {
      const { rooms, editEnabled: enabled, referenceMode: references } = await getFacilities();
      setFacilities(rooms);
      setEditEnabled(enabled);
      setReferenceMode(references);
      setLoadState("ready");
    } catch {
      setEditEnabled(false);
      setLoadState("error");
    }
  }

  async function saveRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const creating = mode === "create";
    if ((!creating && !selected) || !editEnabled || busy.current) return;
    setEditError("");
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "");
    const code = value("code").trim();
    const name = value("name").trim();
    const roomBuilding = value("building").trim();
    const capacity = value("capacity") === "" ? null : Number(value("capacity"));
    if (!normalizeRoomCode(code) || !name || !roomBuilding) { setEditError("Enter a room code, name and building."); return; }
    if (facilities.some(room => room._id !== selected?._id && normalizeRoomCode(room.code) === normalizeRoomCode(code))) {
      setEditError("This room code is already registered."); return;
    }
    const capacityInput = event.currentTarget.elements.namedItem("capacity") as HTMLInputElement;
    if (capacityInput.validity.badInput || (capacity !== null && (!Number.isSafeInteger(capacity) || capacity <= 0))) {
      setEditError("Enter a positive whole number for capacity, or leave it blank."); return;
    }
    const roomType = types.find(option => option === value("type")) ?? null;
    const roomStatus = statuses.find(option => option === value("status")) ?? "Unknown";
    const equipment = [...new Set(value("equipment").split(",").map(item => item.trim()).filter(Boolean))];
    const update: FacilityUpdate = {};
    if (selected) {
      if (code !== selected.code) update.code = code;
      if (name !== selected.name) update.name = name;
      if (roomBuilding !== selected.building) update.building = roomBuilding;
      if (value("floor") !== selected.floor) update.floor = value("floor");
      if (capacity !== selected.capacity) update.capacity = capacity;
      if (roomType !== selected.type) update.type = roomType;
      if (roomStatus !== selected.status) update.status = roomStatus;
      if (value("notes").replace(/\r\n?/g, "\n") !== (selected.notes ?? "").replace(/\r\n?/g, "\n")) update.notes = value("notes");
      if (value("equipment") !== selected.equipment.join(", ")) update.equipment = equipment;
      if (!Object.keys(update).length) { setMode("details"); return; }
    }
    busy.current = true;
    setSaving(true);
    setRoomNotice("");
    try {
      const saved = creating ? await createFacility({ code, name, building: roomBuilding, floor: value("floor"), type: roomType, capacity, status: roomStatus, equipment, notes: value("notes") }) : await updateFacility(selected!._id, update);
      if (creating || created?._id === saved._id) setCreated(saved);
      setSelected(saved);
      setRoomNotice(creating ? `Room ${saved.code} registered.` : `Room ${saved.code} updated.`);
      setMode("details");
      setDetailState("ready");
      setFacilities(current => creating ? [...current, saved] : current.map(room => room._id === saved._id ? saved : room));
      await refreshDirectory();
      await loadDetails(saved._id);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "The room could not be saved. Please try again.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!selected || !editEnabled || busy.current) return;
    busy.current = true;
    setSaving(true);
    setEditError("");
    try {
      await deleteFacility(selected._id);
      setDeleteNotice(`Room ${selected.code} deleted.`);
      setFacilities(current => current.filter(room => room._id !== selected._id));
      if (created?._id === selected._id) setCreated(null);
      dialogRef.current?.close();
      await refreshDirectory();
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Deletion could not be confirmed. Please try again.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function clearFilters() {
    setSearch("");
    setBuilding("");
    setType("ALL");
    setStatus("ALL");
  }

  return (
    <main className="site-shell facilities-page">
      <header className="header">
        <div className="brand-symbol">U</div>
        <div className="brand-copy"><strong>UniSchedule <span>AI</span></strong><small>University timetable workspace</small></div>
        <span className="header-pill">Faculty of Science</span>
      </header>

      <nav className="tabs" aria-label="Workspace views">
        <Link to="/">Timetable explorer</Link>
        <Link to="/facilities" className="active" aria-current="page">Facilities</Link>
      </nav>

      <section className="facilities-intro">
        <p className="eyebrow">CAMPUS RESOURCES</p>
        <h1>Find the right <em>space.</em></h1>
        <p className="hero-subtitle">Explore rooms and labs across campus buildings.</p>
      </section>

      <div className="notice" role="note"><span aria-hidden="true">ⓘ</span><p><strong>University of Kelaniya · Faculty of Science directory.</strong> Capacity and availability are shown as recorded in the directory. {editEnabled ? "Isolated local test database. Room registration and editing are enabled." : "Shared directory is read-only. Writes require an isolated local test database and explicit server opt-in."} {editEnabled && (referenceMode === "fixture" ? "Delete uses synthetic reference answers only." : "Deletion requires an authoritative Platform reference check; it is currently blocked.")}</p></div>

      <section aria-labelledby="overview-heading" className="facilities-overview">
        <div className="facilities-section-heading"><div><p className="eyebrow">AT A GLANCE</p><h2 id="overview-heading">Campus facilities</h2></div><p>These totals cover the full directory, regardless of the filters below.</p></div>
        <div className="facilities-stats">
          <article className="panel"><strong>{loadState === "ready" ? summary.total : "—"}</strong><span>Total facilities</span></article>
          <article className="panel"><strong>{loadState === "ready" ? summary.available : "—"}</strong><span>Available facilities</span></article>
          <article className="panel"><strong>{loadState === "ready" ? summary.unknown : "—"}</strong><span>Availability unknown</span></article>
          <article className="panel"><strong className={summary.capacity === null ? "facilities-unconfirmed-total" : undefined}>{loadState === "ready" ? summary.capacity ?? "Capacity unconfirmed" : "—"}</strong><span>Total seating capacity</span></article>
        </div>
      </section>

      <section aria-labelledby="directory-heading" className="facilities-directory panel">
        <div className="facilities-section-heading facilities-directory-heading">
          <div><p className="eyebrow">DIRECTORY</p><h2 id="directory-heading">Facilities</h2></div>
          <button className="primary-button" type="button" disabled={!editEnabled || saving} onClick={openCreate}>+ Register Room</button>
        </div>
        <div className="facilities-filters">
          <label>Search rooms<input className="field" type="search" placeholder="Code, name, or building" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label>Building<select className="select" value={building} onChange={(event) => setBuilding(event.target.value)}><option value="">All buildings</option>{buildings.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Facility type<select className="select" value={type} onChange={(event) => setType(event.target.value)}><option value="ALL">All types</option><option value="UNKNOWN">Type unconfirmed</option>{types.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Status<select className="select" value={status} onChange={(event) => setStatus(event.target.value)}><option value="ALL">All statuses</option>{statuses.map((value) => <option key={value}>{value}</option>)}</select></label>
          <button className="facilities-clear" type="button" onClick={clearFilters}>Clear filters</button>
        </div>

        {deleteNotice && <p className="facilities-count" role="status">{deleteNotice}</p>}
        {created && <p className="facilities-count" role="status">Room {created.code} registered. {loadState === "ready" && !matches.some(room => room._id === created._id) && <>Current filters hide this room. <button type="button" className="facilities-clear" onClick={clearFilters}>Clear filters</button></>}</p>}
        {loadState === "ready" && <p className="facilities-count" role="status">{matches.length === summary.total ? `${summary.total} facilities` : `${matches.length} of ${summary.total} facilities`}</p>}
        {loadState === "loading" ? <div className="empty-state" role="status">Loading facilities…</div>
          : loadState === "error" ? <div className="empty-state" role="alert"><strong>Facilities could not be loaded.</strong><p>Please try again.</p><button className="facilities-clear" type="button" onClick={retry}>Retry</button></div>
          : facilities.length === 0 ? <div className="empty-state" role="status"><strong>No facilities have been recorded.</strong></div>
          : matches.length ? <div className="facilities-list" role="list">
          {matches.map((item) => <article className="facilities-row" role="listitem" key={item._id}>
            <div className="facilities-identity"><strong>{item.code}</strong><span>{item.name}</span></div>
            <div className="facilities-meta"><span className="facilities-mobile-label">Building</span>{item.building}</div>
            <div className="facilities-meta"><span className="facilities-mobile-label">Type</span>{item.type ?? "Type unconfirmed"}</div>
            <div className="facilities-meta"><span className="facilities-mobile-label">Capacity</span>{item.capacity === null ? "Capacity unconfirmed" : `${item.capacity} seats`}</div>
            <div><span className={`facilities-badge facilities-badge-${item.status.toLowerCase().replace(" ", "-")}`}>{item.status}</span></div>
            <button className="facilities-details-button" type="button" onClick={() => openDetails(item)} aria-label={`View details for ${item.code}`}>View Details</button>
          </article>)}
        </div> : <div className="empty-state"><strong>No facilities match your search.</strong><p>Try a different room, building, type, or status, or clear the filters.</p><button className="facilities-clear" type="button" onClick={clearFilters}>Clear filters</button></div>}
      </section>

      <dialog ref={dialogRef} className="facilities-dialog" aria-labelledby="facility-dialog-title" onCancel={event => { if (saving) event.preventDefault(); }} onClose={() => { detailRequest.current?.abort(); setSelected(null); setMode("details"); setEditError(""); }}>
        {(selected || mode === "create") && <><div className="facilities-dialog-heading"><div><p className="eyebrow">FACILITY DETAILS</p><h2 id="facility-dialog-title">{mode === "create" ? "Register Room" : mode === "edit" ? "Edit Room" : mode === "delete" ? "Delete Room" : selected?.name}</h2><p>{selected?.code}</p></div><button type="button" className="facilities-dialog-close" onClick={() => dialogRef.current?.close()} aria-label="Close facility details" disabled={saving}>×</button></div>
          {mode === "create" || mode === "edit" ? <form key={`${mode}:${selected?._id ?? "new"}`} onSubmit={saveRoom} noValidate>
            <fieldset disabled={saving} className="facilities-edit-fields">
              <div className="facilities-room-fields">
                {roomFields.map(field => {
                  const id = `edit-room-${field.name}`;
                  return <div key={field.name} className={field.name === "equipment" ? "facilities-equipment" : undefined}>
                    <label htmlFor={id}>{field.label}</label>
                    {field.name === "type" || field.name === "status"
                      ? <select id={id} name={field.name} className="select" defaultValue={selected?.[field.name] ?? (field.name === "status" ? "Unknown" : "")}>
                          {field.name === "type" && <option value="">Type unconfirmed</option>}
                          {(field.name === "type" ? types : statuses).map(option => <option key={option}>{option}</option>)}
                        </select>
                      : field.name === "notes" ? <textarea id={id} name={field.name} className="field" defaultValue={selected?.notes ?? ""} />
                      : <input id={id} name={field.name} className="field" type={field.name === "capacity" ? "number" : "text"}
                          defaultValue={field.name === "equipment" ? selected?.equipment.join(", ") ?? "" : selected?.[field.name] ?? ""}
                          min={field.name === "capacity" ? 1 : undefined} step={field.name === "capacity" ? 1 : undefined}
                          placeholder={"placeholder" in field ? field.placeholder : undefined} list={"list" in field ? field.list : undefined} />}
                  </div>;
                })}
                <datalist id="room-buildings">{buildings.map(option => <option key={option} value={option} />)}</datalist>
              </div>
            </fieldset>
            {editError && <p className="facilities-room-error" role="alert">{editError}</p>}
            <div className="facilities-dialog-actions">
              <button className="facilities-clear" type="button" disabled={saving} onClick={() => { if (mode === "create") dialogRef.current?.close(); else setMode("details"); setEditError(""); }}>Cancel</button>
              <button className="primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : mode === "create" ? "Register Room" : "Save changes"}</button>
            </div>
          </form> : mode === "delete" && selected ? <>
            <p>Delete {selected.code} — {selected.name}? The server must confirm that no active reference prevents deletion.</p>
            {editError && <p role="alert" className="facilities-room-error">{editError}</p>}
            <div className="facilities-dialog-actions"><button className="facilities-clear" type="button" disabled={saving} onClick={() => { setMode("details"); setEditError(""); }}>Cancel</button><button className="primary-button" type="button" disabled={saving} onClick={confirmDelete}>{saving ? "Deleting..." : "Confirm delete"}</button></div>
          </> : detailState === "loading" ? <p role="status">Loading room details...</p>
          : detailState === "error" && selected ? <div role="alert"><p>{editError}</p><button className="facilities-clear" type="button" onClick={() => void loadDetails(selected._id)}>Retry</button></div>
          : selected && <>{roomNotice && <p className="facilities-count" role="status">{roomNotice}</p>}<dl className="facilities-detail-grid"><div><dt>ID</dt><dd>{selected.id}</dd></div><div><dt>MongoDB ID</dt><dd>{selected._id}</dd></div><div><dt>Room code</dt><dd>{selected.code}</dd></div><div><dt>Room name</dt><dd>{selected.name}</dd></div><div><dt>Building</dt><dd>{selected.building}</dd></div><div><dt>Floor</dt><dd>{selected.floor || "Floor unconfirmed"}</dd></div><div><dt>Type</dt><dd>{selected.type ?? "Type unconfirmed"}</dd></div><div><dt>Capacity</dt><dd>{selected.capacity === null ? "Capacity unconfirmed" : `${selected.capacity} seats`}</dd></div><div><dt>Status</dt><dd><span className={`facilities-badge facilities-badge-${selected.status.toLowerCase().replace(" ", "-")}`}>{selected.status}</span></dd></div><div className="facilities-equipment"><dt>Notes</dt><dd>{selected.notes || "No notes recorded."}</dd></div><div className="facilities-equipment"><dt>Equipment</dt><dd>{selected.equipment.length ? <ul>{selected.equipment.map((equipment) => <li key={equipment}>{equipment}</li>)}</ul> : "Equipment unconfirmed"}</dd></div></dl>
          <div className="facilities-dialog-actions"><button className="facilities-clear" type="button" disabled={!editEnabled || saving} onClick={() => { setEditError(""); setMode("edit"); }}>Edit</button><button className="facilities-clear" type="button" disabled={!editEnabled || saving} onClick={() => { setEditError(""); setMode("delete"); }}>Delete</button></div></>}
        </>}
      </dialog>
      <footer>UniSchedule AI · University of Kelaniya Faculty of Science</footer>
    </main>
  );
}
