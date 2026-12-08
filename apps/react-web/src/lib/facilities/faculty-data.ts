import rooms from "../../../../../data/facilities/faculty-science-rooms.json";

export type Facility = {
  id: string;
  code: string;
  name: string;
  building: string;
  floor: string;
  type: "Lecture Room" | "Computer Lab" | "Laboratory" | "Hall" | "Lecture Theatre" | "Meeting Room" | null;
  capacity: number | null;
  status: "Available" | "In Use" | "Maintenance" | "Unknown";
  equipment: string[];
  notes?: string;
};

// User-supplied Faculty of Science directory. No capacities or live status verified.
export const facultyFacilities: Facility[] = rooms.map((room) => ({
  ...room,
  id: room.code,
  type: room.type as Facility["type"],
  capacity: null,
  status: "Unknown",
  equipment: [],
}));

export const normalizeRoomCode = (value: string) => value.toLowerCase().replace(/[\s-]+/g, "");

export function matchesFacilitySearch(room: Facility, search: string): boolean {
  const term = search.trim().toLowerCase();
  return [room.code, room.name, room.building].some((value) => value.toLowerCase().includes(term))
    || normalizeRoomCode(room.code).includes(normalizeRoomCode(term));
}

export function hasMinimumCapacity(room: Pick<Facility, "capacity">, minimum: number): boolean {
  return room.capacity !== null && Number.isFinite(room.capacity) && room.capacity >= minimum;
}
