import type { Facility } from "./faculty-data";

export type FacilityUpdate = Partial<Omit<Facility, "_id" | "id">>;
export type FacilityCreate = FacilityUpdate & Pick<Facility, "code" | "name" | "building">;

type Capabilities = { editEnabled: boolean; referenceMode: "fixture" | "unavailable" };
function capabilities(response: Response): Capabilities {
  return { editEnabled: response.headers.get("X-Facilities-Edit-Enabled") === "true",
    referenceMode: response.headers.get("X-Facilities-Reference-Mode") === "fixture" ? "fixture" : "unavailable" };
}

async function request(path: string, options: RequestInit = {}) {
  const response = await fetch(`/api/facilities${path}`, { ...options, cache: "no-store" });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.message === "string" ? data.message : "The room operation could not be completed. Please try again.");
  return { data, ...capabilities(response) };
}

export async function getFacilities(signal?: AbortSignal): Promise<{ rooms: Facility[] } & Capabilities> {
  const { data, ...flags } = await request("", { signal });
  if (!Array.isArray(data)) throw new Error("Invalid facilities response.");
  return { rooms: data, ...flags };
}

function requireRoom(data: unknown, id?: string): Facility {
  if (!data || typeof data !== "object" || !("_id" in data) || typeof data._id !== "string" || (id !== undefined && data._id !== id)) {
    throw new Error("The room response was invalid. Please refresh the directory.");
  }
  return data as Facility;
}

export async function getFacility(id: string, signal?: AbortSignal): Promise<{ room: Facility } & Capabilities> {
  const { data, ...flags } = await request(`/${encodeURIComponent(id)}`, { signal });
  return { room: requireRoom(data, id), ...flags };
}

export async function createFacility(update: FacilityCreate): Promise<Facility> {
  const { data } = await request("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(update) });
  return requireRoom(data);
}

export async function updateFacility(id: string, update: FacilityUpdate): Promise<Facility> {
  const { data } = await request(`/${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(update) });
  return requireRoom(data, id);
}

export async function deleteFacility(id: string): Promise<void> {
  const { data } = await request(`/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (data?._id !== id || data?.deleted !== true) throw new Error("Deletion was not confirmed. Please refresh the directory.");
}
