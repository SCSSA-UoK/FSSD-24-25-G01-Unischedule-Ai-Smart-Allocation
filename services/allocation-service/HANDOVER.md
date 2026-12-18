# Allocation module handover

The allocation-owned module provides search, scoring, copied previews, optional MongoDB history and measured analytics. Fixture inputs remain the default; explicit configuration enables authenticated live HTTP reads and guarded whole-plan assessments. All generated/scored proposals remain pending until fresh authoritative evidence is accepted. It cannot approve or apply timetable changes.

## Delivered behavior

| Area | Available behavior |
|---|---|
| Search | Direct rooms, one-lecture relocation/swap, and bounded breadth-first search moving at most two other lectures |
| Constraints | Every moved lecture's capacity, equipment, computers, full original interval, room occupancy and restrictions are checked against the complete copied final assignment |
| Ranking | Fixed `allocation-cost-v1` costs, component explanations and stable candidate-ID ties; unrelated extra moves cannot pad a recovery plan |
| Web | Home dashboard overview, `/allocation`, `/allocation/compare`, `/allocation/analytics` and `/allocation/results/:runId`, with version checks, copied before/after assignments, errors and loading states |
| History | Optional acknowledged final run documents, complete candidates/evidence, historical lookup, explicit storage errors and restart durability |
| Analytics | Bounded stored-run outcomes, candidate occurrences, assessment states and actual recorded latency; no campus-utilization or applied-recovery claims |
| Measurement | Reproducible local fixture benchmark with raw samples, hardware, runtime, limits and interpretation boundaries |
| Input connections | Strict authenticated live catalog/snapshot clients, mode checks, version-consistent physical reads, limits and explicit errors; fixture mode stays the default |
| Imported context | Read-only Platform reference sessions with filters, source flags, provenance and missing-requirement checks; kept separate from search scenarios |
| Validation | Live client/origin guards, bound evidence and final freshness rereads; fixture evidence cannot grant validity; real peer integration remains unverified |

## Start locally

For a teammate starting from a checkout, use the [checked startup and connection instructions](../../docs/allocation-setup.md). The screenshot combination of a missing reference route and unavailable scenario service requires updating/restarting the frontend gateway and starting the matching Allocation backend; Platform data is a separate optional connection.

Use Node.js 22 or later. From the repository root, install and start the allocation service:

```powershell
cd services/allocation-service
npm.cmd ci
npm.cmd start
```

In a second terminal:

```powershell
cd apps/react-web
npm.cmd ci
npm.cmd run dev
```

Open `http://localhost:3000/allocation`. The web proxy defaults to the allocation service at `http://127.0.0.1:4001`; the existing Platform gateway and other members' pages are unchanged. See the [web guide](../../apps/react-web/README.md) for connection settings.

To record history and view actual analytics, use a running local MongoDB and set these values in the allocation terminal before starting it:

```powershell
$env:ALLOCATION_PERSISTENCE = 'mongodb'
$env:ALLOCATION_MONGODB_URI = 'mongodb://127.0.0.1:27017'
$env:ALLOCATION_DB = 'allocation_db'
npm.cmd start
```

For Atlas, put the private connection string in `ALLOCATION_MONGODB_URI` in the ignored root `.env`, alongside `ALLOCATION_PERSISTENCE=mongodb` and `ALLOCATION_DB=allocation_db`. Keep the shared `MONGODB_URI` unchanged. The allocation override takes precedence; absent overrides retain the shared URI or local default. Shell values take precedence over the root file, so remove a temporary local override before using the file's Atlas setting. An invalid explicit override fails instead of silently switching databases.

Storage defaults disabled. A MongoDB URI alone does not opt in. Never commit credentials. MongoDB database credentials are separate from Platform route authentication and do not enable authoritative validation. Atlas connectivity must be checked separately; configuration and mocked tests alone do not prove a live connection. Disabled storage gives an explicit analytics/history error; the web app does not replace it with invented data.

## Demonstration

First, with Platform running and reference records already imported, open **Imported Platform records** on `/allocation`. Select a record and show its reported weekday, time, room code and source revision. Review the missing requirements and disabled room search. Refresh rereads Platform; it does not import or edit data. The reported count is fetched, never hardcoded. This verifies the reference connection, not authoritative timetable validation. The following search demonstrations use the separate fictional scenarios.

The home dashboard's **Allocation workspace** shows the actual configured scenario count and recorded runs/candidate occurrences for seven UTC dates. Show independent loading and retry behavior if storage or an input service is unavailable. Use **Saved results** to look up a stored run ID, or follow **View saved run** after a persisted search. The historical screen shows the saved moves and assessment time without treating them as current approval.

