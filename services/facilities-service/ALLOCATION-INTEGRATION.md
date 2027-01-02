# Facilities publication for Allocation

## HTTP contract

Both server-to-server reads use `Accept: application/json` and `Authorization: Bearer <FACILITIES_SERVICE_TOKEN>`. There are no query parameters or date filters. Both return JSON with `Cache-Control: no-store`.

| Endpoint | Successful body |
| --- | --- |
| `GET /facilities/rooms` | `{mode: "live", facilitiesVersion, rooms}` |
| `GET /facilities/restrictions` | `{mode: "live", facilitiesVersion, restrictions}` |

The exact room fields are `roomId`, `seats`, `features`, `usableComputers`, `building`. The exact restriction fields are `restrictionId`, `roomId`, `kind`, `startAt`, `endAt`, `unavailableFacilities`, `usableComputers`, `reason`. Kinds are `closure` and `equipment-outage`. A restriction computer cap of null means no cap. An outage must identify either affected features or a computer cap. Times are whole-second ISO 8601 UTC timestamps (`YYYY-MM-DDTHH:mm:ssZ`), supported by the existing Allocation parser alongside explicit offsets. Intervals are half-open. The contract allows 1–1000 rooms and up to 5000 restrictions.

Missing or invalid Bearer credentials return 401 when authentication is configured. Missing server configuration, unavailable or invalid source data, ambiguous mappings, incomplete coverage or zero eligible rooms return 503. The Allocation client maps these to `DEPENDENCY_AUTH_FAILED` and `DEPENDENCY_UNAVAILABLE`, respectively. Successful responses include count-only diagnostic headers `X-Facilities-Missing-Facts` and `X-Facilities-Unresolved-Mappings`. These count excluded records without changing the strict JSON envelope. Ambiguity prevents publication of either response.

### Server-only configuration

Use the same private `FACILITIES_SERVICE_TOKEN` on both services. In isolated example configuration the following value is fictional and must be replaced with a private credential for a real deployment.

```dotenv
FACILITIES_PORT=4002
FACILITIES_DB=facilities_db
FACILITIES_SERVICE_TOKEN=example-only-replace-me
FACILITIES_BASE_URL=http://127.0.0.1:4002
ALLOCATION_DATA_SOURCE=live
PLATFORM_BASE_URL=http://127.0.0.1:8081
PLATFORM_SERVICE_TOKEN=example-only-platform-token
```

Facilities already loads the root ignored `.env`, with process overrides. Allocation's live client requires HTTPS outside loopback. Keep tokens in server configuration. The directory's existing API remains available independently of Allocation authentication. No existing environment files need replacement.

## Verified publication source

The currently implemented directory stores room display identity and editable facts, with seeded capacity null and equipment empty. It has no working-computer field, authoritative canonical Platform mapping or implemented room restriction calendar. The maintenance and restriction collections listed later in the Facilities README are planned models. A room status of `Maintenance` supplies no verified interval. The existing loopback deletion-reference fixture is also unrelated to physical restriction coverage.

To support atomic read-only publication without reading the Platform database, the endpoints read exactly one document from the configured Facilities database, collection `allocation_publications`, `_id: "current"`. The record is an authoritative publication boundary for the future verified inventory and maintenance workflow. Its publisher must verify the directory facts and mappings with the relevant owners, include the confirmed restrictions, and atomically replace the whole document whenever either changes. No publication writer, seed, fixture fallback or migration is provided here. The current directory UI continues to use the existing `facilities` collection. Directory edits do not certify operational facts or refresh this separate publication automatically.

Publication document fields:

| Field | Meaning |
| --- | --- |
| `_id` | Literal `current` |
| `restrictionCoverage` | Literal `complete` only when the authoritative restriction source confirms complete coverage of all published rooms for all selectable session dates |
| `rooms` | List of verified physical room records, with `code`, `platformRoomId`, `capacity`, `equipment`, `workingComputers`, `building` |
| `restrictions` | Array of verified intervals using the exact restriction fields described above |

The publication is deliberately a single atomic record. MongoDB readers observe one coherent version of it. No source collection is mutated by HTTP reads. A publication missing the coverage assertion, rooms, restrictions or valid identities cannot authorize allocation. There is no requested time window in the Allocation client. Therefore date-bounded coverage, an unknown horizon or an unavailable maintenance source cannot safely be represented by this API. The publisher must withhold or invalidate `complete` if it cannot attest to coverage of every date the client may search. Empty restrictions are accepted only under that assertion. Real coverage remains an operational prerequisite and should be agreed with the Facilities and Platform owners before enabling live allocation.

Capacity must be verified and positive, working computers explicitly verified including zero where applicable, and equipment a confirmed list of canonical Allocation feature codes, including an explicitly verified empty list if none. Unknown or invalid facts exclude that room. Installed count and directory defaults cannot be used in their place. A missing Platform mapping also excludes a room. Duplicate canonical IDs or duplicate normalized room codes cause the publication to fail. If a restriction refers to an unresolved room, publication fails; restrictions for known excluded IDs are omitted with the room. If Platform has a session assigned to an excluded room, the existing Allocation input boundary rejects the snapshot with `INVALID_SNAPSHOT` rather than using incomplete occupancy data.

## Room identity evidence

