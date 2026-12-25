import type { Facility } from "./faculty-data";

export async function getFacilities(signal?: AbortSignal): Promise<Facility[]> {
  const response = await fetch("/api/facilities", { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Facilities request failed.");
  const rooms: unknown = await response.json();
  if (!Array.isArray(rooms)) throw new Error("Invalid facilities response.");
  return rooms;
}