1. Choose **Direct room**, session S007, and run direct search. HALL_A fits 60 students; the proposal remains pending.
2. Choose **Single relocation** and run direct search. No suitable empty room is found. Change search type to **One lecture relocation or swap** with allowance 1: both S001 to ROOM_C and S007 to HALL_A are shown together.
3. Choose **Compare options**. The relocation costs `100 + (10 + 20) / 10 = 103`. The before/after table changes copied assignments and leaves the source scenario unchanged.
4. Choose **Multiple room options** and direct search. Compare the two actual alternatives: ROOM_ALT has 70 seats and cost 1; HALL_A has 80 seats and cost 2. Switch preview selection and observe that the original target stays unassigned in the before column.
5. Choose **Two-displacement chain**. Direct and single-displacement search find no recovery. **Bounded search (up to two other lectures)** with allowance 2 returns S001 to ROOM_C, S003 to ROOM_D and S007 to HALL_A. Its full cost is 203.5. All three moves belong to one atomic proposal; they are not applied sequentially.
6. Show **Equipment failure**, which proposes LAB_BACKUP, and **No solution**, which reports rejected/closed destinations. Expand original room checks; an originally occupied hall can still be freed by a complete relocation.
7. Request Platform validation from comparison. With the current peer contracts, it reports validation unavailable with a trace reference. No mock or local result becomes authoritative validity.
8. With MongoDB enabled, open the saved-run link and `/allocation/analytics`. Show recorded run outcomes and explain that scoring batches are excluded from search-success counts and candidate counts are occurrences, not unique or applied plans.

An old browser comparison is rejected when scenario revision or facilities version changes. A truncated search is incomplete within its stated budgets; a complete empty search is complete only within its strategy and fixed displacement bound.

## Reproduce verification

From `services/allocation-service`:

```powershell
npm.cmd test
npm.cmd run test:persistence
npm.cmd run benchmark
```

The persistence command requires local MongoDB at `127.0.0.1:27017`. It uses its own uniquely named test database, starts two separate allocation processes, checks identical history after restart and verifies analytics against six known runs. It stops only its own processes and removes only its isolated database. It skips private root configuration and never uses Atlas. Failure is explicit, not a skipped success.

On 3 December 2026, a separate authenticated Atlas check initialized allocation-owned indexes, saved one explicitly labelled fixture multi-step run, retrieved the identical response through a new MongoDB connection and read stored-run analytics in `allocation_db`. No timetable records were written. The backend suite passed 365 tests; the local restart check also passed with a deliberately invalid inherited allocation URI, confirming that the check overrides it with loopback. Atlas database access does not establish Platform route authentication or authoritative scheduling validation.

The benchmark uses identical inputs for three strategies over all seven fictional fixtures, with three warmups and twenty measured samples per case. It makes no network/database/validation calls and updates the checked-in [raw measurements](benchmarks/fixture-benchmark.json). See [performance interpretation](PERFORMANCE.md); timings are not a production service-level guarantee.

From `apps/react-web`:

```powershell
npm.cmd run build
npm.cmd run test:e2e
```

Browser checks use installed Chrome by default, desktop/mobile viewports, a freshly built production React application and Node gateway on port 3300, an owned allocation test server on 4301, fixture data and persistence disabled. They use the actual API for normal searches/comparisons; controlled response interception exercises errors, stale state, live-shaped contracts and analytics rendering. The real MongoDB test separately proves analytics data access and counts. No backend fixture expectations are used as application answers.

## Outstanding integration

Current remote `develop` at `3744c0a` and `main` at `73b6672` were inspected on 3 December 2026. Platform offers weekly simulation preview/conflict APIs, but not compatible dated versioned requirements or whole-plan validation with consumed facilities versions; service authentication and the Facilities backend contract are also absent. Their APIs must not be represented as completed live integration.

| Owner | Needed for genuine integration |
|---|---|
| Platform / Member 1 | Dated scenario snapshot with revision and requirements; whole-plan validation with identity/version-bound evidence; agreed service credentials and protected-route behavior |
| Facilities / Member 3 | Live room facts and dated restrictions with an agreed version/freshness contract |
| Operations / Member 4 | Approval/handover using run/candidate IDs, followed by separately authorized Platform revalidation and simulation-only application |
| Allocation / Member 2 | Configure the implemented live adapters with agreed real endpoints/credentials, verify protected-route behavior and reproduce the team integration demonstration |

Allocation currently has no route authentication. Historical IDs are not access-control tokens. Time changes, more than two displaced lectures, configurable scoring weights, campus utilization, retention/pruning and crash recovery for unfinished runs are not implemented. Current history stores immutable final records; a crash before insertion may leave no record.

The [OpenAPI contract](../../contracts/openapi/allocation.openapi.yaml), [live connection contract](LIVE-INTEGRATION.md) and [service guide](README.md) describe the delivered boundary. Owned loopback HTTP contract tests verify the connection code, including authentication rejection and stale evidence. Genuine team-service validation, gateway authorization and teammate review remain open; contract tests do not close those dependencies.

The connection-layer verification on 3 December passed **403 backend tests**, the production build, TypeScript and **67 desktop/mobile browser checks**, with one intentionally skipped duplicate mobile proxy case. The six-run local MongoDB restart check passed with deliberately invalid inherited live configuration, confirming isolation. A separate local MongoDB check verified live-assessment projection/counting using synthetic metadata in a generated test database that was removed afterward. These results verify Allocation code and its declared contract; they do not establish that the team services implement that contract.
