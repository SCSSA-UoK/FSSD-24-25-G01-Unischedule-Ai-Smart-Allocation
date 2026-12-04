# Next.js web app

The shared Next.js App Router application contains the reference timetable explorer at `/`, facilities at `/facilities`, and allocation pages at `/allocation`, `/allocation/compare` and `/allocation/analytics`. Login and the shared authenticated gateway are not implemented yet.

Each member develops feature-specific pages and components in the assigned folders.

- Member 1: `(dashboard)/timetable`, `(dashboard)/imports`, `(dashboard)/scenarios`, `(dashboard)/ai-investigations`
- Member 2: `(dashboard)/allocation`
- Member 3: `(dashboard)/facilities`
- Member 4: `(dashboard)/operations`

Shared components and API clients go under `src/components/` and `src/lib/`.

## Allocation explorer

The allocation page loads its scenario catalog and session requirements from the allocation service. Enrollment, required equipment, working computers, original time, current room and source versions are read-only backend facts. The page supports direct search, single-displacement recovery and bounded search involving at most two other lectures; it submits only the supported versioned request fields and search limits.

Results show every proposed move, pending validation, original-assignment room checks and rejection reasons. Empty completed searches and truncated searches have different messages. A relocation may legitimately use a room shown as occupied in the original room checks. Inputs clear earlier results, and cancellation plus request guards prevent late responses or duplicate submissions from presenting the wrong result. Failed requests show an error and available trace reference; there is no fixture-answer fallback in the browser.

Fixture data remains the default. When Allocation is configured with the [live connection contract](../../services/allocation-service/LIVE-INTEGRATION.md), the pages preserve that source label and reject changes of mode between catalog, details, search and comparison. Source versions and server-calculated scores are rechecked; an untrusted temporary browser draft never establishes validity. Whole-plan assessment displays evidence separately from local scoring and cannot approve or apply bookings. Analytics reads bounded stored history and separates fixture, live and unknown-source records. The current peer branches do not yet implement the required live contract; rendering tests with intercepted responses are not a deployed team demonstration. See the [module handover](../../services/allocation-service/HANDOVER.md).

### Local setup

Install each application's locked dependencies. Start the allocation service in one terminal:

```powershell
cd services/allocation-service
npm.cmd ci
npm.cmd start
```

In another terminal, start this web app:

```powershell
cd apps/web
npm.cmd ci
npm.cmd run dev
```

Open `http://localhost:3000/allocation`. The default allocation service is `http://127.0.0.1:4001`. Its optional MongoDB persistence is configured separately in the [allocation service guide](../../services/allocation-service/README.md); UI searches work with storage disabled.

### Allocation connection

The feature-owned Next.js route at `/allocation/api/[...path]` forwards only scenario reads, stored-run lookup, bounded analytics and direct/single/bounded search, scoring and guarded validation operations to the allocation service. This keeps browser requests on the web origin without changing the existing `/platform-api` rewrite or shared navigation. The handler awaits route parameters using the [Next.js route-handler convention](https://nextjs.org/docs/app/api-reference/file-conventions/route).

| Server variable | Default | Meaning |
|---|---|---|
| `ALLOCATION_API_URL` | `http://127.0.0.1:4001` | Fixed allocation origin; HTTPS or local loopback HTTP, with no subpath, user information, query or fragment |
| `ALLOCATION_API_TIMEOUT_MS` | `20000` | Whole proxy deadline, 1000-30000 ms, including streamed request and response bodies |

Set these in the web process environment or its local environment file, then restart Next.js. Do not use `NEXT_PUBLIC_` for service connection configuration. Requests cannot select a different upstream URL. Browser cookies and authorization headers are not forwarded; a shared authentication contract still needs team agreement. The proxy bounds request bodies to 100 KiB and upstream JSON to 16 MiB, rejects redirects, preserves relevant trace/storage headers and rewrites confirmed storage links to the supported same-origin lookup route.

### Verification

Run `npm.cmd run build` for production compilation and TypeScript checks. Run `npm.cmd run test:e2e` for desktop/mobile browser checks. The browser suite uses installed Google Chrome by default; set `PLAYWRIGHT_CHANNEL` to another supported installed [Playwright browser channel](https://playwright.dev/docs/api/class-testoptions#test-options-channel) if needed.

The browser tests start their own allocation backend on port 4301 with fixture data and persistence disabled, then build and start the production Next.js application on port 3300. These ports must be free; existing servers are not reused. Production testing avoids including development compilation in proxy timing checks. The backend uses an explicitly missing environment-file path and does not load private root configuration or access Atlas. Core searches call the actual allocation API; error, truncation and race cases use clearly scoped response interception. Reports, traces and screenshots remain under ignored test-output folders.
