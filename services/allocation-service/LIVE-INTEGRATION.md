# Allocation service connections

Allocation supports two server-selected input modes. `fixture` is the default and uses the seven fictional scenarios. `live` uses authenticated HTTP reads from Platform and Facilities. There is no automatic fallback between modes and no browser setting that selects an upstream origin or service token.

The adapters implement the wire contract below. The current team branches do not yet supply these endpoints and credentials with the required semantics. Tests using owned loopback HTTP servers verify the adapter contract; they do not demonstrate integration with the team's deployed services.

## Imported reference records

The separate `GET /allocation/reference-sessions` route reads the team's existing Platform `GET /api/reference-sessions` and `GET /api/reference-data/status` over HTTP. The frontend reaches it through `/allocation/api/reference-sessions`. It never connects to Platform's database or writes imported records, bookings or optimization runs.

The source origin comes from `ALLOCATION_REFERENCE_PLATFORM_URL`, then `PLATFORM_BASE_URL`, then `http://127.0.0.1:8081`. Use an HTTPS origin outside loopback development. `ALLOCATION_REFERENCE_TIMEOUT_MS` defaults to 5000 and accepts 1–10000 milliseconds. An optional `PLATFORM_SERVICE_TOKEN` stays on the server; it is not a MongoDB credential. Neither the browser nor a query parameter can select an upstream URL. Reads reject redirects, bound response size and time, and report sanitized failures. The root `.env.example` contains only non-secret local defaults.

The response uses `source: "platform-reference"` and `purpose: "reference-only"`, independently of the canonical search mode. It includes fetched time, returned and reported counts, count comparison, source flags, warnings and projected session fields. Lecturer names, emails and free-text source notes are omitted; source filenames are reduced to basenames. Unknown boolean flags remain `null`; reported room codes keep their original spelling. `countMatchesReported` compares two reads and does not establish authoritative schedule completeness. Platform caps its list at 500 rows, so a cap warning remains even if the reported count matches.

Each imported record has `readiness.canSearch: false` with missing requirements. Weekly times need an explicit dated occurrence. Allocation also needs enrollment, equipment/computer requirements, verified lecturer/group constraints, confirmed room capacities and facilities, versioned restrictions and a versioned scenario. A room code alone does not establish physical suitability or availability. Source revisions are provenance strings, not numeric scenario revisions. Simulation-only and faculty authorization flags are shown as reported; importing rows grants no validation authority.

On `/allocation`, select and filter imported records to inspect these facts. The scenario-search workspace remains separate and uses its configured fixture/live clients. Reference IDs are never substituted into fictional scenarios, and unavailable Platform reads do not produce invented records. Full recommendations from imported records require the missing verified inputs and agreed upstream contracts below.

## Server configuration

Keep settings in the ignored repository-root `.env` or the allocation process environment. Existing process settings take precedence. Restart Allocation after changing them.

| Setting | Meaning |
|---|---|
| `ALLOCATION_DATA_SOURCE=fixture` | `fixture` or `live`; omitted means fixture |
| `PLATFORM_BASE_URL` | Live Platform HTTPS origin; HTTP is accepted only for loopback development |
| `PLATFORM_SERVICE_TOKEN` | Server-only Bearer credential for Platform snapshot/catalog reads |
| `FACILITIES_BASE_URL` | Live Facilities HTTPS origin, with the same loopback development exception |
| `FACILITIES_SERVICE_TOKEN` | Server-only Bearer credential for physical snapshot reads |
| `ALLOCATION_DEPENDENCY_TIMEOUT_MS=5000` | Input HTTP deadline, integer 1–10000 milliseconds, including response-body reading |
| `PLATFORM_VALIDATION_BASE_URL` | Optional validation origin; must match the live Platform snapshot origin |
| `PLATFORM_VALIDATION_TOKEN` | Separate agreed server-only credential for whole-plan validation |
| `PLATFORM_VALIDATION_TIMEOUT_MS=5000` | Validation HTTP deadline, integer 1–10000 milliseconds |

Live input mode requires both origins and both input credentials. Explicit invalid configuration stops startup. Origins cannot contain embedded credentials, a query, a fragment or an application path. Redirects are rejected and credentials are sent only to their configured origin. Input JSON is limited to 5 MiB; validation evidence JSON is limited to 1 MiB.

MongoDB settings remain independent: `ALLOCATION_PERSISTENCE=mongodb`, private `ALLOCATION_MONGODB_URI` and `ALLOCATION_DB=allocation_db`. A database password is not a Platform or Facilities Bearer token. These outbound credentials also do not authenticate callers to Allocation's own routes; the team's gateway/login authorization remains separate.

## Platform reads

`GET /api/scenarios` returns:

```json
{
  "mode": "live",
  "scenarios": [
    {"scenarioId": "simulation-001", "name": "Recovery demonstration"}
  ]
}
```

