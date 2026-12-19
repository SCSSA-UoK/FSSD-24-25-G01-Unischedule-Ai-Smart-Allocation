import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  BarChart3, BookOpen, BrainCircuit, Building2, CalendarDays,
  ChevronRight, ClipboardList, GitBranch, LayoutDashboard, Menu,
  PanelLeftClose, X,
} from "lucide-react";
import "./AppShell.css";

type NavigationItem = {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
};

const groups: { label: string; items: NavigationItem[] }[] = [
  { label: "WORKSPACE", items: [
    { label: "Dashboard", to: "/", icon: LayoutDashboard, end: true },
  ] },
  { label: "TIMETABLE MANAGEMENT", items: [
    { label: "Timetable Explorer", to: "/timetable", icon: CalendarDays },
    { label: "Manage sessions", to: "/manage-sessions", icon: ClipboardList },
    { label: "Programme & Modules", to: "/degree-timetables", icon: BookOpen },
    { label: "Simulations", to: "/simulations", icon: GitBranch },
  ] },
  { label: "RECOVERY MANAGEMENT", items: [
    { label: "Room Allocation", to: "/allocation", icon: GitBranch, end: true },
    { label: "Operations", to: "/operations", icon: ClipboardList },
    { label: "Agentic AI", to: "/agent", icon: BrainCircuit },
  ] },
  { label: "RESOURCES & REPORTING", items: [
    { label: "Campus Facilities", to: "/facilities", icon: Building2 },
    { label: "Analytics", to: "/allocation/analytics", icon: BarChart3 },
  ] },
];

const names: Record<string, string> = {
  "/manage-sessions": "Manage sessions",
  "/": "Dashboard",
  "/timetable": "Timetable Explorer",
  "/degree-timetables": "Programme & Modules",
  "/simulations": "Simulations",
  "/allocation": "Room Allocation",
  "/allocation/compare": "Compare Allocations",
  "/allocation/results": "Saved Allocation Results",
  "/allocation/analytics": "Analytics",
  "/facilities": "Campus Facilities",
  "/operations": "Operations",
  "/agent": "Agentic AI",
};

export function AppShell() {
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const title = names[pathname] ??
    (pathname.startsWith("/allocation/results/") ? "Saved Allocation Result" : "Workspace");

  return (
    <div className={`us-app ${collapsed ? "us-app--collapsed" : ""}`}>
      {mobileOpen && <button className="us-mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
      <aside className={`us-sidebar ${mobileOpen ? "us-sidebar--open" : ""}`} aria-label="Main navigation">
        <div className="us-brand">
          <Link to="/" className="us-brand-link" onClick={() => setMobileOpen(false)}>
            <span className="us-logo" aria-hidden="true">U</span>
            <span className="us-brand-text"><strong>UniSchedule <em>AI</em></strong><small>Academic scheduling platform</small></span>
          </Link>
          <button className="us-close-sidebar" title="Close navigation" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><X size={18}/></button>
        </div>
        <nav className="us-nav">
          {groups.map(group => (
            <div className="us-nav-group" key={group.label}>
              <p className="us-nav-caption">{group.label}</p>
              {group.items.map(item => {
                const Icon = item.icon;
                return <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setMobileOpen(false)}
                  className={({ isActive }) => `us-nav-link ${isActive ? "us-nav-link--active" : ""}`}
                  title={collapsed ? item.label : undefined}>
                  <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
                  <span>{item.label}</span>
                  <ChevronRight className="us-nav-chevron" size={13} aria-hidden="true" />
                </NavLink>;
              })}
            </div>
          ))}
        </nav>
        <div className="us-sidebar-footer"><strong>University of Kelaniya</strong><span>Faculty of Science</span></div>
      </aside>
      <div className="us-workspace">
        <header className="us-topbar">
          <div className="us-topbar-left">
            <button className="us-icon-button us-mobile-menu" title="Open navigation" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={19}/></button>
            <button className="us-icon-button us-desktop-collapse" title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCollapsed(x => !x)}><PanelLeftClose size={18}/></button>
            <div className="us-breadcrumb"><span>Workspace</span><ChevronRight size={14}/><strong>{title}</strong></div>
          </div>
          <div className="us-topbar-right"><span className="us-topbar-campus">Faculty of Science</span><span className="us-topbar-avatar" aria-label="Academic workspace">U</span></div>
        </header>
        <div className="us-content" id="main-content"><Outlet /></div>
      </div>
    </div>
  );
}

export function FeaturePage({
  title, eyebrow = "ACADEMIC WORKSPACE", description, children, feature, hideOriginalHeading = true,
}: {
  title: string;
  eyebrow?: string;
  description: string;
  children: ReactNode;
  feature: string;
  hideOriginalHeading?: boolean;
}) {
  return <div className={`us-feature us-feature-${feature} ${hideOriginalHeading ? "us-feature--normalized" : ""}`}>
    {hideOriginalHeading && <div className="us-page-heading"><div><p className="us-eyebrow">{eyebrow}</p><h1>{title}</h1><p>{description}</p></div></div>}
    {children}
  </div>;
}
