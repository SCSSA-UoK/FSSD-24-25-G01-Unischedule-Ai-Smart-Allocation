

import { Link } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { getFacilities } from "@/lib/facilities/facilities-service";
import { matchesFacilitySearch, type Facility } from "@/lib/facilities/faculty-data";
import "./facilities.css";

const types: NonNullable<Facility["type"]>[] = ["Lecture Room", "Computer Lab", "Laboratory", "Hall", "Lecture Theatre", "Meeting Room"];
const statuses: Facility["status"][] = ["Unknown", "Available", "In Use", "Maintenance"];
export default function FacilitiesPage() {
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getFacilities(controller.signal).then((rooms) => {
      if (controller.signal.aborted) return;
      setFacilities(rooms);
      setLoadState("ready");
    }).catch(() => {
      if (!controller.signal.aborted) setLoadState("error");
    });
    return () => controller.abort();
  }, [attempt]);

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

      <div className="notice" role="note"><span aria-hidden="true">ⓘ</span><p><strong>University of Kelaniya · Faculty of Science directory.</strong> Capacity and availability are shown as recorded in the directory. Room registration, editing and deletion are disabled for now.</p></div>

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
          <button className="primary-button" type="button" disabled>+ Register Room</button>
        </div>
        <div className="facilities-filters">
          <label>Search rooms<input className="field" type="search" placeholder="Code, name, or building" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label>Building<select className="select" value={building} onChange={(event) => setBuilding(event.target.value)}><option value="">All buildings</option>{buildings.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Facility type<select className="select" value={type} onChange={(event) => setType(event.target.value)}><option value="ALL">All types</option><option value="UNKNOWN">Type unconfirmed</option>{types.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Status<select className="select" value={status} onChange={(event) => setStatus(event.target.value)}><option value="ALL">All statuses</option>{statuses.map((value) => <option key={value}>{value}</option>)}</select></label>
          <button className="facilities-clear" type="button" onClick={clearFilters}>Clear filters</button>
        </div>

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

      <dialog ref={dialogRef} className="facilities-dialog" aria-labelledby="facility-dialog-title" onClose={() => setSelected(null)}>
        {selected && <><div className="facilities-dialog-heading"><div><p className="eyebrow">FACILITY DETAILS</p><h2 id="facility-dialog-title">{selected.name}</h2><p>{selected.code}</p></div><button type="button" className="facilities-dialog-close" onClick={() => dialogRef.current?.close()} aria-label="Close facility details">×</button></div>
          <dl className="facilities-detail-grid"><div><dt>ID</dt><dd>{selected.id}</dd></div><div><dt>Room code</dt><dd>{selected.code}</dd></div><div><dt>Room name</dt><dd>{selected.name}</dd></div><div><dt>Building</dt><dd>{selected.building}</dd></div><div><dt>Floor</dt><dd>{selected.floor || "Floor unconfirmed"}</dd></div><div><dt>Type</dt><dd>{selected.type ?? "Type unconfirmed"}</dd></div><div><dt>Capacity</dt><dd>{selected.capacity === null ? "Capacity unconfirmed" : `${selected.capacity} seats`}</dd></div><div><dt>Status</dt><dd><span className={`facilities-badge facilities-badge-${selected.status.toLowerCase().replace(" ", "-")}`}>{selected.status}</span></dd></div><div className="facilities-equipment"><dt>Notes</dt><dd>{selected.notes || "No notes recorded."}</dd></div><div className="facilities-equipment"><dt>Equipment</dt><dd>{selected.equipment.length ? <ul>{selected.equipment.map((equipment) => <li key={equipment}>{equipment}</li>)}</ul> : "Equipment unconfirmed"}</dd></div></dl>
          <div className="facilities-dialog-actions"><button className="facilities-clear" type="button" disabled>Edit</button><button className="facilities-clear" type="button" disabled>Delete</button></div>
        </>}
      </dialog>
      <footer>UniSchedule AI · University of Kelaniya Faculty of Science</footer>
    </main>
  );
}
