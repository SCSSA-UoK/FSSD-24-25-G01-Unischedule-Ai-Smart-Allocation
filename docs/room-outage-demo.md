# Dated room-outage demonstration

This guide supports issues [#26](https://github.com/SCSSA-UoK/FSSD-24-25-G01-Unischedule-Ai-Smart-Allocation/issues/26) and [#30](https://github.com/SCSSA-UoK/FSSD-24-25-G01-Unischedule-Ai-Smart-Allocation/issues/30). As checked on **2 January 2027**, a repeatable **synthetic contract demonstration** is available. The complete React-to-AI-to-Platform workflow is not ready for acceptance. Do not describe the test doubles below as completed Platform or AI services.

## Prerequisites and current status

| Item | Current evidence | Remaining work |
|---|---|---|
| Allocation #26 | Existing direct/relocation/scoring/validation adapters; Explorer improvements in [draft PR #35](https://github.com/SCSSA-UoK/FSSD-24-25-G01-Unischedule-Ai-Smart-Allocation/pull/35) | Review/merge and exercise actual Platform endpoints |
| Facilities #24 | [PR #34](https://github.com/SCSSA-UoK/FSSD-24-25-G01-Unischedule-Ai-Smart-Allocation/pull/34), source commit `69f25d2`, passes the actual-source compatibility check | Review/merge; supply verified publication, canonical mappings and complete restriction coverage |
| Platform #25 | Existing weekly `/api/simulations` and reference records | Dated `/api/scenarios`, constraints, whole-plan validation and approved simulation application |
| Shared identity #27 | Operations already verifies its JWT roles | Connect Platform login and the shared service authorization policy |
| Operations #28 | Report/case/decision/audit/notification services, with isolated mock tests | Fresh authoritative revalidation, actual simulation apply/reconciliation, persistence and correct group recipients |
| AI #29 | `services/agent-service` is a skeleton | Real bounded investigation, tool trace and model explanation |

The newer `feature/operations` branch must not be merged wholesale to run this example: the inspected branch also changes newer database/mock safeguards. Coordinate its useful changes with the owner. Missing live APIs must remain visible failures.

## Isolated repeatable check

Use Node.js **22.12 or newer**, Git and the locked dependencies. From the repository root, on the branch containing this guide:

```powershell
git fetch origin
npm.cmd ci --prefix services/allocation-service
npm.cmd ci --prefix services/facilities-service
npm.cmd ci --prefix services/operations-service
npm.cmd run demo:room-outage -- --output .local-run/room-outage-report.json
npm.cmd run test:room-outage
```

The demo runs twice from clean in-memory state. It starts only owned loopback listeners on automatically selected ports and shuts them down after each check. It does not load `.env`, open MongoDB, seed Atlas, import faculty data, send email or leave a running application. No manual database cleanup is required. The JSON report contains only synthetic records, before/after assignments, selected proposals, assertions and source provenance; keep it under the ignored `.local-run` directory.

The Facilities compatibility step reads the selected branch's **tracked source through Git**, runs its actual Express routes with an injected synthetic publication, and uses the real Allocation consumer. It never checks out or merges the branch, starts its database server or substitutes different Facilities source after an error. The default ref is `origin/feature/facilities-allocation-api`. If the agreed implementation moves after review, choose it explicitly:

```powershell
npm.cmd run demo:room-outage -- --facilities-ref origin/develop --output .local-run/room-outage-report.json
```

An absent/incompatible ref or failed assertion exits with status **1**. A successful contract check exits **0**, prints its incomplete status and records `completeWorkflow: false`. A release-style check can require the whole workflow:

```powershell
npm.cmd run demo:room-outage -- --require-complete
```

This currently exits **2**, even when the contract assertions pass, because the real-service prerequisites above are unfinished. Do not remove this distinction just to obtain a green result.

## Synthetic records and expected outcome

**Monday 11 January 2027, Asia/Colombo:** room **A7 406** is closed from **09:00 to 12:00**. The target lecture runs **09:00–11:00**, has **60 students**, requires a **projector** and explicitly requires **0 working computers**.

| Canonical test ID | Display label / facts | Expected result |
|---|---|---|
| `A7406` | A7 406, 80 seats, projector, closed in the dated window | Cannot remain in or move into this room |
| `ROOM45` | Synthetic 45-seat room, projector | Too small for the 60-student target |
| `ROOM70` | Synthetic 70-seat room, projector, available | Direct replacement; score `1` from 10 unused seats × 0.1 |
| `OUTAGE_TARGET` | `LECTURER_TARGET`, `GROUP_TARGET`, initially in `A7406` | Proposed move to `ROOM70`, with original times retained |

`A7406` is an explicit synthetic mapping, not a guess for the university's real room ID. The fixture code keeps canonical IDs separate from display codes containing spaces. Unknown capacities, equipment or coverage must not be filled with made-up defaults.

The relocation variant places a 40-student class in `ROOM70`. Direct search returns no empty suitable room. The existing single-displacement search proposes both moves together: the smaller class to `ROOM45`, then the target to `ROOM70`. A literal swap back into the closed `A7406` would be invalid. In the no-match variant, `ROOM70` is also closed.

## What the regression actually exercises

1. **Allocation:** real HTTP app and authenticated live adapters read explicitly synthetic Platform/Facilities contract peers. They filter physical constraints, rank candidates and bind complete-plan assessment to the scenario and room versions. They never apply moves.
2. **Facilities:** the actual PR #34 source serves its versioned publication through real HTTP. Tests include missing facts/coverage, unauthorized reads, no match and mismatched versions. No real database is involved.
3. **Operations:** a separate process runs the actual HTTP reporting, role checks, decision, audit and notification code with explicit in-memory storage. A manual test-double handoff supplies the assessed Allocation proposal. A separate in-memory Platform application double changes only its copied assignments.
4. **Approval:** duplicate decision/apply requests result in one copied move and one set of notifications. The current test records three recipients: `LECTURER_TARGET`, `outage-reporter`, and the existing hardcoded `G1-demo`. This is not proof of correct real student-group notification mapping.
5. **Rejection:** no copied move or applied notification occurs. Stale decisions are rejected. No solution and provider outage remain different outcomes. The source fixture's reference and official baseline copies remain unchanged.

The test explanation explicitly says it is a manual contract handoff, not AI-generated. The simulated application is an owned test double, not Spring Boot's missing apply handler. In-memory checks do not prove restart durability, real login integration, fresh Platform revalidation or deployed peer readiness.

The closed original room is omitted from Allocation's destination-room list. The regression separately checks its `ROOM_CLOSED` reason with the actual room-check algorithm; do not expect it to appear as a candidate destination.

## Full-team startup and manual acceptance

This sequence is a handoff for when the missing implementations are available; it is not a claim that these steps currently work together. Use a separately configured disposable test environment, never the shared Atlas configuration, for new synthetic records.

| Order | Component | Usual port | Responsibility |
|---|---|---|---|
| 1 | Disposable test storage and verified synthetic inputs | Team-selected local MongoDB | Each service owns its own database and cleanup |
| 2 | Platform | 8081 | Dated simulation, revision, constraints, validation and atomic approved application |
| 3 | Facilities | 4002 | Verified rooms/restrictions and matching version |
| 4 | Allocation | 4001 | Search, scoring and assessment; no timetable application |
| 5 | Operations | 4003 | Report, human decision, application receipt, audit and notifications |
| 6 | Agent | 8000 | Bounded investigation and explanation; no approval or apply permission |
| 7 | React/gateway | 3000 | Present actual responses and explicit failures |

Platform's current local launcher already starts Allocation and Facilities. Disable that launcher when running them separately, and avoid double-starting occupied ports. See [local setup](allocation-setup.md). Use server-only service credentials; never put them in `VITE_` variables, screenshots or this guide. Shared user authorization is separate from service credentials.

After #25/#27/#28/#29 and the relevant PRs are ready:

1. Create the dated synthetic simulation and publish the verified test rooms/closure through owner-approved setup. Record the initial scenario revision, Facilities version and reference/official baseline snapshots.
2. Sign in as an authorized reporter/operator, submit the closure, inspect the affected sessions and synchronize its constraint. The affected lecture must be identified from a real dated snapshot, not a fabricated room-code match.
3. Start the real Agent investigation. Show actual API tool calls, exclusions, ranking, whole-plan validation and the model's explanation. No valid room must request manual review.
4. As administrator, inspect before/after simulation preview and approve one complete validated plan. Recheck current revisions. Repeating the same decision/application key must produce the same receipt, one simulated change and no duplicate notifications.
5. Reset only the owned synthetic scenario, then reject the proposal. Confirm no simulated application. Exercise a changed revision and a stopped provider; errors must be visible without demo fallback.
6. Compare official and reference snapshots before/after. Remove only owned test scenarios, publications and records through the owning service. Never clear/reseed the shared database.

One real report request to practise once the Platform scenario is available:

```http
POST /operations/disruptions
Authorization: Bearer <issued test user token>
Content-Type: application/json

{
  "type": "room_maintenance",
  "scenarioId": "room-outage-2027-01-11-direct",
  "scenarioRevision": 1,
  "affectedSessionIds": ["OUTAGE_TARGET"],
  "roomId": "A7406",
  "startAt": "2027-01-11T09:00:00+05:30",
  "endAt": "2027-01-11T12:00:00+05:30",
  "priority": "high",
  "description": "Synthetic A7 406 closure for the isolated room-outage demonstration."
}
```

The revision must be read from that actual scenario, not copied blindly from this example. Operations' current mock constraint registration increments its revision. The contract runner therefore starts its mock report at revision 0 and verifies the registered case matches Allocation's revision 1.

## Recorded verification on 2 January 2027

| Check | Actual result |
|---|---|
| `npm.cmd test --prefix services/facilities-service` | 11 passed on the develop-based working branch |
| Actual Facilities PR #34 source with Allocation consumer | 8 checks passed, source `69f25d2`, no database connection |
| `npm.cmd test --prefix services/allocation-service` | 422 passed on the develop-based working branch |
| `npm.cmd test --prefix services/operations-service` | 72 passed, including Agent-plan provider-failure regressions |
| `npm.cmd run test:room-outage` | 3 passed; includes two clean Allocation and Operations rounds and output-path protection |
| `npm.cmd run demo:room-outage -- --output .local-run/room-outage-report.json` | Contract assertions passed twice; full real-service acceptance remains blocked |
| React typecheck / production build | Passed, including a separate isolated build for the browser check |
| Operations browser regression | 12 passed, six cases at desktop/mobile widths, all Operations replies intercepted |
| `mvn -f services/platform-service/pom.xml test` | Could not run: Maven is not on PATH; Windows `mvnw.cmd` is empty. Java 25 is present; project targets Java 21. No Platform test pass is claimed. |

The browser cases are in `apps/react-web/tests/operations-connection.spec.ts`; after installing web dependencies, the existing Playwright configuration can run them with `npm.cmd run test:e2e --prefix apps/react-web -- operations-connection.spec.ts`. They show the actual January date/revision payload, invalid-interval rejection, loading, empty results, retry, no fictional fallback and stale approval removal. The report form requires explicit scenario/session IDs, revision and dates; it does not invent a live scenario or choose its revision. The recorded isolated run used a temporary config with `envDir:false` and disabled dotenv; it did not read private environment files or call team services. Normal build scripts retain their existing environment behavior.

The [Operations outage screenshot](evidence/operations-provider-unavailable.png) is generated from the isolated browser test. It shows the unavailable state with no substituted cases or invented report totals; it is not a deployed-service screenshot.

For the missing Platform check, install Maven and run the listed test command using an isolated local MongoDB URI, empty Spring config imports and disabled local service launching. Existing HTTP contract checks are useful boundary verification, but are not equivalent to Spring/JUnit tests or a real Platform application.

With disposable local MongoDB already running, use explicit test configuration rather than the shared environment file:

```powershell
mvn.cmd -f services/platform-service/pom.xml "-Dspring.config.import=" "-Dspring.mongodb.uri=mongodb://127.0.0.1:27017/room_outage_platform_test" "-Dspring.mongodb.database=room_outage_platform_test" "-Dunischedule.local-services.enabled=false" test
```

## Brief viva handoff

| Member | Code and one request to explain | Failure case | Still incomplete |
|---|---|---|---|
| Nadula — Platform/AI | `simulation/`, scenario adapters and Agent skeleton; explain `POST /api/scenarios/{id}/validate` as the required complete-plan contract | Changed revision, occupied room, unavailable model | #25, shared identity #27, real Agent #29; existing weekly preview is not dated approval |
| Thimira — Allocation | `prepare-allocation-input`, room checks, direct/relocation search and scoring; demonstrate `POST /allocation/candidates` then `/allocation/score` | 45 seats fail capacity; closure excludes A7 406; provider outage is not no match | Actual Platform integration and review/merge of #35; Allocation never applies a timetable move |
| Buddhika — Facilities | Versioned publication and room-ID mapping; demonstrate `GET /facilities/rooms` and `/facilities/restrictions` with server-side authorization | Unknown facts/coverage or mismatched versions | Review/merge #34 and verified publication/mapping for real records |
| Bhanuka — Operations | Case lifecycle, decisions, audit and notifications; demonstrate `POST /operations/cases/{id}/decision` | Student denied, stale proposal, replayed decision, Agent plans unavailable | Actual approved Platform apply/reconciliation, fresh revalidation, persistence and recipient mapping in #28 |

Trace ownership in this order: React report → Operations case → Platform constraint → Agent investigation → Facilities facts and Allocation search/score → Platform assessment → administrator decision → Platform simulation application → Operations audit/notification. The automatic contract run replaces the missing services explicitly; the final team viva must identify which steps are real and which remain test doubles.
