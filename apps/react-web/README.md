# UniSchedule AI React frontend

React 19 + Vite + TypeScript + React Router, with the original page styles and feature components. This framework migration keeps the university demonstration focused on functional components, props, state, effects, events, controlled inputs, list rendering and Fetch, without a state management framework.

## Install and run

For a checked, one-command Allocation demonstration and troubleshooting, use [Run Allocation on your computer](../../docs/allocation-setup.md). The demo starts the frontend, gateway and Allocation together without requiring MongoDB or Platform.

From the repository root, in PowerShell:

```powershell
npm.cmd ci --prefix apps/react-web
if (-not (Test-Path apps/react-web/.env)) { Copy-Item apps/react-web/.env.example apps/react-web/.env }
npm.cmd run dev --prefix apps/react-web
```

Open http://127.0.0.1:3000. Development runs Vite on 3000 and a private API gateway on 3100. To select another frontend port: `npm.cmd run dev --prefix apps/react-web -- --port 3400`. Both ports must be free. Set `GATEWAY_PORT` in the frontend environment file to move the gateway.

Start only the services needed by your page, in separate terminals:

```powershell
# Reference timetables and simulations; requires Java 21+ and MongoDB.
cd services/platform-service
mvn.cmd spring-boot:run
```

Use installed Maven: the repository's Windows `mvnw.cmd` wrapper file is empty. The Platform service reads the repository root `.env`; configure `MONGODB_URI` and optionally `PLATFORM_DB` there. It runs on **8081**. To use local MongoDB, run `docker compose up -d mongodb` from the repository root. Reference timetable pages need already imported reference data; the migration never inserts invented timetable records.

```powershell
# Allocation explorer, comparison and analytics.
npm.cmd ci --prefix services/allocation-service
npm.cmd start --prefix services/allocation-service

# Facilities room directory.
npm.cmd ci --prefix services/facilities-service
npm.cmd start --prefix services/facilities-service
```