The list can be empty and contains at most 100 unique scenario IDs. `affectedSessionId` is optional. When present, it suggests a selection; the user still selects an actual session from the current snapshot. Catalog data is not a timetable snapshot or validation result.

`GET /api/scenarios/{scenarioId}/sessions` returns a complete normalized Platform snapshot:

```text
mode: "live"
scenarioId: the requested stable ID
scenarioRevision: nonnegative safe integer
timezone: "Asia/Colombo"
constraints:
  allowTimeChanges: boolean
  lecturerUnavailability: [{lecturerId, startAt, endAt}]
  studentGroupUnavailability: [{studentGroupId, startAt, endAt}]
sessions:
  [{sessionId, lecturerId, studentGroupId, roomId,
    registeredStudents, requiredFacilities, requiredWorkingComputers,
    startAt, endAt}]
```

`roomId` may be null for an unassigned session. Enrollment and equipment requirements must be authoritative values, including explicit zero computers when none are required. Times are real whole-second ISO timestamps with UTC offsets and increasing intervals. Weekly recurring rows need a dated occurrence and explicit requirements before they can satisfy this contract. Allocation does not guess a calendar date, enrollment, group or equipment requirement from unrelated records.

The existing snapshot parsers enforce unique IDs, count bounds and complete fields. A requested revision mismatch is a stale scenario error. A snapshot belonging to another scenario is rejected.

## Facilities reads

Allocation reads these two resources concurrently:

```text
GET /facilities/rooms
  {mode: "live", facilitiesVersion, rooms}

GET /facilities/restrictions
  {mode: "live", facilitiesVersion, restrictions}
```

Both resources must report the same stable `facilitiesVersion`. If they differ, the read is rejected as stale rather than combining facts from different versions. Each change to relevant room facts or restrictions must change that version.

Room fields are `{roomId, seats, features, usableComputers, building}`. Restriction fields are `{restrictionId, roomId, kind, startAt, endAt, unavailableFacilities, usableComputers, reason}`. The supported kinds are `closure` and `equipment-outage`; a null restriction computer cap means no cap. An empty restrictions array explicitly means no restrictions in the returned snapshot. Missing fields cannot be substituted with an empty list.

The canonical parsers apply the same requirements as the fictional fixture inputs. All session room IDs and restriction room IDs must exist in the returned room set. Platform and Facilities input modes must agree. Physical suitability and final room occupancy are checked locally; they do not establish all scheduling constraints.

## Whole-plan validation

`POST /api/scenarios/{scenarioId}/validate` receives:

```text
{scenarioId, scenarioRevision, facilitiesVersion, candidateId, moves}
```

Each move contains `{sessionId, fromRoomId, toRoomId, startAt, endAt}`. All moves are one atomic proposed final assignment at unchanged times. The response echoes these identity and move fields and adds:

```text
validationStatus: "valid" | "invalid" | "stale"
validationReference: stable evidence ID
validatedAt: whole-second ISO timestamp with offset
conflicts: [{code, message, sessionIds}]
```

Platform must check the full proposed assignment, including room, lecturer and student-group conflicts and the consumed Facilities version. A version field echoed without actually checking its source cannot establish freshness. A valid assessment has no conflicts; an invalid assessment has at least one. An existing weekly preview or an LLM answer does not satisfy this contract.

Allocation permits this path only with both actual live input clients and a validator on the same Platform origin. It first rechecks and scores complete moves. It binds evidence to the exact scenario, candidate and move set, rereads the current sources after the batch, and checks the evidence time. Evidence older than 60 seconds or more than five seconds in the future becomes stale. Changed source versions reject the request. Only fresh Platform-valid assessments enter `validatedCandidates`; fixture-reported valid assessments remain pending and never enter that list.

Live batch `validationStatus` is the common status when all nonempty assessments agree, otherwise pending. Each ranked candidate retains its own assessment. Evidence and timestamps describe that assessment; historical lookup does not renew it, grant approval or apply bookings.

## Failures and verification

Authentication rejection, unavailable routes, timeouts, malformed JSON, oversized bodies and invalid snapshots are explicit errors with trace references. Raw peer response bodies and service tokens are not exposed. Live mode never substitutes a successful fictional result when a peer is unavailable.

Run `npm.cmd test` from this service directory. Live-client and live-integration checks use their own local HTTP servers with fictional contract data and test credentials. They cover request authentication, source/identity binding, failures, stale versions and evidence freshness. The local MongoDB restart check independently forces fixture input mode and loopback storage, even when the invoking environment contains live configuration. Browser rendering checks using intercepted live-shaped responses are also contract tests. Existing fixture benchmarks exclude HTTP, storage and validation; their timings do not measure the live service flow.

A real team demonstration still requires the peer owners to supply the above endpoints, agreed credentials and real dated/versioned records, then reproduce authenticated reads, valid/conflicting/stale assessments and the separately authorized Operations-to-Platform simulation application. Allocation has no booking-application endpoint.
