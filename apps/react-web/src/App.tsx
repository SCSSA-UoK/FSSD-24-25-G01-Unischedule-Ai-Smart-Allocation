import SessionManager from "./pages/SessionManager/SessionManager";
import { useEffect } from "react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { AppShell, FeaturePage } from "./components/layout/AppShell";
import Overview from "./pages/Overview/Overview";
import Dashboard from "./pages/Dashboard/Dashboard";
import DegreeTimetables from "./pages/DegreeTimetables/DegreeTimetables";
import Simulations from "./pages/Simulations/Simulations";
import Facilities from "./pages/Facilities/Facilities";
import AllocationExplorer from "./pages/Allocation/allocation-explorer";
import ComparisonClient from "./pages/Allocation/compare/comparison-client";
import AnalyticsClient from "./pages/Allocation/analytics/analytics-client";
import SavedRun from "./pages/Allocation/results/saved-run";
import Operations from "./pages/Operations/Operations";
import IntegrationPage from "./pages/Integration/IntegrationPage";

const titles: Record<string,string> = {
  "/manage-sessions": "Manage sessions",
  "/": "Academic Dashboard", "/timetable": "Timetable Explorer",
  "/degree-timetables": "Programme & Modules", "/simulations": "Simulations",
  "/facilities": "Campus Facilities", "/allocation": "Room Allocation",
  "/allocation/compare": "Compare Allocations", "/allocation/analytics": "Allocation Analytics",
  "/allocation/results": "Saved Allocation Results", "/operations": "Operations",
  "/agent": "Agentic AI",
};
function PageTitles() {
  const { pathname } = useLocation();
  useEffect(() => {
    const pageTitle = titles[pathname] || (pathname.startsWith("/allocation/results/") ? "Saved Allocation Result" : "UniSchedule AI");
    document.title = `${pageTitle} | UniSchedule AI`;
    window.scrollTo(0,0);
  },[pathname]);
  return null;
}

export default function App() {
  return <>
    <PageTitles />
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Overview />} />
        <Route path="manage-sessions" element={<SessionManager />} />
        <Route path="timetable" element={<FeaturePage feature="timetable" title="Timetable Explorer" description="Search lecturer timetables and view room schedules by day and year."><Dashboard /></FeaturePage>} />
        <Route path="degree-timetables" element={<FeaturePage feature="modules" title="Programme & Modules" description="Explore module timetables by programme or code, study year, semester and weekday."><DegreeTimetables /></FeaturePage>} />
        <Route path="simulations" element={<FeaturePage feature="simulations" title="Simulations" description="Create scheduling scenarios, preview proposed changes and inspect conflicts."><Simulations /></FeaturePage>} />
        <Route path="facilities" element={<FeaturePage feature="facilities" title="Campus Facilities" description="Search rooms and laboratories and review their recorded attributes."><Facilities /></FeaturePage>} />
        <Route path="allocation" element={<FeaturePage feature="allocation" title="Room Allocation" description="Search for suitable rooms and compare scheduling alternatives." hideOriginalHeading={false}><AllocationExplorer /></FeaturePage>} />
        <Route path="allocation/compare" element={<FeaturePage feature="allocation-compare" title="Compare Allocations" description="Compare before-and-after proposals." hideOriginalHeading={false}><ComparisonClient /></FeaturePage>} />
        <Route path="allocation/analytics" element={<FeaturePage feature="allocation-analytics" title="Allocation Analytics" description="Review recorded allocation activity." hideOriginalHeading={false}><AnalyticsClient /></FeaturePage>} />
        <Route path="allocation/results" element={<FeaturePage feature="allocation-results" title="Saved Allocation Results" description="View recorded allocation runs." hideOriginalHeading={false}><SavedRun /></FeaturePage>} />
        <Route path="allocation/results/:runId" element={<FeaturePage feature="allocation-results" title="Saved Allocation Result" description="View a specific recorded allocation run." hideOriginalHeading={false}><SavedRun /></FeaturePage>} />
        <Route path="operations" element={<FeaturePage feature="operations" eyebrow="RECOVERY MANAGEMENT" title="Operations" description="Manage academic disruptions, recovery cases, approvals and notifications."><Operations /></FeaturePage>} />
        <Route path="agent" element={<IntegrationPage kind="agent" />} />
        <Route path="*" element={<div className="us-page-heading"><div><p className="us-eyebrow">UNISCHEDULE AI</p><h1>Page not found</h1><p>The requested page could not be found. <Link to="/">Return to dashboard</Link>.</p></div></div>} />
      </Route>
    </Routes>
  </>;
}
