# Faculty of Science Room Outage Demonstration

**Partial integration · synthetic copies only · 2 January 2027.** This extends the [#30](https://github.com/SCSSA-UoK/FSSD-24-25-G01-Unischedule-Ai-Smart-Allocation/issues/30) regression merged in PR #36. It shows which room survives an emergency closure and what Operations records after an administrator decides. A real dated Platform assessment, AI explanation and durable simulation change remain blocked.

## Start here on Windows

Use PowerShell at the repository root, Git, Node 22.12+ and npm. Browser checks use Chrome by default (`PLAYWRIGHT_CHANNEL` can select an installed compatible channel). No Docker, MongoDB, accounts or environment files are needed for this exercise. Use a trusted local clone. The runner executes selected source from Git.

```powershell
git branch --show-current
git rev-parse --verify origin/feature/facilities-allocation-api
# Only if the ref is missing, fetch the agreed Facilities ref
# git fetch origin feature/facilities-allocation-api:refs/remotes/origin/feature/facilities-allocation-api
npm.cmd ci --prefix services/facilities-service
npm.cmd ci --prefix services/allocation-service
npm.cmd ci --prefix services/operations-service
npm.cmd ci --prefix apps/react-web
npm.cmd run test:room-outage
npm.cmd run demo:room-outage -- --output .local-run/room-outage-report.json
npm.cmd run dev:room-outage-demo
```

The last command builds in Vite's isolated `allocation-contract` mode, starts loopback HTTP servers and checks the scenario catalogue. Keep that terminal open. Open [Allocation](http://127.0.0.1:3000/allocation) **only if that URL was printed**. This verification used [port 3460](http://127.0.0.1:3460/allocation) because port 3000 was busy. The recorded ports were 49669 for the Platform double, 49674 for Facilities and 49688 for Allocation. They change on restart. Operations runs separately on temporary ports in isolated child processes during the CLI check. The browser demo mounts the Operations HTTP app at /outage on the same origin. It builds React in a temporary directory with VITE_OPERATIONS_API_URL set to /outage. Its dev JWT secret and memory store last for one process. No live Agent is started.

1. Open the printed **/allocation** route. The imported records panel shows “Connection unavailable” because access to the separate weekly reference service is disabled. Scroll to **Set up a search**. Check the yellow test banner, synthetic TEST-CS-301 scenario and affected session `OUTAGE_TARGET`. The existing “Live service data” badge describes HTTP transport. All records are synthetic.
2. Click **Find rooms**. Inspect the unsuitable rooms and only direct proposal. Click **Compare options**. Check rank 1, cost 12, both room columns and the unchanged noon lecture.
3. Click **Request Platform validation**. The valid assessment comes from the isolated peer. The preview changes a copy. Use the Operations link in the banner to test decisions and in-app notifications. Other APIs are blocked and browser connections are restricted to this origin.
4. In a second terminal inspect the evidence and repeat the browser check as needed. It starts its own ephemeral preview and refreshes the screenshot.

```powershell
$r = Get-Content -Raw .local-run/room-outage-report.json | ConvertFrom-Json
$r.allocation.rounds[0].roomChecks | Format-List
$r.facilities.observed
$r.operations | ForEach-Object {
  $_.approvalEvidence.before
  $_.approvalEvidence.after
  $_.approvalEvidence | Select-Object applicationCount,notificationCount,recipients,auditEvents
  $_.rejectionEvidence | Select-Object applicationCount,notificationCount
}
npm.cmd run test:room-outage-browser
npm.cmd run stop:room-outage-demo
# Optional, only for the report just created
Remove-Item -LiteralPath .local-run/room-outage-report.json
```

Ctrl+C also stops a foreground preview. The stop command contacts a workspace-specific local socket. It never kills whatever owns a port. Close the preview tab to discard its temporary selection. CLI servers close automatically. Fresh fixture copies and in-memory stores are discarded on exit. There is no database to reset. The report is ignored by Git and a repeat with the same output path replaces that report.

[View the original scenario before search](evidence/room-outage-before.png)

![React comparison showing A7406 to A11201, cost 12 and the synthetic assessment](evidence/room-outage-allocation.png)

## Report and decide in the browser

Open [Operations on the verified preview](http://127.0.0.1:3460/operations) or use the printed origin with /operations. Expand **Show report values and steps** in the test banner. Use a clean preview for each approved scenario. No private credentials are needed.

1. Choose **Admin (JWT)** and click **Switch Dev JWT**. The existing local Operations issuer supplies a test session. Do not paste a real token.
2. Choose room maintenance. Enter the exact synthetic fields below. The demo rejects unrelated reports with 422.
3. Click **Create Disruption & Recovery Case**, then **Sync Constraints**. Revision 0 becomes 1. Click **Start AI Investigation**. This invokes a test adapter which requests fresh candidate search, scoring and validation through Allocation. The displayed summary is deterministic. No language model runs.
4. Once the recommendation loads, click **Refresh** to see awaiting_approval and open **Approvals & Apply**. Enter an audit reason. Try **Reject Plan** first. Check zero changes and zero notifications. Create a new report and repeat steps 2–4 to try approval.
5. Choose **Approve Plan** then **Apply Approved Plan to Simulation (Spring Boot)**. Despite that existing button label, the demo rechecks Allocation and applies only to an in-memory assignment copy. Use **Check applied simulation copy in a new tab**. The banner should show one move, with OUTAGE_AFTER unchanged. The explorer underneath still reads the original scenario.
6. Open **Notifications (2)** and **Audit History**. Browser reporting sends a room ID without a lecturer ID, so only the test reporter admin-01 and G1-demo receive entries. The separate CLI report also specifies a lecturer. To start again after application, stop and restart the preview.

| Field | Synthetic value |
|---|---|
| Scenario ID | room-outage-2027-01-11-direct |
| Scenario revision | 0 |
| Session ID | OUTAGE_TARGET |
| Room ID | A7406 |
| Start and end in Colombo | 11 January 2027, 09:00 and 12:00 |
| Description | Emergency maintenance |

[Approval screenshot](evidence/room-outage-approval.png) · [In-app notifications](evidence/room-outage-notifications.png)

## What is connected

| Component | Actual boundary and remaining work |
|---|---|
| React and Node gateway | Existing explorer and /allocation/api proxy. The local wrapper serves the build with a test banner and limits routes. No shared login. |
| Facilities, Member 3 (#24) | CRUD exists on this branch. Authenticated publication is absent here. The harness loads app.js, publication and helpers from [PR #34](https://github.com/SCSSA-UoK/FSSD-24-25-G01-Unischedule-Ai-Smart-Allocation/pull/34), tested at `69f25d2`, with an injected read-only collection. A merged provider, verified facts, identity mappings and coverage are still required. |
| Allocation, Member 2 (#26) | Actual scenario adapter, parser, candidate and relocation search, scoring and validation client. PR #35 is in this checkout. |
| Platform, Member 1 (#25, #27) | Weekly /api/simulations supports moves, conflicts and preview. Dated GET /api/scenarios, GET /api/scenarios/{id}/sessions and POST /api/scenarios/{id}/validate are test peers. Authoritative constraint sync, approved-plan application and shared roles remain open. |
| Agent, Member 1 (#29) | services/agent-service contains a README skeleton. No Task 08 model, tool trace or grounded explanation can be verified. An explicitly manual plan carries the Allocation move. |
| Operations, Member 4 (#28) | Real HTTP reporting, JWT checks, decisions, audit and in-app notification logic. Memory storage, mock investigation and copied Platform application. Fresh revalidation, reconciliation, persistence and correct student group mapping still need integration. |

The runner computes proposals first and then replays them through Operations. The browser adapter also rechecks the proposal through Allocation on investigation and before applying the copied move. This integration is limited to the named fixture.

```mermaid
sequenceDiagram
  participant H as Harness or React gateway
  participant A as Allocation
  participant P as Platform test peer
  participant F as Facilities source
  participant O as Operations
  H->>A: Load scenario and find rooms
  A->>P: Read dated sessions
  A->>F: Authenticated rooms and restrictions
  F-->>A: One version for both reads
  H->>A: Score and validate
  A->>P: Assess complete proposal
  P-->>A: Synthetic assessment
  A-->>H: Ranked move and assessment
  H->>O: CLI reports outage and syncs mock constraint
  O->>O: Mock Agent receives manual proposal
  H->>O: Administrator decision
  alt Approved
    O->>P: Apply to assignment copy via double
    O->>O: Audit and queue in-app notifications
  else Rejected
    O->>O: Retain original copy and block apply
  end
```

The demo supplies `ALLOCATION_DATA_SOURCE`, `PLATFORM_BASE_URL`, `PLATFORM_SERVICE_TOKEN`, `FACILITIES_BASE_URL`, `FACILITIES_SERVICE_TOKEN`, `ALLOCATION_DEPENDENCY_TIMEOUT_MS` and `ALLOCATION_API_URL` internally. Keep service credentials server-side. The preview uses the gateway module directly. The CLI injects test clients and disables Operations environment loading. Do not point any component at a shared service.

For a future full stack, start isolated storage first, then Platform (8081), Facilities (4002), Allocation (4001), Operations (4003), Agent (planned 8000) and React (3000). Avoid double-starting Platform's local children. See [Allocation setup](allocation-setup.md) and [Facilities setup](../services/facilities-service/README.md). Each owner must supply a disposable fixture or API. No direct cross-service database writes.

## Scenario and filtering

Monday 11 January 2027, Asia/Colombo (UTC+05:30). Emergency maintenance closes A7 406 from 09:00 until 12:00. TEST-CS-301 is a display label outside the strict session schema. `OUTAGE_TARGET` needs 60 seats and a projector from 09:00 to 11:00. `OUTAGE_AFTER` starts at noon and ends at 13:00. Scenario `room-outage-2027-01-11-direct` has revision 1.

| Synthetic code / ID | Seats | Projector | Coverage and result |
|---|---:|---|---|
| A7 406 / A7406 | 80 | Yes | Closed. Direct search omits its current room. A separate suitability check returns ROOM_CLOSED. |
| A11 201 / A11201 | 80 | Yes | Covered and free. Rank 1. Changing building costs 10 and 20 spare seats cost 2. |
| A7 308 / A7308 | 30 | Yes | Covered and free. CAPACITY_EXCEEDED. |
| A11 207 / A11207 | 100 | No | Covered and free. MISSING_FACILITY. |
| A7 309 / A7309 | Unknown | Unknown | Availability unknown. Incomplete source row omitted before Allocation. |

None of these facts describes a verified campus room. The complete coverage assertion applies to eligible synthetic rooms. There is no per-room “unknown availability” field in the Allocation schema. Withhold unverified rooms upstream. Unknown publication coverage fails the entire read. The relocation variant puts a 25-person class in A11201 and checks that a direct move is blocked until that class can move to A7308. Closing the only replacement yields an empty result.

### Authenticated HTTP examples

The server sends `GET /facilities/rooms` and `GET /facilities/restrictions` with `Accept: application/json` and Bearer authentication. These excerpts show one room and one restriction. The actual consumer requires the complete version string.

```json
{"mode":"live","facilitiesVersion":"7297f49d430a58f29d8d4ae26a18651a2ae552efa6d05069c3365ad4807e36bf","rooms":[{"roomId":"A11201","seats":80,"features":["projector"],"usableComputers":0,"building":"A11"}]}
```

```json
{"mode":"live","facilitiesVersion":"7297f49d430a58f29d8d4ae26a18651a2ae552efa6d05069c3365ad4807e36bf","restrictions":[{"restrictionId":"A7406-CLOSURE","roomId":"A7406","kind":"closure","startAt":"2027-01-11T03:30:00Z","endAt":"2027-01-11T06:30:00Z","unavailableFacilities":[],"usableComputers":null,"reason":"Emergency maintenance"}]}
```

Each read derives a content hash from the same logical publication. Changing just the end time to 07:00 UTC changed the prefix from `7297f49d` to `fe46f3cd`. A mixed pair returns 409 STALE_FACILITIES. Reload both resources together. Timetable revision is checked independently.

## Two clean rounds and failure cases

The CLI sends POST /operations/disruptions as a test reporter with type `room_maintenance`, room A7406, the closure interval, Emergency maintenance and the overlapping ID derived from the dated fixture. Operations stores the disruption. The harness verifies the stored fields. Mock synchronization takes revision 0 to 1. An operator starts the investigation. The manual recommendation uses the assessed moves. Only an authenticated administrator can approve and apply. The test student received 403 and a missing credential received 401.

| Clean round | Initial assignment | Rank and assessed proposal | Approval | Fresh rejection | Fresh approval after rejection |
|---|---|---|---|---|---|
| 1 | A7406 | 1 · A11201 · 12 | 1 move, 3 notices | 0 moves, 0 notices | 1 move, 3 notices |
| 2 | A7406 | 1 · A11201 · 12 | 1 move, 3 notices | 0 moves, 0 notices | 1 move, 3 notices |

Both rounds produced `candidate-b244c3dae3992ddfed81b801` and identical proposals. The copied target moved to A11201 at its original time. OUTAGE_AFTER stayed in A7406. Rejection kept both in A7406. The synthetic official and reference baselines compared equal before and after. No official store was opened.

GET /operations/notifications returned three delivered `in_app` entries for the approved case with template `SIMULATED_RECOVERY_APPLIED` and the correct move. Recipients were LECTURER_TARGET, outage-reporter and G1-demo. The last is hardcoded by Operations. Replay retained the decision and notification IDs. This verifies the API in memory. The dev admin browser was checked separately. Delivery to actual student accounts remains unverified. No email or SMS was sent.

| Exercise | Observation |
|---|---|
| Boundaries | 08:00–09:00, 12:00–13:00 and 14:00–15:00 eligible. Overlaps at either edge blocked. |
| Lab or missing capacity | 20 working computers fail a requirement of 21. Null seats exclude the room and increase the missing-facts count. |
| Authentication and coverage | Both endpoints reject absent/wrong credentials with 401. Unverified coverage or a disconnected Facilities peer yields 503. |
| No match versus outage | A complete empty search has no candidates. Disconnecting Allocation yields gateway 502 ALLOCATION_UNAVAILABLE. |
| Staleness or invalid plan | Revision 2 rejects a revision 1 request with 409. A negative peer assessment yields no validated candidates. Stale decisions and rejected apply attempts fail. |
| Agent failure | Injected 503 AGENT_UNAVAILABLE leaves the case investigating with no move. Explicit no-solution has no applicable plan. Real provider behavior is blocked. |

### Verification log

| Scope | Observed |
|---|---|
| Platform Maven / Spring | 11 passed. Context and existing controller/service tests only. |
| Current Facilities / Allocation / Operations Node suites | 11 / 442 / 72 passed. Includes CRUD safeguards, dependency and Agent client checks. |
| Selected Facilities source | 2 publication tests passed from an isolated Git archive at 69f25d2. |
| Local MongoDB | 1 integration test passed with MongoDB 7.0.24. Create, read, update, delete, blocked referenced deletion and publication to Allocation were exercised. |
| React unit and build | 17 passed. TypeScript and Vite build succeeded. |
| Outage integration | 4 Node tests passed. Two clean CLI rounds, including 12 focused Facilities checks. |
| Existing Playwright | 167 passed, 5 skipped. Four require imported live Platform data and one proxy check is desktop-only. |
| Focused Playwright | 10 Facilities checks (also in the main suite), 10 Allocation process checks using authenticated contract peers. |
| Outage browser | Chrome passed search, review, report, rejection, approval, copied application, notification display, unrelated report rejection and gateway disconnection. |
| Manual review | Checked the screenshot, report, local catalogue, stop and restart. No manual signed-in full-stack acceptance. |

The full team workflow remains blocked. The separate optional MongoDB test uses the current CRUD app, the existing reference fixture and the selected publication source. It launches its own standalone server and verifies the temporary data directory and server PID before writing to facilities_test_room_outage. The CRUD records and synthetic publication are separate. This does not establish automatic publication from directory edits. The test closes its own process and removes its temporary directory.

```powershell
# Uses the project's cached Windows binary or mongod on PATH.
# Optionally set FACILITIES_TEST_MONGOD to the absolute path of a local mongod executable.
node --test tools/room-outage/mongo-check.cjs
```

### Repeat verification and troubleshoot

Use a JDK supporting release 21 and Maven. On the verification machine Node was 25.2.1 and Java was 23.0.1. The checked-in Windows wrapper is empty. Maven 3.10.0 from the local wrapper cache worked after downloading missing dependencies. The isolated Spring settings below bypass normal configuration imports and restrict MongoDB to an unused loopback test address.

```powershell
$mvn = (Get-Command mvn.cmd -ErrorAction SilentlyContinue).Source
if (!$mvn) { $mvn = (Get-ChildItem "$HOME/.m2/wrapper/dists/apache-maven-3.10.0" -Recurse -Filter mvn.cmd | Select-Object -First 1).FullName }
& $mvn -f services/platform-service/pom.xml "-Dspring.config.location=optional:classpath:/outage-isolated.properties" "-Dspring.mongodb.uri=mongodb://127.0.0.1:27991/room_outage_platform_test" "-Dspring.mongodb.database=room_outage_platform_test" "-Dunischedule.local-services.enabled=false" test
npm.cmd --prefix services/facilities-service test
npm.cmd --prefix services/allocation-service test
npm.cmd --prefix services/operations-service test
# Use a fresh PowerShell window for these process-only browser settings
$env:FRONTEND_ENV_FILE = 'NUL'
$env:PLATFORM_API_URL = 'http://127.0.0.1:45999'
$env:FACILITIES_API_URL = $env:PLATFORM_API_URL
$env:OPERATIONS_API_URL = $env:PLATFORM_API_URL
Remove-Item Env:LIVE_PLATFORM -ErrorAction SilentlyContinue
npm.cmd --prefix apps/react-web test
npm.cmd --prefix apps/react-web run build
npm.cmd --prefix apps/react-web run test:facilities-browser
npm.cmd --prefix apps/react-web run test:e2e
npm.cmd --prefix apps/react-web run test:e2e:allocation-live
```

Use a clean frontend environment for the general browser suite. Leave 3300 and 4301 free and the 45999 placeholder unused. The isolated demo itself needs none of those ports. If both preview ports are occupied, close only your own instance. If a module is missing, repeat the corresponding locked install. If the Facilities ref has moved, reproduce the recorded CLI run with `npm.cmd run demo:room-outage -- --facilities-ref 69f25d2`. Use `--require-complete` to signal blocked acceptance with exit code 2. Never solve a 401 by disabling authentication or a 503 by assuming an empty closure list.

## Member 3 viva and handoff

Demonstrate the two authenticated reads, the matching version, exclusion reasons and the unchanged noon session. Explain that the Member 3 integration work extends the synthetic fixture, connects the existing publication source to Allocation over HTTP, checks failure cases and records evidence. Credit the other owners for their algorithms, APIs and decision logic.

React sends directory requests to the Node gateway at /api/facilities. The gateway forwards to Facilities using FACILITIES_API_URL. Express uses the Mongoose database connection and the facilities collection. GET lists or reads an ID. POST creates, PUT updates and DELETE checks references before removal. Local editing requires development mode, FACILITIES_EDIT_ENABLED, a loopback FACILITIES_MONGODB_URI and a facilities_test_* FACILITIES_DB. The separate launcher configures the reference fixture. Shared writes risk corrupting records and bypassing another service's checks.

### Ten likely questions

1. **What did you add?** A repeatable Facilities-to-Allocation outage test and isolated browser preview with evidence.
2. **How does a room keep its identity?** A published platformRoomId maps the display code to a stable ID. CRUD uses its own document identity.
3. **How are facts represented?** Verified capacity, equipment and working computers become seats, features and usableComputers. Building feeds scoring.
4. **Why omit A7 309?** Neither seats nor availability are confirmed. A guessed value could make an unsafe booking.
5. **How does maintenance work?** A closure blocks overlapping intervals. A session beginning exactly at reopening is allowed.
6. **Why match versions?** The separate reads could straddle an update. Rejecting the mixed pair prevents scoring against obsolete restrictions.
7. **Who chooses A11 201?** Allocation filters and scores. Facilities supplies facts. It is the sole fit in this fixture.
8. **What happens when a provider fails?** The search reports a dependency error. Operators cannot infer that rooms are free.
9. **Can approval change the official timetable?** The harness only changes copied assignments and verifies immutable baselines. A repeated approval still produces one move.
10. **What remains for production?** Verified publication, shared authorization, dated Platform validation and application, an actual Agent, durable Operations reconciliation and recipient mapping.

For the joint viva, Member 1 should demonstrate authoritative revision and validation evidence and grounded Agent calls when available. Member 2 should explain ranking and relocation. Member 3 should walk through room identity, missing facts and coverage. Member 4 should show the decision audit, deduplication and recipient mapping. See [team ownership](01-team-ownership.md).