Facilities reads rooms from the existing MongoDB collection through the gateway. The normal Atlas directory on port 3000 is read-only. Registration, editing and fixture-guarded deletion are available only through the explicitly opted-in isolated local CRUD demo, also on port 3000 in a separate run. From the repository root run `npm.cmd run dev:facilities-crud` after stopping the normal site. Stop it with `npm.cmd run stop:facilities-crud`. See [normal directory](../../services/facilities-service/README.md#normal-directory-atlas-read-only) and [isolated CRUD demo](../../services/facilities-service/README.md#isolated-local-crud-demo-synthetic-records-only). Operations and Python AI currently have documentation only; there is no executable startup command for them.

## Source structure and routes

- `src/main.tsx`: React root and BrowserRouter.
- `src/App.tsx`: explicit routes, page titles and not-found view.
- `src/pages/Dashboard`: `/`, including lecturer directory/timetables and room/day lookup.
- `src/pages/DegreeTimetables`: `/degree-timetables`, weekly/list views and provisional programme/module classification.
- `src/pages/Simulations`: `/simulations`, scenario creation, moves, undo, preview and conflict reports.
- `src/pages/Facilities`: `/facilities`, directory, filters, details and request states.
- `src/pages/Allocation`: `/allocation`, `/allocation/compare`, `/allocation/analytics`, `/allocation/results` and `/allocation/results/:runId`; feature-owned components, validators and CSS Modules. The home dashboard includes its Allocation overview and navigation.
- `src/components/SessionCard.tsx`: reusable lecturer and room session display using a typed `session` prop.
- `src/types`, `src/lib`, `src/styles`: shared data types, directory adapter and original CSS.
- `server`: independent browser-facing API gateway and production static server.

Empty planned route folders in the source application were not implemented pages. No placeholder login, imports, operations or AI screens have been invented.

## Backend requests and configuration

The browser uses native Fetch and same-origin URLs. `/platform-api/*` reaches Platform `/api/*`. `/allocation/api/*` reaches the guarded Allocation gateway. `/api/facilities` and `/api/facilities/:id` reach Facilities list/detail reads and guarded local create, update and delete operations. Vite's development proxies target the Node gateway; production uses that gateway directly, so production never depends on Vite's development proxies. No MongoDB access or private connection variables are bundled in the browser.

Copy `.env.example` within this folder. `PLATFORM_API_URL`, `ALLOCATION_API_URL`, `ALLOCATION_API_TIMEOUT_MS`, `FACILITIES_API_URL`, `FACILITIES_EDIT_ENABLED`, `PORT`, `HOST` and `GATEWAY_PORT` are server configuration. Environment variables already set in the process take precedence. Do not use `VITE_` for passwords, private tokens or service secrets. The shared root environment is deliberately not loaded into the frontend process.

Allocation preserves its original operation allowlist, ID/query validation, local HTTP or HTTPS origin restriction, 100 KiB request and 16 MiB response bounds, JSON checks, 1?30 second whole-request deadline, redirect rejection, trace/storage headers and safe stored-result link rewriting. It does not forward browser credentials to Allocation: the shared authenticated gateway contract remains unimplemented, as before migration. Platform preserves authorization and cookies for its existing security handling. This migration adds no login or approval bypass.

Allocation uses its configured data source, with fixture mode as the existing service default. The browser never fabricates results. Analytics requires the Allocation service's separately configured persistence. Live Allocation integration still depends on the contracts documented in `services/allocation-service/LIVE-INTEGRATION.md`. Service failures remain visible per page without blocking unrelated services.

The Allocation page separately shows **Imported Platform records**, obtained through the allowlisted read-only `/allocation/api/reference-sessions` route. Start Platform and Allocation to view existing imported sessions. Configure the reference origin and optional service token in the Allocation process, as described in [the connection guide](../../services/allocation-service/LIVE-INTEGRATION.md#imported-reference-records). These historical weekly records display source provenance and missing requirements; they do not become live search scenarios. Counts come from Platform. Unknown requirements stay unknown, and room search for imported records remains unavailable until verified requirements and room data exist.

The home dashboard reads Allocation's scenario catalogue and seven UTC dates of recorded analytics independently. Each panel has its own loading, retry and unavailable states; a failed service never becomes a zero count. Platform directory, reference sessions and totals can also fail independently. Saved search links open `/allocation/results/:runId`, a readable historical record of moves, costs, reasons or errors. `/allocation/results` accepts an explicit run ID because no history-list API exists. Reading a saved assessment does not renew its validity or apply its moves.

## Production deployment

```powershell
npm.cmd run build --prefix apps/react-web
npm.cmd start --prefix apps/react-web
```

The production Node process serves `dist/`, the API gateway and HTML fallback for nested React routes. Refreshing `/allocation/compare` therefore works. Missing static assets return 404. Deploy the frontend folder plus `dist/`, `server/`, package files and runtime dependencies; this small gateway uses `tsx` at runtime. Bind `HOST=0.0.0.0` only when required by the deployment. Put HTTPS and your site's access controls at the reverse proxy, using the same public origin for static pages and API routes. Do not expose backend services directly or enable wildcard CORS to work around a deployment problem. If hosting static files separately, route both API prefixes to this gateway and other page paths to `index.html`.

## Checks

```powershell
npm.cmd run typecheck --prefix apps/react-web
npm.cmd run build --prefix apps/react-web
npm.cmd test --prefix apps/react-web
npm.cmd ci --prefix services/allocation-service
npm.cmd run test:e2e --prefix apps/react-web
```

Browser tests use installed Chrome, build the production app on 3300 and own a real fixture-backed Allocation server on 4301. Those ports must be free. Set `PLAYWRIGHT_CHANNEL=chromium` after installing Playwright Chromium if Chrome is unavailable. Existing Allocation tests were retained, including cancellation, source-mode consistency, evidence expiry, ranking, comparison, analytics errors and bounded request streaming. Explicitly intercepted contracts are test data only, not live integration claims.

The browser-test backend uses its own loopback Platform reference peer with an empty catalogue. Imported-record UI cases intercept illustrative rows explicitly. These tests do not read private Atlas data or depend on the developer's running Platform service.

To also run the real imported Platform filters and simulation lifecycle checks:

```powershell
$env:LIVE_PLATFORM='1'
npm.cmd run test:e2e --prefix apps/react-web
Remove-Item Env:LIVE_PLATFORM
```

These checks create and delete only their own simulation scenario and compare reference records before/after. They never edit official reference sessions. Local screenshots, traces and reports are ignored because imported records can be private.

## Migration verification (8 December 2026)

- Locked frontend install, TypeScript and production build passed; frontend audit reported zero vulnerabilities.
- Both original Facilities unit tests passed.
- The earlier full run with `LIVE_PLATFORM=1` passed 89 browser tests. Fresh verification passed 85 tests with five skips while Platform was offline; after starting Platform, all four live desktop/mobile tests passed separately. The remaining skip is the viewport-independent streaming check, which passed on desktop.
- Real Platform lecturer/room/degree browsing and simulation create/move/conflict/undo were checked. Test scenarios were cleaned up and reference records were unchanged.
- Independent Allocation tests: 403 passed. Facilities backend tests: six passed. No backend source code was changed.
- All seven original page routes were compared at 1440 px and 390 px; initial heading geometry matched. Original CSS was retained, global stylesheet order preserved, and the existing home navigation overflow was fixed. Screenshots remain local in ignored `artifacts/parity/`.
- Shared authentication, Facilities CRUD APIs and the live Allocation peer contracts are pre-existing integration gaps, not claims of completed backend functionality. Database-backed production Allocation analytics was not exercised against a deployed live peer stack.
- The legacy frontend directory, dependencies and build caches are absent from the repository. All seven original routes, extracted session UI, feature styles/data, protected Allocation gateway and all six original test/support files were compared against Git. Original feature behavior and test assertions are retained; changes are routing, required ES module paths, the shared SessionCard extraction and mobile navigation wrapping.