- The seeded MongoDB string `_id` is `faculty-science:<code>`. The directory `id` is the initial room code; new CRUD records use separately generated IDs. These are directory identities.
- `ReferenceSession.roomCode` and `GET /api/rooms/{roomCode}/schedule` operate on code strings. Platform reference queries use exact trimmed code matching. The tracked `data/reference_sessions.jsonl.backup-20261214-003048` includes `A7 406` and `B1 212` and labels the records simulation-only and unauthorized for live use. The Faculty directory codes also contain spaces.
- `TimetableSession.roomId` is a separate string in the official timetable model. The repository contains no authoritative mapping from directory codes to the live scenario snapshot IDs. Existing Allocation fixtures use synthetic IDs such as `LAB_A`, `ROOM_C` and `HALL_A`.
- Allocation's actual parser accepts `[A-Za-z0-9][A-Za-z0-9_-]{0,99}` and preserves case. `Lab-A1` is valid, while `Lab A-1` and `Lab%20A-1` are invalid. Shared `normalizeRoomCode` strips spaces/hyphens and lowercases for duplicate detection only. Its output cannot establish an identity. A publisher must supply the exact Platform-confirmed `platformRoomId`, preserving case and punctuation; no automatic conversion of spaces into hyphens, guessing or URL encoding is performed.

## Versioning and viva

Both endpoints project the same atomic publication. The SHA-256 version is derived from the sorted returned room facts and sorted restrictions, including sorted feature lists. Identical facts and intervals give identical versions on repeated requests. Changes to returned facts or restrictions yield a different version. The two concurrent requests can observe different publications if an update occurs between them; Allocation rejects this as `STALE_FACILITIES` (409).

**Viva answer:** Allocation must evaluate capacity, equipment, working computers and closures against one consistent physical snapshot. Matching versions establish that the two reads describe the same published data. If a room changes while restrictions are being fetched, the version mismatch forces the search to reload instead of proposing a room using old facts and new restrictions or vice versa.

## Verification

From the repository root, with Node.js 22 or newer, install both services' locked dependencies before running either integration suite. The Allocation integration test imports the real Facilities Express app and intentionally requires its dependencies as well.

```powershell
npm --prefix services/facilities-service ci
npm --prefix services/allocation-service ci
npm --prefix services/facilities-service test
npm --prefix services/allocation-service test
```

Tests use an in-memory synthetic publication and loopback HTTP, with no MongoDB connection or shared environment. They exercise credential rejection, identity handling, unknown facts, missing/ambiguous mapping, restriction coverage, source failures, deterministic versions and version changes, actual `FacilitiesSnapshotClient` parsing, stale rejection and actual direct candidate generation. The candidate test demonstrates that 40 seats and 32 working computers cannot satisfy a 35-computer request, an overlapping closure excludes another room, and unknown capacity excludes a third room. A verified eligible control room is proposed. Full suites passed locally (13 Facilities tests and 423 Allocation tests). Atlas and official timetables were untouched.

### Local verification of both directory modes

The normal frontend on port 3000, its gateway on 3100 and the read-only Facilities backend on 4002 returned 15 rooms, a 200 room-detail response and `X-Facilities-Edit-Enabled: false`. The browser displayed the shared-directory banner and disabled Register Room, Edit and Delete. No shared mutation was attempted.

The documented local starter restarted with backend 4402, synthetic reference fixture 4405 and standalone MongoDB 27018, database `facilities_test_crud_manual`. Browser verification registered the disposable `TEST FREE` room with 25 seats, opened its details, edited capacity to 42, reloaded and confirmed the saved value, cancelled deletion, and then confirmed deletion successfully. The directory returned to its original 15 records. The starter retry now creates a fresh Mongo client per connection attempt, preventing a failed early connection from leaving subsequent attempts with a closed topology.

A separate disposable MongoDB publication in a randomly named `facilities_test_alloc_*` database on the standalone loopback instance also passed real HTTP and Allocation-client checks: both endpoints returned identical versions and live mode, restriction changes altered the version, missing publication and unknown coverage returned 503. The disposable publication was removed afterward. The regular automated tests remain isolated and require no running database.

Live verification remains pending an authoritative Platform scenario snapshot with compatible canonical IDs, operationally verified capacity/equipment/working computer facts, and a verified maintenance publication with complete coverage. No evidence currently establishes those values for the Faculty directory rooms.

## Draft pull request (target `develop`)

**Title:** Expose verified Facilities room facts and restrictions to Allocation

**Summary**

- Add authenticated read-only Facilities room and restriction endpoints matching the existing strict Allocation consumer.
- Project explicit Platform-approved room identities and verified inventory facts, excluding incomplete records and failing closed on unknown coverage or ambiguous identities.
- Publish stable content-derived versions from a single atomic MongoDB record and preserve the Allocation mismatch rejection.
- Add real HTTP consumer and candidate tests for authentication, data changes, closures, unknown facts and working computers.
- Fix the isolated starter's MongoDB connection retry and verify the complete browser CRUD workflow.
- Document the publication requirements, data gaps and configuration.

**Testing**

- `npm --prefix services/facilities-service test` — 13 passed.
- `npm --prefix services/allocation-service test` — 423 passed.
- Browser CRUD workflow and isolated MongoDB-backed consumer verification passed.
- Pending live verification with approved publication and Platform scenario data.

**Issue:** No issue number included because none was verified.
