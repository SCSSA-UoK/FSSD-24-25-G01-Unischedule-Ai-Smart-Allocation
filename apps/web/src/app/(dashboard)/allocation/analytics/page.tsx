import type { Metadata } from "next";
import AnalyticsClient from "./analytics-client";

export const metadata: Metadata = { title: "Allocation Analytics | UniSchedule AI" };
export default function AnalyticsPage() { return <AnalyticsClient />; }
