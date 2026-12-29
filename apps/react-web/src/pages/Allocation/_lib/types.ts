export type DataMode = "fixture" | "live";
export type ScenarioChoice = { scenarioId: string; name: string; affectedSessionId?: string };
export type ScenarioCatalog = { mode: DataMode; scenarios: ScenarioChoice[]; fixtureDemoExplicit: boolean };
export type AllocationSession = {
  sessionId: string;
  lecturerId: string;
  studentGroupId: string;
  roomId: string | null;
  registeredStudents: number;
  requiredFacilities: string[];
  requiredWorkingComputers: number;
  startAt: string;
  endAt: string;
};
export type ScenarioDetails = {
  mode: DataMode;
  scenarioId: string;
  scenarioRevision: number;
  facilitiesVersion: string;
  timezone: "Asia/Colombo";
  sessions: AllocationSession[];
};
export type SearchRequest = {
  scenarioId: string;
  scenarioRevision: number;
  affectedSessionId: string;
  allowedMoveCount: number;
  limits: { maxCandidates: number; timeoutMs: number };
};
export type RoomMove = { sessionId: string; fromRoomId: string | null; toRoomId: string; startAt: string; endAt: string };
export type RoomCandidate = {
  candidateId: string;
  kind?: "direct" | "relocation" | "swap" | "chain";
  validationStatus: "pending";
  displacedExistingSessions: number;
  moves: RoomMove[];
  reasons: string[];
};
export type RoomCheck = {
  roomId: string;
  suitable: boolean;
  available: boolean;
  eligible: boolean;
  reasons: { code: string; message: string }[];
};
export type SearchResponse = {
  runId: string;
  mode: DataMode;
  scope: "direct-only" | "single-displacement" | "bounded-multi-step";
  validationStatus: "pending";
  scenarioId: string;
  scenarioRevision: number;
  facilitiesVersion: string;
  truncated: boolean;
  candidates: RoomCandidate[];
  roomChecks: RoomCheck[];
  reasons: string[];
  searchStats?: { exploredStates: number; generatedStates: number; maxStates: number; maxDisplaced: number };
};
export type SearchResult = {
  data: SearchResponse;
  persistence: "enabled" | "disabled" | "unknown";
  storedUrl: string | null;
};
