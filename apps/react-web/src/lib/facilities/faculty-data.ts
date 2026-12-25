export type Facility = {
  _id: string;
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

import { normalizeRoomCode } from "../../../../../shared/room-code.mjs";
export { normalizeRoomCode };

export function matchesFacilitySearch(room: Facility, search: string): boolean {
  const term = search.trim().toLowerCase();
  return [room.code, room.name, room.building].some((value) => value.toLowerCase().includes(term))
    || normalizeRoomCode(room.code).includes(normalizeRoomCode(term));
}

export function hasMinimumCapacity(room: Pick<Facility, "capacity">, minimum: number): boolean {
  return room.capacity !== null && Number.isFinite(room.capacity) && room.capacity >= minimum;
}
