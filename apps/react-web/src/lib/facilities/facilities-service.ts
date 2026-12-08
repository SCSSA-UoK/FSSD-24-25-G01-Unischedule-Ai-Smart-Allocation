import { facultyFacilities, type Facility } from "./faculty-data";

// Replace this data-access function when the facilities backend is available.
export function getFacilities(): Facility[] {
  return facultyFacilities.map((facility) => ({ ...facility, equipment: [...facility.equipment] }));
}
