import type { Metadata } from "next";
import AllocationExplorer from "./allocation-explorer";

export const metadata: Metadata = {
  title: "Allocation Explorer | UniSchedule AI",
  description: "Explore room proposals and rejection reasons using versioned allocation scenarios.",
};

export default function AllocationPage() { return <AllocationExplorer />; }
