import { useEffect } from "react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import Dashboard from "./pages/Dashboard/Dashboard";
import DegreeTimetables from "./pages/DegreeTimetables/DegreeTimetables";
import Simulations from "./pages/Simulations/Simulations";
import Facilities from "./pages/Facilities/Facilities";
import AllocationExplorer from "./pages/Allocation/allocation-explorer";
import ComparisonClient from "./pages/Allocation/compare/comparison-client";
import AnalyticsClient from "./pages/Allocation/analytics/analytics-client";
import SavedRun from "./pages/Allocation/results/saved-run";

const titles: Record<string, string> = {
  "/": "Timetable Explorer", "/degree-timetables": "Degree Timetables",
  "/simulations": "Simulations", "/facilities": "Facilities",
  "/allocation": "Allocation Explorer", "/allocation/compare": "Candidate Comparison",
  "/allocation/analytics": "Allocation Analytics",
  "/allocation/results": "Saved Allocation Results",
};
export default function App() {
  const { pathname } = useLocation();
  useEffect(() => { document.title = `${titles[pathname] || (pathname.startsWith("/allocation/results/") ? "Saved Allocation Result" : "Page not found")} | UniSchedule AI`; window.scrollTo(0, 0); }, [pathname]);
  return <Routes>
    <Route path="/" element={<Dashboard />} />
    <Route path="/degree-timetables" element={<DegreeTimetables />} />
    <Route path="/simulations" element={<Simulations />} />
    <Route path="/facilities" element={<Facilities />} />
    <Route path="/allocation" element={<AllocationExplorer />} />
    <Route path="/allocation/compare" element={<ComparisonClient />} />
    <Route path="/allocation/analytics" element={<AnalyticsClient />} />
    <Route path="/allocation/results" element={<SavedRun />} />
    <Route path="/allocation/results/:runId" element={<SavedRun />} />
    <Route path="*" element={<main className="site-shell"><h1>Page not found</h1><Link to="/">Back to timetable explorer</Link></main>} />
  </Routes>;
}
