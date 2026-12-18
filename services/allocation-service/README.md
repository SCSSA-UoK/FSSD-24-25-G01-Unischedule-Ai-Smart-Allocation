# Room Allocation & Optimization Service — Member 2

**Owner:** Member 2 · **Stack:** Node.js / Express / MongoDB · **Default port:** 4001

## 1. Overview and current status

This service recommends rooms and recovery arrangements. It searches empty rooms, explores moving existing lectures, and compares solutions. It must never update official or simulated timetable bookings. Spring Boot alone validates scheduling and applies administrator-approved simulation changes.

**Available now:** default fixture inputs and explicit authenticated live HTTP adapters; direct, single-displacement and bounded two-displacement search; complete-plan local checks; fixed scoring; copied before/after comparison; optional MongoDB history; historical run analytics; and reproducible measured benchmarks. Web pages are `/allocation`, `/allocation/compare` and `/allocation/analytics`. [Seven fictional fixtures](fixtures/README.md) exercise the default mode. Generation and scoring always remain pending. See the tested [handover and demo](HANDOVER.md).

The [live connection layer](LIVE-INTEGRATION.md) implements strict versioned input reads and whole-plan assessment against a documented upstream contract. Actual live team integration remains **unverified**: the current Platform and Facilities branches do not implement that contract or its agreed service authentication. With default fixture inputs, validation remains an explicit 503. Only bound, fresh Platform evidence obtained using actual live clients can produce validated recommendations; fixture-reported validity stays pending. Allocation route authentication and Operations application remain separate team dependencies.

