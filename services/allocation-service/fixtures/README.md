# Allocation acceptance fixtures

These seven datasets are fictional inputs for independent development. Each has explicit dated sessions, physical room facts, constraints and a versioned request. Its `expected` section is hand-written acceptance data; clients do not return it as a generated answer.

| Fixture name | Scenario ID | Hand-written acceptance story |
|---|---|---|
| `single-relocation` | `scenario-relocation-001` | Move S001 to ROOM_C to free HALL_A for S007 |
| `single-swap` | `scenario-swap-001` | S007 starts in undersized ROOM_C; exchange its room with S001 in HALL_A |
| `direct-room` | `scenario-direct-001` | HALL_A is empty and can fit S007 |
| `equipment-failure` | `scenario-equipment-001` | S002 needs 50 computers; LAB_A has 40 working, and LAB_BACKUP has 60 |
| `no-solution` | `scenario-no-solution-001` | ROOM_C is closed; the same relocation is unavailable within the allowed move count |
| `two-displacement` | `scenario-chain-001` | Move S001 to ROOM_C, S003 to ROOM_D and S007 to HALL_A as one three-move proposal |
| `multiple-options` | `scenario-options-001` | Compare empty ROOM_ALT (70 seats) with HALL_A (80 seats) for the 60-student target |

From the allocation-service directory, run `npm.cmd run preview:input -- <fixture-name>`. This prepares validated input with `mode: "fixture"` and `validationStatus: "pending"`; it does not run allocation search or produce candidates. Fixture names are allowlisted, and returned data is copied so a caller cannot alter the stored example. `npm.cmd test` checks all input adapters, normalizers and schemas.

Use `npm.cmd run preview:rooms -- <fixture-name>` for actual local room screening. The report includes sorted eligible room IDs and physical/booking rejection reasons while retaining fixture mode and pending validation. Direct expectations are HALL_A for `direct-room`, LAB_BACKUP for `equipment-failure`, and HALL_A/ROOM_ALT for `multiple-options`; the recovery-only fixtures have no eligible empty room. An empty list does not prove that no relocation or broader recovery exists. No moves or bookings are produced.

`POST /allocation/candidates` generates direct target-only moves, `/allocation/room-swaps` generates single-displacement plans, and `/allocation/multi-step` searches at most two displaced lectures. Use the fixture's `request` as JSON, as shown in the [service API guide](../README.md). Proposals are computed from inputs, never copied from `expected`; they remain fixture/pending and cause no booking changes. `/allocation/score` calculates fixed-policy costs from complete locally checked plans. Authoritative live validation remains unavailable.

In `single-swap`, S007's original room is ROOM_C rather than null. The copied final assignment first removes both originals, then checks S001 in ROOM_C and S007 in HALL_A. This is a literal two-way exchange, unlike freeing a hall for an unassigned target. Each lecture keeps its own time interval and requirements; a zero move allowance prevents either plan. The original relocation fixture and shared samples are unchanged.

## Additional recovery and comparison cases

`two-displacement.json` is `scenario-chain-001`: S007 needs HALL_A, S001 moves to ROOM_C and S003 moves from ROOM_C to ROOM_D. Direct and single-displacement searches find no plan; bounded search returns all three moves with cost 203.5. Every move keeps its own original time and requirements.

`multiple-options.json` is `scenario-options-001`: the unassigned 60-student target can use empty ROOM_ALT (70 seats, cost 1) or HALL_A (80 seats, cost 2). It supports real server ranking and switching copied previews without changing source records.

The original five fixture files and shared sample data are unchanged. New acceptance expectations remain separate from generated algorithm results.

## The relocation example

`single-relocation.json` describes the 60-student example in the [shared workflow](../../../docs/02-end-to-end-workflow.md). All IDs and records are fictional. Room capacities and IDs follow the [shared facilities sample](../../../examples/sample_facilities.json).

| Session | Students | Before | Expected proposal |
|---|---|---|---|
| S001 | 40 | HALL_A (80 seats) | ROOM_C (50 seats) |
| S002 | 60 | LAB_A (70 seats, 65 working computers) | Unchanged |
| S007 | 60 | No assigned room | HALL_A (80 seats) |

All sessions run on **16 November 2026, 09:00-11:00 Asia/Colombo**. ROOM_C is empty but too small for S007. Both sufficiently large rooms are occupied, so a direct allocation cannot work. Moving S001 to ROOM_C frees HALL_A for S007. S002 remains in LAB_A and requires 50 working computers.

This is a **single displacement**: one other existing lecture changes rooms, and the target gains a room. The proposal includes two moves. A two-way swap between already assigned sessions is a different case.

## Data format

This fixture makes the existing [proposed interface](../../../docs/04-service-interfaces.md) concrete for one example. It is not a published HTTP endpoint or proof of team agreement.

- `fixtureVersion` identifies the data format. `mode: "fixture"` distinguishes this data from live service responses.
- `scenarioId` and `scenarioRevision` identify the fictional schedule snapshot; `facilitiesVersion` identifies the fictional room snapshot.
- `sessions` use stable IDs, actual registered-student counts, required facilities and working-computer counts. `roomId: null` means the target is unassigned.
- `rooms` retain the sample's `features` and `usableComputers` names. A room's seat count and working-computer count are separate limits.
- `startAt` and `endAt` are dated ISO timestamps with offsets. Intervals are half-open: `[startAt, endAt)`. Sessions ending exactly when another begins do not overlap.
- `constraints` explicitly disallows time changes and has no lecturer/group unavailability in this example. `restrictions` is empty; the fixture has no closures or equipment outages.
- `request.allowedMoveCount` limits displaced existing sessions, excluding the target. The returned move list still includes the target.
- `expected` contains hand-written acceptance data, not output from an implemented optimizer. The proposal stays `pending`; a fixture check cannot establish authoritative validity.

Restrictions in the other examples use `restrictionId`, `roomId`, `kind`, dated `startAt`/`endAt`, `unavailableFacilities`, nullable `usableComputers` and a reason. A working-computer restriction is an effective count cap, not a number to subtract. In the equipment-failure snapshot, LAB_A already has 40 usable computers after the fault; the room check keeps the effective count at 40. LAB_BACKUP is an additional fictional room, not a change to the shared facilities sample. The no-solution example closes ROOM_C for the full interval. Local direct-room and single-displacement proposals are implemented; whole-plan Platform validation remains pending.

## Reproduce the checks

From `services/allocation-service`, using Node.js with the built-in test runner:

```powershell
node --test src/tests/single-relocation-fixture.test.cjs
```

The checks cover referenced IDs, interval and count consistency, the absence of a direct suitable room, completeness of the expected moves, and room capacity/equipment/occupancy after replaying those moves into a copy. They also check that the original fixture is unchanged and no expected move changes a session's time.

These are fixture integrity checks. They do not run candidate generation, call external services, verify live restrictions or prove an integrated booking boundary. Spring Boot remains responsible for whole-plan validation; Operations handles approval; only Spring Boot applies an approved change to simulation data. Allocation does not own bookings.
