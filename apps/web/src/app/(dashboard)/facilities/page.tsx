"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { getFacilities } from "@/lib/facilities/facilities-service";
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
type RoomErrors = Partial<Record<(typeof roomFields)[number]["name"], string>>;

export default function FacilitiesPage() {
  const [facilities, setFacilities] = useState(getFacilities);
  const [search, setSearch] = useState("");
  const [building, setBuilding] = useState("");
  const [type, setType] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [selected, setSelected] = useState<Facility | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const registerDialogRef = useRef<HTMLDialogElement>(null);
  const registerButtonRef = useRef<HTMLButtonElement>(null);
  const registerFormRef = useRef<HTMLFormElement>(null);
  const [roomErrors, setRoomErrors] = useState<RoomErrors>({});
  const [registeredCode, setRegisteredCode] = useState("");
  const [editing, setEditing] = useState<Facility | null>(null);

  const buildings = useMemo(() => [...new Set(facilities.map((item) => item.building))].sort(), [facilities]);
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

  function openDetails(item: Facility) {
    setSelected(item);
    dialogRef.current?.showModal();
  }

  function clearFilters() {
    setSearch("");
    setBuilding("");
    setType("ALL");
    setStatus("ALL");
  }

  function editRoom(room: Facility) {
    dialogRef.current?.close();
    setEditing(room);
    setRoomErrors({});
    registerDialogRef.current?.showModal();
  }

  function deleteRoom(room: Facility) {
    if (!window.confirm(`Delete ${room.code} from this session's directory?`)) return;
    setFacilities((current) => current.filter((item) => item.id !== room.id));
    setRegisteredCode(`${room.code} deleted`);
    dialogRef.current?.close();
  }

  function registerRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (name: string) => String(data.get(name) ?? "").trim();
    const code = value("code");
    const name = value("name");
    const roomBuilding = value("building");
    const floor = value("floor");
    const roomType = types.find((option) => option === value("type")) ?? null;
    const capacity = value("capacity") === "" ? null : Number(value("capacity"));
    const roomStatus = statuses.find((option) => option === value("status")) ?? "Unknown";
    const errors: RoomErrors = {};

    if (!code) errors.code = "Enter a room code.";
    else if (facilities.some((room) => room.id !== editing?.id && normalizeRoomCode(room.code) === normalizeRoomCode(code))) {
      errors.code = "This room code is already registered.";
    }
    if (!name) errors.name = "Enter a room name.";
    if (!roomBuilding) errors.building = "Enter a building.";
    if (capacity !== null && (!Number.isSafeInteger(capacity) || capacity <= 0)) {
      errors.capacity = "Enter a positive whole number.";
    }

    setRoomErrors(errors);
    const firstInvalidField = roomFields.find((field) => errors[field.name]);
    if (firstInvalidField) {
      if (firstInvalidField) {
        const input = form.elements.namedItem(firstInvalidField.name);
        if (input instanceof HTMLElement) input.focus();
      }
      return;
    }

    const room: Facility = {
      id: editing?.id ?? crypto.randomUUID(),
      code,
      name,
      building: roomBuilding,
      floor,
      type: roomType,
      capacity,
      status: roomStatus,
      notes: value("notes"),
      equipment: [...new Set(value("equipment").split(",").map((item) => item.trim()).filter(Boolean))],
    };
    setFacilities((current) => editing ? current.map((item) => item.id === editing.id ? room : item) : [room, ...current]);
    clearFilters();
    setRegisteredCode(`${code} ${editing ? "updated" : "registered"}`);
    registerDialogRef.current?.close();
  }

  function resetRegistration() {
    registerFormRef.current?.reset();
    setRoomErrors({});
    setEditing(null);
    registerButtonRef.current?.focus();
  }

  return (
    <main className="site-shell facilities-page">
      <header className="header">
        <div className="brand-symbol">U</div>
        <div className="brand-copy"><strong>UniSchedule <span>AI</span></strong><small>University timetable workspace</small></div>
        <span className="header-pill">Faculty of Science</span>
      </header>

      <nav className="tabs" aria-label="Workspace views">
        <Link href="/">Timetable explorer</Link>
        <Link href="/facilities" className="active" aria-current="page">Facilities</Link>
      </nav>

      <section className="facilities-intro">
        <p className="eyebrow">CAMPUS RESOURCES</p>
        <h1>Find the right <em>space.</em></h1>
        <p className="hero-subtitle">Explore rooms and labs across campus buildings.</p>
      </section>

      <div className="notice" role="note"><span aria-hidden="true">ⓘ</span><p><strong>University of Kelaniya · Faculty of Science directory.</strong> Seating capacity and current availability are unconfirmed. Changes made here last for this session; the directory is not connected to live bookings.</p></div>

      <section aria-labelledby="overview-heading" className="facilities-overview">
        <div className="facilities-section-heading"><div><p className="eyebrow">AT A GLANCE</p><h2 id="overview-heading">Campus facilities</h2></div><p>These totals cover the full directory, regardless of the filters below.</p></div>
        <div className="facilities-stats">
          <article className="panel"><strong>{summary.total}</strong><span>Total facilities</span></article>
          <article className="panel"><strong>{summary.available}</strong><span>Available facilities</span></article>
          <article className="panel"><strong>{summary.unknown}</strong><span>Availability unknown</span></article>
          <article className="panel"><strong className={summary.capacity === null ? "facilities-unconfirmed-total" : undefined}>{summary.capacity ?? "Capacity unconfirmed"}</strong><span>Total seating capacity</span></article>
        </div>
      </section>

      <section aria-labelledby="directory-heading" className="facilities-directory panel">
        <div className="facilities-section-heading facilities-directory-heading">
          <div><p className="eyebrow">DIRECTORY</p><h2 id="directory-heading">Facilities</h2></div>
          <button ref={registerButtonRef} className="primary-button" type="button" onClick={() => registerDialogRef.current?.showModal()}>+ Register Room</button>
        </div>
        <div role="status">{registeredCode && <p className="facilities-registration-success">Room <strong>{registeredCode}</strong>.</p>}</div>
        <div className="facilities-filters">
          <label>Search rooms<input className="field" type="search" placeholder="Code, name, or building" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label>Building<select className="select" value={building} onChange={(event) => setBuilding(event.target.value)}><option value="">All buildings</option>{buildings.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Facility type<select className="select" value={type} onChange={(event) => setType(event.target.value)}><option value="ALL">All types</option><option value="UNKNOWN">Type unconfirmed</option>{types.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Status<select className="select" value={status} onChange={(event) => setStatus(event.target.value)}><option value="ALL">All statuses</option>{statuses.map((value) => <option key={value}>{value}</option>)}</select></label>
          <button className="facilities-clear" type="button" onClick={clearFilters}>Clear filters</button>
        </div>

        <p className="facilities-count" role="status">{matches.length === summary.total ? `${summary.total} facilities` : `${matches.length} of ${summary.total} facilities`}</p>
        {matches.length ? <div className="facilities-list" role="list">
          {matches.map((item) => <article className="facilities-row" role="listitem" key={item.id}>
            <div className="facilities-identity"><strong>{item.code}</strong><span>{item.name}</span></div>
            <div className="facilities-meta"><span className="facilities-mobile-label">Building</span>{item.building}</div>
            <div className="facilities-meta"><span className="facilities-mobile-label">Type</span>{item.type ?? "Type unconfirmed"}</div>
            <div className="facilities-meta"><span className="facilities-mobile-label">Capacity</span>{item.capacity === null ? "Capacity unconfirmed" : `${item.capacity} seats`}</div>
            <div><span className={`facilities-badge facilities-badge-${item.status.toLowerCase().replace(" ", "-")}`}>{item.status}</span></div>
            <button className="facilities-details-button" type="button" onClick={() => openDetails(item)} aria-label={`View details for ${item.code}`}>View Details</button>
          </article>)}
        </div> : <div className="empty-state"><strong>No facilities match your search.</strong><p>Try a different room, building, type, or status, or clear the filters.</p><button className="facilities-clear" type="button" onClick={clearFilters}>Clear filters</button></div>}
      </section>

      <dialog ref={registerDialogRef} className="facilities-dialog" aria-labelledby="register-room-title" aria-describedby="register-room-note" onClose={resetRegistration}>
        <div className="facilities-dialog-heading">
          <div>
            <h2 id="register-room-title">{editing ? "Edit Room" : "Register Room"}</h2>
            <p id="register-room-note">Changes reset when you refresh the page. Leave unverified details blank.</p>
          </div>
        </div>
        <form key={editing?.id ?? "new"} ref={registerFormRef} onSubmit={registerRoom} noValidate>
          <div className="facilities-room-fields">
            {roomFields.map((field) => {
              const id = `register-room-${field.name}`;
              const error = roomErrors[field.name];
              const attributes = {
                id,
                name: field.name,
                required: ["code", "name", "building"].includes(field.name),
                "aria-invalid": error ? true : undefined,
                "aria-describedby": error ? `${id}-error` : undefined,
              };
              return (
                <div className={field.name === "equipment" ? "facilities-equipment" : undefined} key={field.name}>
                  <label htmlFor={id}>{field.label}</label>
                  {field.name === "type" || field.name === "status" ? (
                    <select className="select" defaultValue={field.name === "type" ? editing?.type ?? "" : editing?.status ?? "Unknown"} {...attributes}>
                      {field.name === "type" && <option value="">Type unconfirmed</option>}
                      {(field.name === "type" ? types : statuses).map((option) => <option key={option}>{option}</option>)}
                    </select>
                  ) : (
                    <input
                      className="field"
                      defaultValue={editing ? (field.name === "equipment" ? editing.equipment.join(", ") : editing[field.name] ?? "") : ""}
                      type={field.name === "capacity" ? "number" : "text"}
                      min={field.name === "capacity" ? 1 : undefined}
                      step={field.name === "capacity" ? 1 : undefined}
                      placeholder={"placeholder" in field ? field.placeholder : undefined}
                      list={"list" in field ? field.list : undefined}
                      autoFocus={field.name === "code"}
                      {...attributes}
                    />
                  )}
                  {error && <p className="facilities-room-error" id={`${id}-error`} role="alert">{error}</p>}
                </div>
              );
            })}
            <datalist id="room-buildings">{buildings.map((option) => <option key={option} value={option} />)}</datalist>
          </div>
          <div className="facilities-dialog-actions">
            <button className="facilities-clear" type="button" onClick={() => registerDialogRef.current?.close()}>Cancel</button>
            <button className="primary-button" type="submit">{editing ? "Save changes" : "Register Room"}</button>
          </div>
        </form>
      </dialog>

      <dialog ref={dialogRef} className="facilities-dialog" aria-labelledby="facility-dialog-title" onClose={() => setSelected(null)}>
        {selected && <><div className="facilities-dialog-heading"><div><p className="eyebrow">FACILITY DETAILS</p><h2 id="facility-dialog-title">{selected.name}</h2><p>{selected.code}</p></div><button type="button" className="facilities-dialog-close" onClick={() => dialogRef.current?.close()} aria-label="Close facility details">×</button></div>
          <dl className="facilities-detail-grid"><div><dt>ID</dt><dd>{selected.id}</dd></div><div><dt>Room code</dt><dd>{selected.code}</dd></div><div><dt>Room name</dt><dd>{selected.name}</dd></div><div><dt>Building</dt><dd>{selected.building}</dd></div><div><dt>Floor</dt><dd>{selected.floor || "Floor unconfirmed"}</dd></div><div><dt>Type</dt><dd>{selected.type ?? "Type unconfirmed"}</dd></div><div><dt>Capacity</dt><dd>{selected.capacity === null ? "Capacity unconfirmed" : `${selected.capacity} seats`}</dd></div><div><dt>Status</dt><dd><span className={`facilities-badge facilities-badge-${selected.status.toLowerCase().replace(" ", "-")}`}>{selected.status}</span></dd></div><div className="facilities-equipment"><dt>Notes</dt><dd>{selected.notes || "No notes recorded."}</dd></div><div className="facilities-equipment"><dt>Equipment</dt><dd>{selected.equipment.length ? <ul>{selected.equipment.map((equipment) => <li key={equipment}>{equipment}</li>)}</ul> : "Equipment unconfirmed"}</dd></div></dl>
          <div className="facilities-dialog-actions"><button className="facilities-clear" type="button" onClick={() => editRoom(selected)}>Edit</button><button className="facilities-clear" type="button" onClick={() => deleteRoom(selected)}>Delete</button></div>
        </>}
      </dialog>
      <footer>UniSchedule AI · University of Kelaniya Faculty of Science</footer>
    </main>
  );
}
