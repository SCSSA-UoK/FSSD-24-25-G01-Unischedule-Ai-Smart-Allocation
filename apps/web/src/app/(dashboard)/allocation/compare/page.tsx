import type { Metadata } from "next";
import ComparisonClient from "./comparison-client";

export const metadata: Metadata = {
  title: "Candidate Comparison | UniSchedule AI",
  description: "Compare room proposals, explained costs and copied before/after allocations.",
};

export default function ComparisonPage() { return <ComparisonClient />; }