The Allocation page also reads the existing Platform reference records through `GET /allocation/reference-sessions`. This separate, read-only connection displays imported weekly sessions, reported counts, source provenance and missing allocation requirements. It does not turn historical reference data into a dated allocation scenario. See [imported reference records](LIVE-INTEGRATION.md#imported-reference-records) for configuration and limitations.

`GET /health` returns `200` with `{"status":"ok","service":"allocation-service"}`. This is a liveness check: it does not connect to or report readiness for MongoDB, Platform or Facilities. Each response has a generated `X-Request-Id`; errors include the same value as `traceId`. Unknown routes return a JSON `404`, malformed JSON returns `400`, JSON bodies over 100kb return `413`, and unsupported body encodings return `415`. Unexpected failures return a generic `500` without internal error details.

Read [team ownership](../../docs/01-team-ownership.md), [service interfaces](../../docs/04-service-interfaces.md), and [OpenAPI guidance](../../contracts/openapi/README.md). These preserve the original service handover references.

Spring Boot now has basic timetable endpoints and `/api/simulations` preview/move APIs. Its preview explicitly warns that changes are not scheduling-validated. It still lacks the proposed versioned `/api/scenarios` snapshot/validate/apply contract needed by Allocation: current previews have recurring times and omit required enrollment/equipment facts. Facilities currently has a local demo UI, without a backend API. The fixture clients below do not call these services or infer missing facts. Java uses port **8081**; the root template proposes **8080**. Confirm the live contract with the owners before integration.

## 2. Responsibilities and data ownership

| Owner | Owns | Allocation may do |
|---|---|---|
| Allocation | Optimization runs, candidates, scoring settings | Store recommendations and measurements |
| Facilities | Physical rooms, seats, equipment and restrictions | Read suitability through APIs |
| Spring Boot | Sessions, bookings, availability constraints, scenarios and revisions | Read snapshots and request authoritative validation |
| Agent | Investigations, recovery plans and explanations | Call deterministic allocation tools |
| Operations | Disruptions, decisions and notifications | Reference recommendations for human review |

Never connect directly to another service's MongoDB database. A cached schedule is a versioned input snapshot, never a second timetable authority. Allocation should have no apply credentials.

## 3. Development modules and feature explanations

| Module | What to build | Input → output |
|---|---|---|
| Smart search | Filter rooms by capacity, equipment, requested time and restrictions, then remove overlapping bookings | Session requirements + snapshot → eligible rooms and rejection reasons |
| Direct allocation | Recommend an eligible empty room without moving another session | Eligible rooms → direct candidates |
| Suitability scoring | Prefer rooms with a sensible seat fit and convenient location | Eligible room + requirements → score and explanation |
| Room swaps | Move an occupant to another room to free a hall; also consider exchanging two occupied rooms | Assignments → complete move sets |
| Multi-step reallocation | Search chains of movements with strict limits | Snapshot + limits → bounded candidate list |
| Alternative slots | Try permitted dates/times while respecting lecturer and group availability | Search window + constraints → time-change proposals |
| Optimization | Prefer fewer displaced lectures and fewer time changes | Candidates → ranked options with costs |
| Simulation preview | Apply moves to an in-memory copy and show differences | Snapshot + moves → before/after view, never a booking write |
| Analytics | Compare recovery approaches and measure performance | Run records → success, movement and latency charts |

### Algorithm workflow

1. Read a scenario snapshot and revision from Spring Boot; read physical facts and restrictions from Facilities.
2. Reject missing requirements instead of guessing enrollment or facilities.
3. Try direct room search first. Intervals overlap when `a.start < b.end && b.start < a.end`; touching intervals do not overlap. Agree on any travel/setup buffers separately.
4. If direct search fails, inspect occupied halls large enough for the target. Find an empty suitable destination for each occupant. Return the occupant and target moves together.
5. For longer chains, use breadth-first search: examine one-displacement solutions before two-displacement solutions. Track the complete assignment as the state, remember visited states, and reject cycles. Cap depth, candidates and elapsed time.
6. If needed, search alternative slots inside agreed teaching hours and the lecturer/group availability window. Preserve duration unless explicitly authorized.
7. Send every complete candidate to Spring Boot for validation. Local filtering cannot prove scheduling validity.
8. Rank valid candidates and store their revision, validation evidence and reasons. If time expires, return `truncated: true`; an incomplete search cannot prove that no solution exists.

### Scoring and comparing solutions

First reject hard failures: insufficient seats/equipment, closures and scheduling conflicts. A high score cannot cancel a hard failure.

An illustrative seat-fit score is `100 * registeredStudents / seats`, calculated only for eligible rooms. That separate percentage is not emitted yet. The implemented fixed policy, `allocation-cost-v1`, uses:

```text
cost = 100 * displacedExistingSessions
     + 200 * timeChangedSessions
     + 10  * buildingChangedSessions
     + totalUnusedSeats / 10
```

Count each moved session once per applicable component. Exclude the target only from `displacedExistingSessions`; its building change counts when it has a known original room. An unassigned target has no known origin building and adds zero building changes. Unused seats are summed across the final destinations of moved sessions only. Current proposals preserve their original times, so `timeChangedSessions` is zero; the 200 weight is reserved for future time-search support and does not enable time changes.

These fixed weights are an example policy, not university policy or configurable settings. Integer tenths are summed before converting to a decimal cost. Lower costs come first, with candidate ID order breaking ties. Each result includes counts, weighted contributions and the policy version. Fixture scoring compares only the submitted same-revision, same-facilities plans after local room checks. It keeps them pending; a validated recommendation list will require authoritative evidence from Platform.

## 4. Illustrative example: a lecture needs 100 seats

Create an additional fictional fixture for **2026-11-02 09:00–11:00 Asia/Colombo**. These rooms are additions, not the existing sample rooms.

| Session/resource | Before | Requirements |
|---|---|---|
| S010 | 40 students in HALL_LARGE, capacity 150 | Projector |
| S100 | 100 students, no assigned room in simulation | Projector |
| ROOM_SMALL | Empty, 50 seats, working projector | Open for the full interval |

All other rooms are occupied or too small. Direct search correctly finds no empty room for S100.

1. S010 fits ROOM_SMALL because 40 ≤ 50 and the projector works.
2. Propose S010 → ROOM_SMALL at the same time.
3. Propose S100 → HALL_LARGE at the same time.
4. Spring Boot validates the whole final assignment, including both lecturers, student groups, room occupancy and equipment.
5. Compare this option, with one displaced existing session, against alternatives such as moving S100 to another time.
6. Show both moves together. Operations obtains approval; Spring Boot rechecks fresh constraints and applies the entire plan only to the simulation.

Assuming both rooms are in the same building, spare seats total `(50-40)+(150-100)=60`; the illustrative cost is `100+60/10=106`. This is a relocation that frees a hall. A two-way swap exchanges rooms of two already assigned sessions; it also needs whole-plan validation.

## 5. Shared input and output formats

Use the following **proposed** normalized contract consistently across all three services:

- Stable string IDs: `scenarioId`, `sessionId`, `roomId`, `disruptionId`, `caseId`, `runId`, `candidateId`, `recoveryPlanId`.
- Requirements: `registeredStudents`, `requiredFacilities`, `requiredWorkingComputers`. Physical capacity: `seats`.
- Dated ISO 8601 `startAt`/`endAt` with offsets and `timezone: "Asia/Colombo"`. Intervals are half-open `[startAt, endAt)`.
- Integer `scenarioRevision` comes from Spring Boot and accompanies every proposal and decision.
- `allowedMoveCount` is the maximum number of **other existing sessions** displaced, excluding the target; the returned move list still includes the target.
- Candidate validation states: `pending`, `valid`, `invalid`, `stale`. Only an actual Spring Boot result may set `valid`; store its reference/time.

The current Java models use recurring weekday/time fields and lack the normalized revision/dates/requirements contract. Agree identity mapping with Member 1; do not guess a lecturer or join unrelated records to invent enrollment. For fictional CSV-style rows, `normalizeTimetableRow()` maps `session_id`, `registered_count` and `room_code`, requiring an explicit matching date and facilities/computer requirements. It preserves IDs and uses the project's `+05:30` offset. `normalizeFacilitiesRoom()` maps canonical sample rooms; computer-equipped rooms require an explicit working count. These functions accept parsed objects, not raw CSV files or the Facilities UI's display labels. Shared samples are unchanged.

Request validation accepts bounded IDs, nonnegative safe scenario revisions, `allowedMoveCount` from 0 to 3, and optional preferences/search limits. Defaults are `minimizeChanges: true`, `maxCandidates: 10` and `timeoutMs: 2000`; maximum limits are 50 candidates and 10000ms. An optional dated search window must run forwards, span at most seven days and contain the entire affected session. Validation rejects unknown fields, missing requirements, invalid calendar dates, reversed intervals, duplicate IDs and unknown room/session references. These are input checks, not authoritative scheduling validation.

### Local room checks

`inspectRoomOptions(request, clients)` uses the validated input-preparation boundary, then checks every room at the affected session's existing time. It returns stable, ID-sorted `roomChecks` and `eligibleRoomIds`, along with the scenario revision and facilities version. Output retains `mode: "fixture"`, `scope: "room-checks-only"` and `validationStatus: "pending"`; it contains no moves or candidates.

- `suitable` means the room meets these physical capacity, equipment and restriction checks.
- `available` means no other session occupies that room during the affected interval. The target's own booking is excluded by session ID; every other overlapping booking remains a blocker.
- `eligible` requires both. This is local room eligibility, not proof of lecturer/group availability or whole-plan validity.
- Intervals are half-open and compared as parsed instants, so adjacent sessions do not overlap and equivalent timestamps with different offsets compare correctly. No travel/setup buffer is applied.
- Any overlapping closure rejects a room. Outages remove affected facilities; working-computer caps use the minimum of the baseline and all overlapping caps. Zero is a real cap, null is no cap, and a cap never increases the baseline. Counts already reduced in a snapshot are not reduced twice.

Checks accumulate reasons with `code` and `message`: `CAPACITY_EXCEEDED`, `MISSING_FACILITY`, `INSUFFICIENT_COMPUTERS`, `ROOM_CLOSED` and `ROOM_OCCUPIED`. Each result also reports effective computers, missing facilities, active restriction IDs and blocking session IDs. An empty eligible list means no room passes these direct checks; it does not prove that relocation or another recovery plan is impossible.

`checkRoomSuitability()` and `findRoomConflicts()` are reusable helpers for individual room facts and bookings. For a complete request, use `inspectRoomOptions()` so scenario/revision checks and cross-room reference validation run first. Room inspection does not write bookings or call external services.

## 6. Stack and folder structure

The service uses CommonJS, Express, dotenv and Zod. Tests use Node's built-in test runner, Supertest and YAML parsing for contract checks. Node.js 22 or later is required. Optional MongoDB persistence stores allocation history. A Platform validation HTTP adapter is implemented, while live input and validation integration remains outstanding.

```text
services/allocation-service/
  README.md
  package.json
  package-lock.json
  src/
    server.js
    app.js
    config/env.js
    preview-input.js            # local fixture-input command
    preview-rooms.js            # local room-check command
    routes/health.js
    routes/candidates.js
    middleware/                # request IDs and error responses
    tests/                     # HTTP, environment and fixture checks
    controllers/               # placeholder
    services/                  # shared inputs, room inspection, candidate generation and scoring
    algorithms/                # intervals, room checks, candidate identity, final assignments and costs
    clients/                   # read-only fixture clients and sample normalizers
    models/                    # allocation-owned MongoDB run repository
    validation/                # request, session, room and snapshot schemas
  fixtures/
```

Algorithms should accept plain data so they can be tested without a live LLM or database.

## 7. MongoDB design

Use the owned logical database `allocation_db` under the shared MongoDB URI. Persistence is disabled by default and requires explicit `ALLOCATION_PERSISTENCE=mongodb`; having a shared URI alone does not connect or write. `ALLOCATION_DB` selects an explicit allocation-owned database, independently of any database path in the URI. Names must start with `allocation_`; another member's database cannot be selected.

The implemented collection is **`optimization_runs`**. One immutable document contains the parsed request, operation, timestamps, measured elapsed time, outcome, scenario/revision, facilities version, limits, scoring version, candidate/validated counts and complete response or sanitized error. All candidate moves, costs and evidence are embedded in that response. `_id` is the run ID and provides uniqueness; a `scenarioId + createdAt` index supports future history queries. Candidate IDs may repeat across runs and are not globally unique records.

A single acknowledged insert stores each final run and all its candidates together. This works with standalone MongoDB without transactions across collections; see [MongoDB single-document atomicity](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/). A result over 12 MiB is rejected with `503 RUN_STORAGE_LIMIT` before insertion. No timetable, bookings, separate candidate or scoring-settings collection is created. Scoring remains fixed policy version `allocation-cost-v1`.

Runs have `completed`, `truncated` or `error` status. A complete empty search is completed; a limit-stopped search is truncated. Elapsed milliseconds include input preparation and computation, excluding JSON parsing and the final database insert. Error records contain the requested context and safe status/code/message/trace ID, with no partial result. Unknown source facts may be null. No headers, service credentials, MongoDB URI, stack traces or fixture expectations are stored.

Final records are written before a successful response. A storage failure returns an explicit 503 without a memory fallback; an ambiguous failed write may still be inspectable later by run ID. There is no running-state recovery: a process terminated before the final insert may leave no record. Database retention and pruning remain future work. Only the allocation database and collection are accessed by this repository.

## 8. REST API and JSON examples

The [OpenAPI contract](../../contracts/openapi/allocation.openapi.yaml) documents generation/scoring, source-aware guarded validation, scenario reads, stored-run lookup, historical analytics and health. The contract awaits team review and does not establish deployed upstream compatibility or authentication of callers to Allocation.

| Method and path | Behavior | Status |
|---|---|---|
| GET `/health` | HTTP process liveness | Implemented |
| GET `/allocation/scenarios` | Fixture scenario names, IDs and suggested affected sessions | Implemented, read-only |
| GET `/allocation/reference-sessions` | Imported Platform sessions, provenance and explicit missing requirements | Implemented, read-only; room search unavailable for these rows |
| GET `/allocation/scenarios/{scenarioId}` | Versioned scenario/session requirements from parsed source snapshots | Implemented, read-only |
| POST `/allocation/candidates` | Direct room changes from the fixture catalog | Implemented, 200 |
| POST `/allocation/room-swaps` | One displaced lecture, including a two-way room exchange | Implemented, 200 |
| POST `/allocation/multi-step` | Bounded original-time search with at most two displaced lectures | Implemented, 200 |
| POST `/allocation/score` | Recheck submitted plans and rank by explained fixed costs | Implemented, 200 |
| POST `/allocation/validate` | Whole-plan validation boundary with evidence/freshness checks | Implemented guard; default 503, live integration pending |
| GET `/allocation/results/{runId}` | Retrieve the historical run and its complete response | Implemented; MongoDB storage must be enabled |
| GET `/allocation/analytics?from=...&to=...` | Bounded historical run outcomes and recorded latency | Implemented; storage required |

Send `Content-Type: application/json`. The default resolver accepts only the seven fixture scenario IDs in the [fixture guide](fixtures/README.md); an unknown scenario returns 404 instead of falling back to another dataset. Clients can be injected through `createApp({ clients })` for independent tests. Neither endpoint calls timetable mutation or apply APIs.

The scenario catalog returns `mode: "fixture"` and `scenarios` with `scenarioId`, `name` and `affectedSessionId`. Scenario details return the actual scenario revision, facilities version, timezone and canonical sessions, including enrollment, required equipment, working-computer requirements, current room and dated intervals. Both read endpoints validate and project source data, use `Cache-Control: no-store`, omit hand-written expectations and do not create run records. The frontend cannot override those requirements by adding fields to a search request.

Example candidate request:

```json
{
  "scenarioId": "scenario-direct-001",
  "scenarioRevision": 3,
  "affectedSessionId": "S007",
  "allowedMoveCount": 0,
  "preferences": {"minimizeChanges": true},
  "limits": {"maxCandidates": 10, "timeoutMs": 2000}
}
```

A response includes a unique `runId`, scenario/revision, `facilitiesVersion`, `mode: "fixture"`, `scope: "direct-only"`, `validationStatus: "pending"`, candidates, processed room checks, reasons and `truncated`. The direct-room fixture produces one candidate containing this move:

```json
{
  "sessionId": "S007",
  "fromRoomId": null,
  "toRoomId": "HALL_A",
  "startAt": "2026-11-16T09:00:00+05:30",
  "endAt": "2026-11-16T11:00:00+05:30"
}
```

Each candidate also has a stable bounded `candidateId`, `validationStatus: "pending"`, `displacedExistingSessions: 0` and reasons. Its ID hashes the scenario/revision, facilities version and exact move; it is not approval evidence. Room-ID order is deterministic, while `runId` changes per request. The current room is excluded to avoid no-op moves. `roomChecks` contains only processed non-current destinations and their rejection reasons.

`POST /allocation/candidates` stays direct-only even when `allowedMoveCount` is positive, and a wider `searchWindow` does not change session times. No costs or rankings are returned. The relocation fixture returns a complete empty direct result; call `/allocation/room-swaps` explicitly to investigate moving another lecture.

`maxCandidates` bounds returned candidates. Finding exactly that many does not imply truncation: remaining rooms are checked until another eligible destination proves omission or the search finishes. `timeoutMs` is a soft monotonic-clock budget for the search loop after inputs are prepared. It is checked between rooms and cannot interrupt a synchronous room check. Limit exhaustion returns 200 with `truncated: true` and a reason; an incomplete empty search does not establish no solution.

Input preparation waits at most 5000ms by default, separately from the search budget. Failed reads produce a sanitized 503; a read deadline produces 504. Strict request/snapshot errors retain 422, missing scenarios/sessions 404, and stale revisions 409, all with the response trace ID. Only trusted `AllocationInputError` instances supply domain status/details; unexpected errors remain generic 500 responses. Results are not stored yet, and allocation never applies a candidate.

### Single-displacement and room-swap search

`POST /allocation/room-swaps` accepts the same request shape. It looks for a physically suitable target room with exactly one other session overlapping the target interval, then tries destinations for that occupant. Two occupants covering different parts of the target interval still require two displacements and are outside this search. A zero move allowance returns a complete empty result with an explanation; even a larger allowance currently searches at most one displaced existing lecture.

For `scenario-relocation-001`, affected session `S007` and move allowance 1, the returned relocation contains both moves together:

```json
[
  {"sessionId":"S001","fromRoomId":"HALL_A","toRoomId":"ROOM_C","startAt":"2026-11-16T09:00:00+05:30","endAt":"2026-11-16T11:00:00+05:30"},
  {"sessionId":"S007","fromRoomId":null,"toRoomId":"HALL_A","startAt":"2026-11-16T09:00:00+05:30","endAt":"2026-11-16T11:00:00+05:30"}
]
```

The candidate has `kind: "relocation"`, `displacedExistingSessions: 1` and pending validation. In `scenario-swap-001`, S007 already occupies ROOM_C: the same destination pattern exchanges the two assigned rooms and is labelled `kind: "swap"`. Moves are presented occupant first, target second; hashes use a copied canonical move order and include both moves and snapshot versions.

Both original assignments are removed from a copied schedule before either final assignment is checked. The displaced lecture's own enrollment, equipment and full original interval are used, including portions before or after the target's interval. Each moved session must pass room checks against every remaining booking and the other proposed assignment. This allows a room freed by the target to be used safely while rejecting hidden occupants, partial closures and equipment outages. The original snapshot is unchanged, and a partial one-move plan is never returned.

The response retains the common metadata but has `scope: "single-displacement"`. Its `roomChecks` describes original occupancy of processed prospective target rooms, not an approval of the complete plan. Candidate/time limits also apply inside the destination loop; truncation and dependency errors have the same meaning as direct search. This generation endpoint returns no ranking; submit selected plans to `/allocation/score` to compare them. No lecturer/group validation, time changes or longer chains are claimed. These are local room-check proposals pending authoritative Platform validation.

### Bounded two-displacement search

`POST /allocation/multi-step` uses the candidate request shape and searches at most `min(allowedMoveCount, 2)` other lectures. Breadth-first states contain complete room destinations for distinct moved sessions; canonical assignments are deduplicated and a session is never moved twice in a state. Valid room rotations and sharing a room at non-overlapping times are allowed. Both physical requirements and final occupancy are checked for each lecture's full original interval. The default cap is 500 generated states, alongside the existing candidate and soft time limits. State, time or candidate exhaustion reports truncation. A completed empty result is complete only within its fixed displacement bound.

The `scenario-chain-001` fixture needs all three moves: S001 to ROOM_C, S003 to ROOM_D, and S007 to HALL_A. The response has `scope: "bounded-multi-step"`, pending candidates of kind `direct`, `relocation`, `swap` or `chain`, and `searchStats` with explored/generated counts and bounds. Scoring accepts all three moves and requires every extra move to free a destination needed by the target or another required blocker. An unrelated room improvement is rejected. Existing direct and single-displacement endpoint scopes remain unchanged.

### Scoring submitted plans

`POST /allocation/score` accepts a strict versioned context and up to 50 submitted plans, each containing only `candidateId` and one to three complete `moves`. Stored runs can be retrieved as a whole; this scoring endpoint still accepts complete plans, rather than looking up IDs alone. Project these fields from a generation or stored response; omit generated reasons, status, kind and displacement summaries. Caller-supplied costs, policy weights and validation claims are rejected as unknown fields.

```json
{
  "scenarioId": "scenario-relocation-001",
  "scenarioRevision": 3,
  "facilitiesVersion": "fixture-v1",
  "affectedSessionId": "S007",
  "allowedMoveCount": 1,
  "candidates": [{
    "candidateId": "candidate-f03c73559bc5028d739f70f5",
    "moves": [
      {"sessionId":"S001","fromRoomId":"HALL_A","toRoomId":"ROOM_C","startAt":"2026-11-16T09:00:00+05:30","endAt":"2026-11-16T11:00:00+05:30"},
      {"sessionId":"S007","fromRoomId":null,"toRoomId":"HALL_A","startAt":"2026-11-16T09:00:00+05:30","endAt":"2026-11-16T11:00:00+05:30"}
    ]
  }]
}
```

The service reads both source snapshots once, checks scenario and facilities versions, and recomputes candidate identity. IDs identify content; they are not signatures or proof of validity. Each plan must move the target exactly once, match all original source rooms and timestamp strings, change rooms, and respect the displacement allowance. Every displaced lecture must be reachable through original occupancy blockers from the target's proposed destination; all moved sessions must pass complete final-assignment checks. Local checks replay the complete final assignment, including each displaced lecture's own requirements and full interval. The request fails with 422 if any plan is invalid; no partial ranking is returned. Duplicate candidate/session IDs, malformed data and unknown fields also fail validation. A changed scenario or facilities version returns 409; read failures/timeouts retain 503/504.

The response identifies the snapshot and policy, has `scope: "submitted-candidates"`, and returns `rankedCandidates` with one-based ranks, costs, component counts, weighted contributions, moves and explanations. The example costs **103**: one displaced lecture contributes 100 and `(50 - 40) + (80 - 60) = 30` unused seats contribute 3. Its time and building components are zero. A direct 60-student target moving to an 80-seat hall costs **2**. A literal cross-building exchange counts both moved lectures' building changes.

Scoring preserves `mode: "fixture"` or `mode: "live"` from both input sources and always returns `validationStatus: "pending"`. Ranking covers only the submitted alternatives, so it cannot establish a global optimum or recover candidates omitted by a truncated search. Empty lists return an empty ranking after input and version checks. Scoring does not search, validate lecturer/group conflicts or apply timetable changes. Its HTTP run is stored when persistence is enabled. Generation endpoint shapes and their room-ID ordering are unchanged.

### Storing and looking up a run

With storage enabled, the five allocation POST operations save their final result or operational error. `X-Allocation-Persistence: enabled` reports the configured mode; `X-Allocation-Run-Id` identifies an accepted parsed operation, including one that fails. A successful saved response also returns `Location: /allocation/results/{runId}`, and its JSON `runId` matches that resource. Invalid JSON, content types or request schemas do not create runs. `X-Allocation-Persistence: disabled` means run IDs are temporary and no database is contacted; response body shapes otherwise remain the same.

`GET /allocation/results/{runId}` requires a generated lowercase run UUID. It returns 422 for a malformed ID, 503 for disabled/unavailable storage and 404 for an unknown run. A successful response contains the run metadata, parsed `request`, complete `response` or `error`, and `historical: true`, with `Cache-Control: no-store`. MongoDB's internal `_id` is omitted.

Retrieval reproduces historical data and does not refresh validation, promote pending evidence or authorize application. To rescore stored candidates, submit the original complete moves and versioned context to `/allocation/score`; its existing current-source checks still reject changed revisions, facilities or identities. Authentication is not implemented for run lookup, and possession of a UUID is not an access-control policy.

### Historical run analytics

`GET /allocation/analytics` requires MongoDB storage. Optional `from` and `to` offset timestamps must be supplied together, increase, and span no more than 31 days; omission uses the last seven days. The creation-time window is half-open `[from, to)`. At most the newest 1000 small run summaries are used, ordered by creation time and run ID; a sentinel marks a capped sample truncated. Invalid records and missing latency samples are counted explicitly. Disabled or unavailable storage returns 503, never invented charts.

The result includes operation/outcome counts, candidate occurrences and assessment states, and nearest-rank p50/p95/maximum recorded latency. Only direct, single-displacement and bounded search operations contribute to search outcomes. Scoring and validation requests cannot inflate search success. Candidate occurrences can repeat across runs, fixture records cannot establish authoritative validity, and recorded latency excludes the final MongoDB insert. These statistics are not campus utilization or applied recovery measurements. The UI handles empty history, errors, sample limits and date windows.

### Platform validation adapter

`POST /allocation/validate` accepts the scoring request shape with at most **10** candidates. It performs the same source, identity and local final-room checks before submitting any plan. Missing validation configuration returns `503 PLATFORM_VALIDATION_UNAVAILABLE`, including for an empty batch. A configured HTTP validator used with fixture inputs returns `503 LIVE_INPUTS_REQUIRED` before any validation network call. In live mode, both actual input client classes and the matching Platform origin are required. Generation and scoring remain usable independently.

The standalone `PlatformValidationClient` implements a **proposed peer contract**, awaiting agreement with Member 1. It submits one complete proposal per request to `POST /api/scenarios/{scenarioId}/validate`; a relocation's two moves are sent together. The JSON body contains `scenarioId`, `scenarioRevision`, `facilitiesVersion`, `candidateId` and the canonical `moves`. Its fixed configured origin and Bearer service token come from server configuration. Callers cannot supply a URL, token or evidence through the allocation request. The client exposes only validation; it does not call simulation moves, apply or timetable-write endpoints.

An HTTP 200 JSON response must echo the exact scenario, candidate and complete moves, plus the revision and facilities version actually checked. It must include a bounded `validationReference`, offset timestamp `validatedAt`, `validationStatus` (`valid`, `invalid` or `stale`) and a `conflicts` array. Each conflict contains `code`, `message` and `sessionIds`; room, lecturer and student-group conflicts must come from Platform. A valid response must have no conflicts; an invalid response must identify at least one. Missing fields, crossed identities, altered moves or contradictory status/conflicts produce `502 PLATFORM_INVALID_RESPONSE`. Hashes identify proposal content and do not replace authoritative checks.

In either assessment mode, version mismatches, evidence older than 60 seconds, or evidence over five seconds in the future mark that candidate stale. The boundary rereads both snapshots and reruns local checks after receiving all evidence. A changed revision or facilities version rejects the batch with 409; newly invalid local facts also reject it. Validation is bounded by a five-second batch deadline by default; failed batches return an error without partial results. The HTTP adapter separately bounds connection and JSON-body reads, rejects redirects and does not retry.

Test-only fixture validators return `validationSource: "fixture"` and per-candidate `validationEvidence` with the source, reported status, reference, timestamp, versions and conflicts. A reported valid mock result maps to `pending`; invalid and stale results remain excluded from recommendations. Fixture assessment responses stay pending overall, and their `validatedCandidates` list is always empty. `rankedCandidates` retains cost order for inspection; its rank does not imply approval. No public request flag enables mock success or promotes mock evidence to authoritative validity.

The HTTP client maps credential rejection (401/403), missing endpoints (404/501), connection failures and other unsuccessful responses to sanitized 503 errors; upstream 409 becomes a stale-scenario 409 and deadline expiry becomes 504. Upstream response bodies, connection details and tokens are not reflected in errors.

Before enabling genuine validation, Member 1 must provide dated, versioned requirements and a whole-plan validation endpoint that checks room, lecturer and group constraints and records consumed facilities freshness. Member 3 must provide the matching room/restriction contract. The input adapters are implemented; agree on real service credentials and reproduce them against the owners' services. The existing weekly simulation APIs cannot substitute for missing normalized requirements or bound whole-plan evidence. See [the exact connection contract](LIVE-INTEGRATION.md).

## 9. Integration and Agentic AI usage

1. Call proposed platform `GET /api/scenarios/{scenarioId}/sessions` for dated sessions, constraints and revision.
2. Call Facilities `GET /facilities/rooms`, `GET /facilities/restrictions` and `POST /facilities/rooms/suitability` for physical facts.
3. Use the contract-tested validation transport to submit the complete `{scenarioId, scenarioRevision, facilitiesVersion, candidateId, moves}` proposal to proposed `POST /api/scenarios/{scenarioId}/validate` once genuine live inputs and the peer API are available. Agree with Member 1 on authentication, consumed versions, validation reference, timestamp and conflicts.
4. Expose bounded deterministic search/score tools to the Agent. The LLM can request and explain options but cannot declare validity or call an apply tool.
5. The Agent owns `recoveryPlanId`, linking it to Allocation's `candidateId`. Operations owns approval. Spring Boot alone owns application.

If revision or restrictions change, mark results stale and regenerate/revalidate. A preview is not an applied simulation. Missing data or a failed dependency is never permission to use a room. Use HTTP timeouts, trace IDs and bounded retries on safe reads.

## 10. Frontend requirements

The explorer is implemented under `apps/react-web/src/pages/Allocation/` at `/allocation`. It uses a feature-owned same-origin proxy, displays read-only backend requirements and handles pending proposals, both relocation moves, original room checks, loading, cancellation, empty/truncated results and explicit errors. It also distinguishes temporary results from saved historical runs. See the [web setup and browser tests](../../apps/react-web/README.md). Shared platform rewrites, navigation and other members' pages are unchanged; an authenticated gateway remains a team integration task.

The comparison page rechecks snapshot versions, obtains canonical costs from the server, and previews all moves on copied sessions. Changing the selected option never writes bookings. The analytics page uses the historical endpoint and explicitly reports unavailable storage, empty periods and capped samples. Further integration work includes:

- **Room search:** live versioned scenario/session sources once upstream contracts are available; current fixture requirements remain read-only.
- **Candidate comparison:** live authoritative validation once the peer contract is implemented; current fixture scoring and previews remain pending.
- **Allocation visualization:** optional calendar presentation; the implemented before/after table already shows every moved and unchanged session.
- **Optimization analytics:** larger reproducible load studies; current stored-run analytics and the [measured fixture benchmark](PERFORMANCE.md) are implemented.

Show revision and validation time, a recommendation-only label, and loading/empty/error/stale states. Link decision actions to Operations. Use agreed platform authentication/gateway routing; never place database credentials in browser code.

## 11. Development setup and root environment

From `services/allocation-service`, install the locked dependencies and start the service:

```powershell
npm.cmd ci
npm.cmd start
```

Use `npm.cmd run dev` for Node's watch mode and `npm.cmd test` for all tests. The `.cmd` form works in PowerShell when execution policy blocks `npm.ps1`; `npm` also works in shells that permit it. Stop the server with Ctrl+C.

Prepare input without starting HTTP, MongoDB or other services:

```powershell
npm.cmd run preview:input -- direct-room
npm.cmd run preview:rooms -- equipment-failure
```

Available fixture names are `single-relocation`, `single-swap`, `direct-room`, `equipment-failure`, `no-solution`, `two-displacement` and `multiple-options`. Output is explicitly `mode: "fixture"` and `validationStatus: "pending"`. The input preview contains the request, affected session and versioned schedule/room context, without generated candidates or fixture `expected` answers. Unknown fixture names fail rather than falling back to another scenario.

The room-check command produces a room-only report rather than the full input snapshot. In the equipment-failure case, LAB_A reports 40 effective working computers and is rejected for S002's 50-computer requirement; LAB_BACKUP passes. The candidate endpoint then proposes the actual target-only move to LAB_BACKUP, excluding the current room from its destination list.

In a second PowerShell terminal:

```powershell
Invoke-RestMethod http://localhost:4001/health

$body = @{
  scenarioId = 'scenario-direct-001'
  scenarioRevision = 3
  affectedSessionId = 'S007'
  allowedMoveCount = 0
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:4001/allocation/candidates -ContentType 'application/json' -Body $body

$swapBody = @{
  scenarioId = 'scenario-relocation-001'
  scenarioRevision = 3
  affectedSessionId = 'S007'
  allowedMoveCount = 1
} | ConvertTo-Json
$swapResult = Invoke-RestMethod -Method Post -Uri http://localhost:4001/allocation/room-swaps -ContentType 'application/json' -Body $swapBody
$scoreBody = @{
  scenarioId = $swapResult.scenarioId
  scenarioRevision = $swapResult.scenarioRevision
  facilitiesVersion = $swapResult.facilitiesVersion
  affectedSessionId = 'S007'
  allowedMoveCount = 1
  candidates = @($swapResult.candidates | ForEach-Object {
    @{ candidateId = $_.candidateId; moves = @($_.moves) }
  })
} | ConvertTo-Json -Depth 8
Invoke-RestMethod -Method Post -Uri http://localhost:4001/allocation/score -ContentType 'application/json' -Body $scoreBody
```

`src/app.js` constructs the Express app without listening, opening a database or loading private configuration. `src/server.js` loads configuration and starts the listener after initializing enabled storage. The default HTTP service and unit tests run without MongoDB, Platform, Facilities or an LLM.

`src/config/env.js` resolves the shared **root** `.env` relative to the file, independently of the terminal's working directory. Existing shell environment values take precedence. A missing `.env` uses defaults; an unreadable file or invalid configuration stops startup. Explicit ports must be integers from 1 to 65535 and the configured timezone must be recognized by Node's timezone data.

MongoDB is required only when persistence is enabled. Use an existing local MongoDB service, or the root Docker Compose MongoDB when Docker is running. To enable local storage in a PowerShell session:

```powershell
$env:ALLOCATION_PERSISTENCE = 'mongodb'
$env:ALLOCATION_MONGODB_URI = 'mongodb://127.0.0.1:27017'
$env:ALLOCATION_DB = 'allocation_db'
npm.cmd start
```

For Atlas, store `ALLOCATION_PERSISTENCE=mongodb`, the private Atlas connection string as `ALLOCATION_MONGODB_URI`, and `ALLOCATION_DB=allocation_db` in the ignored root `.env`, or supply them in the allocation terminal. Leave the shared `MONGODB_URI` unchanged for teammates' services. Allocation chooses `ALLOCATION_MONGODB_URI` first, then the shared `MONGODB_URI`, then the local default. An explicitly configured invalid or empty override fails startup rather than falling back.

Database credentials authenticate the allocation service to MongoDB; they do not authenticate requests to Platform routes. The separate Platform service-token contract remains an integration dependency. This configuration support does not establish that an Atlas connection has succeeded.

Startup rejects unavailable MongoDB with a value-free error. The driver uses bounded server-selection, connection and socket waits, a small shared pool and acknowledged majority writes. It closes after HTTP requests drain on graceful shutdown, and on a listen failure. Never put credentials in source or fixtures.

| Variable | Status / use |
|---|---|
| `ALLOCATION_PORT=4001` | Implemented; defaults to 4001 |
| `PROJECT_TIMEZONE=Asia/Colombo` | Implemented; defaults to Asia/Colombo |
| `PLATFORM_VALIDATION_BASE_URL` | Optional validation HTTP origin; unset by default. HTTPS required except localhost/loopback HTTP. No subpath, userinfo, query or fragment |
| `PLATFORM_VALIDATION_TOKEN` | Server-only Bearer service token required when a validation origin is configured; actual credentials/auth agreement pending |
| `PLATFORM_VALIDATION_TIMEOUT_MS=5000` | Validation HTTP deadline, integer 1-10000; includes response-body reading |
| `ALLOCATION_DATA_SOURCE=fixture` | Explicit `fixture` or `live` input selection; live requires both source origins and credentials |
| `PLATFORM_SERVICE_TOKEN`, `FACILITIES_SERVICE_TOKEN` | Server-only Bearer credentials for the respective live input services |
| `ALLOCATION_DEPENDENCY_TIMEOUT_MS=5000` | Live input deadline, integer 1?10000 milliseconds |
| `ALLOCATION_PERSISTENCE=disabled` | `disabled` or `mongodb`; database access requires explicit opt-in |
| `ALLOCATION_MONGODB_URI` | Optional server-only allocation connection URI, including Atlas; takes precedence over the shared URI in MongoDB mode |
| `MONGODB_URI` | Shared server-only fallback used only when the allocation override is absent; defaults to `mongodb://127.0.0.1:27017` when both are absent |
| `FACILITIES_PORT=4002` | Existing key; reserved for facilities integration |
| `PLATFORM_BASE_URL` | Required live Platform input origin; confirm the running port and contract with Member 1 |
| `FACILITIES_BASE_URL` | Required live Facilities input origin; its canonical endpoints must be available |
| `ALLOCATION_DB=allocation_db` | Explicit allocation-owned database; allowed names begin `allocation_` |
| `USE_MOCK_CLIENTS=true` | Proposed development-only fixture adapter key |

The template's `SPRING_PORT=8081` does not override the current hardcoded Java port. Container URLs will differ from localhost when application containers are introduced. Keep `.env` untracked; never expose secrets via `VITE_*`.

Validation settings are read after the root environment loader, with the same shell precedence. An invalid configured URL, missing token, mismatched live Platform origin or invalid deadline stops startup with a value-free configuration error. Leave the origin unset until the peer service implements the connection contract. Configuring an origin alone cannot validate fixture data. Input-mode settings and request/response contracts are in [the live connection guide](LIVE-INTEGRATION.md).

## 12. Dummy-data workflow and testing

Run `npm.cmd test` from the service directory. Checks cover HTTP/configuration, strict inputs, normalization, fixture isolation, revisions/references, preview commands, OpenAPI, room checks, candidate generation and scoring. Direct tests cover target-only moves and zero displacement. Swap tests cover both moves together, actual room exchanges, multiple blockers, the displaced session's full interval/requirements, hidden occupancy in the target's former room, partial closures/outages and copied final assignments. Both cover stable IDs/order, exact/overflow limits, deterministic time budgets, sanitized dependency failures and unchanged sources. Scoring checks cover component costs, stable ties, version/source consistency, invalid complete plans, strict caller fields and pending-only results. Environment tests use temporary files instead of private root configuration. Live HTTP adapter and assessment checks use owned loopback peers with fictional contract inputs; they do not demonstrate deployed team integration.

Validation tests use explicit fixture injection or local ephemeral HTTP servers. They verify whole-plan transport, Bearer headers, identity-bound evidence, stale revisions/facilities/timestamps, lecturer/group conflict responses, malformed/contradictory evidence, post-validation freshness reads, cancellation, header/body deadlines, redirects and sanitized failures. These are adapter contract tests and do not establish a successful connection to the real Spring Boot validator.

Persistence unit tests use explicit fake stores/collections to check acknowledgment, size limits, safe lookups, immutable history, complete/truncated/error records, all four operation round trips, disabled mode and sanitized failures. They do not claim database durability.

Run `npm.cmd run test:persistence` with local MongoDB available on `127.0.0.1:27017` for the real restart check. It creates one uniquely named `allocation_test_...` database, starts and stops two separate allocation Node processes, retrieves identical stored results after restart, and checks repeated candidate IDs across distinct runs. It explicitly overrides the URI/database, skips private root configuration and cleans up only its isolated database after stopping its own processes. Failure is reported as a test failure, not a skipped or simulated success. It never uses Atlas or restarts the MongoDB service.

`prepareAllocationInput(request, { platformClient, facilitiesClient })` validates the request before reading the two clients, combines their snapshots and rejects mismatched scenarios/revisions, missing sessions and invalid room references. Fixture clients implement `getScenarioSnapshot(scenarioId)` and `getRoomSnapshot()`, return fresh copies and expose no mutation methods. Dependency failures propagate; no successful candidate or validity is invented.

The following workflow and tests cover direct search and the broader intended recovery implementation:

1. Start with [sample timetable](../../examples/sample_timetable.csv) and [sample facilities](../../examples/sample_facilities.json). Build mapping adapters without changing shared samples to satisfy a test.
2. Add S010/S100 from section 4 as another fictional fixture. Reuse the same IDs/intervals across services.
3. Seed only allocation-owned records. Mock external clients with versioned snapshots so other services need not run.
4. Test pure algorithms, then their HTTP routes using Supertest; add those tests to the existing `npm.cmd test` suite.
5. Replace mock adapters with real APIs as contracts become available; visibly distinguish mock and integrated results.

| Test | Expected result |
|---|---|
| Suitable empty room | Direct candidate, no displaced existing lecture |
| 100-seat example | Both moves present, one displaced lecture, no booking write |
| Closed room / broken required projector | Candidate rejected with reason |
| Lecturer/group overlap | Spring Boot invalidates candidate |
| Adjacent intervals | No overlap under agreed half-open convention |
| Cyclic chain / budget exhaustion | Terminates; reports truncation where appropriate |
| Revision changes | Stale, no reuse of old approval evidence |
| Dependency timeout | Explicit error, never invented validity |

The checked-in benchmark records actual small-fixture measurements; run `npm.cmd run benchmark` to regenerate it. See [performance interpretation](PERFORMANCE.md). For additional performance testing, generate reproducible snapshots (for example 50, 200 and 1,000 sessions) with a fixed random seed. Compare direct-only, single relocation and bounded multi-step strategies on identical inputs. Record p50/p95 elapsed time, explored states, validation calls, success rate and displaced lectures. Report hardware and search limits; do not invent measurements or promise latency before benchmarking.

## 13. Validation and errors

Validate IDs, positive integer enrollment/capacity, nonnegative equipment counts, supported facilities, start before end, bounded windows and move limits. Reject duplicate moves, unknown rooms/sessions and unauthorized duration changes. Spring Boot must check the final combined assignment for room, lecturer, group, equipment, maintenance and availability conflicts.

Use 400 malformed input, 401/403 auth failures, 404 missing IDs, 409 stale revision, 422 invalid requirements, and 503/504 dependency unavailable/timeout. A platform-invalid candidate may be returned with conflicts as a normal candidate result.

```json
{"code":"STALE_SCENARIO","message":"Reload revision 4 and regenerate candidates.","traceId":"trace-demo-01","details":{"expectedRevision":3,"currentRevision":4}}
```

Sanitize logs. Authentication does not automatically grant administrator privileges.

## 14. Development phases

1. **Foundation:** agree schemas, initialize Express, root configuration and fixture adapters.
2. **Basic recovery:** direct search, suitability filtering, owned persistence and search page.
3. **Core optimization:** relocation/swaps, scoring, platform validation adapter and comparison page.
4. **Advanced recovery:** bounded multi-step search, alternative slots and before/after calendar.
5. **Integration/evaluation:** real APIs, Agent tools, Operations references, stale-plan tests and benchmark reports.

## 15. Final demonstration and member checklist

Follow the reproducible [handover demonstration](HANDOVER.md): direct search, complete relocation, two real comparison options, three-move chain, error/no-solution cases and stored analytics. Authoritative Platform validation and approved simulation application remain integration dependencies, not completed demo steps.

- [x] Direct search and rejection reasons work with fictional fixture data.
- [x] Single-displacement and two-way room-swap proposals pass local final-assignment checks with fixtures.
- [x] Suitability, swaps and bounded two-displacement algorithms are tested.
- [ ] Alternative slots preserve duration and respect availability.
- [x] Fixed-policy costs and component explanations are reproducible with fixture plans.
- [x] Validation transport and guarded evidence handling are contract-tested without timetable writes.
- [ ] Real Platform validation and live versioned inputs are integrated with agreed service authentication.
- [x] Candidates record IDs and versions; mocked validation evidence is explicitly labelled.
- [x] Search, copied comparison previews and analytics handle errors, empty results and stale versions.
- [x] Owned run storage and root environment loading are verified independently.
- [x] Optional allocation-owned MongoDB runs survive allocation-service restarts and support historical lookup.
- [x] Allocation explorer reads backend requirements and handles actual fixture search results, errors, cancellation and limited searches.
- [x] Allocation exposes no booking-write or apply operation; previews modify copies.
- [x] Contracts, measured benchmarks and reproducible demonstration fixtures are documented.
- [ ] Team agrees ports, recurrence mapping, weights, auth and search limits.
