# Run Allocation on your computer

For the shared 11 January 2027 room-closure example and its current integration limits, use the [room-outage guide](room-outage-demo.md). Its repeatable contract check is separate from normal database-connected startup.

Use the current repository code for **both** the frontend and Allocation backend. The React frontend is `apps/react-web`. A `localhost` link points to the computer opening it; another person's running laptop does not provide your local APIs.

## Normal development startup

Install the dependencies once from the repository root:

```powershell
npm.cmd ci --prefix services/allocation-service
npm.cmd ci --prefix services/facilities-service
npm.cmd ci --prefix apps/react-web
```

Start Platform (Java 21+, Maven and working root `.env` database settings required). It starts Allocation and Facilities automatically and stops the processes it owns when Platform shuts down:

```powershell
cd services/platform-service
mvn.cmd spring-boot:run
```

In a second terminal, start only the frontend and its API gateway:

```powershell
cd apps/react-web
npm.cmd run dev
```

Keep both terminals open. Open `http://localhost:3000/allocation`. The frontend gateway defaults to Allocation on port 4001. If you change `ALLOCATION_PORT` in the root `.env`, match `ALLOCATION_API_URL` in `apps/react-web/.env` and restart both terminals.

Stop any previously started standalone Allocation or Facilities terminals with Ctrl+C before restarting Platform. Occupied backend ports cause a clear startup failure; Platform never stops or reuses someone else's process. Backend output appears in the Platform terminal. Missing dependencies, unavailable databases or invalid configuration fail Platform startup and clean up any backends it already started. Operations and Agent have no runnable implementation yet, so they are not launched.

For separately deployed services, set `UNISCHEDULE_LOCAL_SERVICES_ENABLED=false`. Repository discovery supports starting from the repository or Platform directory; for another working directory set `--unischedule.local-services.root=<absolute repository path>`. Node must be on PATH, or set `--unischedule.local-services.node=<absolute node executable>`.

The normal backend still uses whichever search data source you configured (fixture by default); imported Platform records are a separate read-only view. This startup command does not enable live allocation or MongoDB persistence automatically.

## Optional demonstration startup

Install Node.js **22.12 or later**. Open a terminal at the repository root. Save any local work before switching branches. Stop old UniSchedule terminals with **Ctrl+C**, then use the branch containing this fix:

```powershell
git fetch origin
git switch develop
git pull --ff-only origin develop
npm.cmd ci --prefix services/allocation-service
npm.cmd ci --prefix apps/react-web
npm.cmd run dev:allocation -- --demo
```

The demonstration startup fix is already merged into `develop`. Use the issue branch supplied by the reviewer when checking newer Allocation changes before they are merged. Do not reset or discard your work to switch branches.

Keep the startup terminal open. Wait for the **ready** message and open the exact `/allocation` URL it prints. Default ports are website **3000**, frontend gateway **3100**, and Allocation **4001**. The starter checks all three ports and verifies that the website reaches the newly started backend. It does not reuse an old server or stop another application.

If port 3000 belongs to another app, use:

```powershell
npm.cmd run dev:allocation -- --demo --port 3001
```

If the private gateway or Allocation ports are also occupied, stop their old UniSchedule terminals or choose other ports explicitly:

```powershell
npm.cmd run dev:allocation -- --demo --port 3001 --gateway-port 3101 --allocation-port 4005
```

Demo mode uses the real Allocation algorithms with the seven fictional scenarios. It does not load private database settings and needs **no MongoDB, Atlas login, Java, Platform or Facilities service**. It does not save runs or enable stored analytics. Existing environment files are left unchanged. Stop the command with Ctrl+C before pulling updates, then start it again.

## Check the connection

In a second terminal at the repository root:

```powershell
npm.cmd run check:allocation
```

Use the same website and Allocation ports if you changed them:

```powershell
npm.cmd run check:allocation -- --port 3001 --allocation-port 4005
```

The required checks should pass: Allocation health, the direct scenario API, and the website-to-Allocation connection. Missing optional Platform data or run storage is reported separately. A missing reference route is a version/routing problem, not evidence of an empty timetable.

## Show the working module

1. Open `/allocation` and check that the search source says **Fixture data**.
2. Keep **Direct room**, session **S007**, and **Direct room** search type. Select **Find rooms**. The sample proposes **HALL_A** for the 60-student session.
3. Select **Compare options** to see the server-calculated cost and copied before/after room assignments.
4. Try **Single relocation** with **One lecture relocation or swap** and allowance **1**. The result contains both moves together.

These are demonstration recommendations, not changes to real bookings. The imported-record panel is a separate view of historical Platform data. Its absence does not prevent demo searches.

## Enable optional features

For authenticated dated scenarios and verified rooms, follow the [live-input connection guide](../services/allocation-service/LIVE-INTEGRATION.md#select-live-inputs-explicitly), configure the service API URLs/tokens, and run `npm.cmd run dev:allocation -- --live`. This requires the Platform scenario/validation and Facilities allocation contracts; a MongoDB URI and CRUD/reference endpoints alone are insufficient. Live errors never start a fictional demo automatically.

**Imported timetable records:** run Platform using Java 21+ and installed Maven, with the team's existing database settings in the ignored root `.env`. In a separate terminal:

```powershell
cd services/platform-service
mvn.cmd spring-boot:run
```

Platform defaults to port **8081**. The Windows `mvnw.cmd` file is empty, so use installed Maven. An empty database can legitimately return no imported sessions; startup does not invent or import records. Start/check Platform first, then retry the imported records on the Allocation page. Historical weekly rows still need confirmed dated requirements and room facts before they can be used for live allocation.

**Saved results and analytics:** use a running local MongoDB or the team's working private database settings. Stop demo mode. For example, with local MongoDB already running:

```powershell
$env:ALLOCATION_DATA_SOURCE = 'fixture'
$env:ALLOCATION_PERSISTENCE = 'mongodb'
$env:ALLOCATION_MONGODB_URI = 'mongodb://127.0.0.1:27017'
$env:ALLOCATION_DB = 'allocation_db'
npm.cmd run dev:allocation
```

The command without `--demo` loads the Allocation service's normal configuration. If storage cannot connect, startup fails with a message; the demo command remains available without changing those settings. Run a search with storage enabled and follow **View saved run**. Saved results can also be opened by their complete run ID. No history-list endpoint exists. Keep private credentials out of Git and screenshots.

## Understand the errors

| What appears | What to check |
|---|---|
| `Allocation route was not found` for imported records | Update the frontend/gateway and backend, then restart them. An old gateway can reject the new route even while Vite displays the new UI. |
| `The allocation service is unavailable` | Start Allocation, inspect its startup terminal, and make sure the frontend's `ALLOCATION_API_URL` matches the backend port. |
| A web page is returned instead of API data | The configured Allocation URL points at a website or another application. Use the Allocation API origin, normally `http://127.0.0.1:4001`. |
| Platform reference data unavailable | Platform or its database is not ready. Demo searches can still work. |
| Stored analytics/results unavailable | Run storage is disabled or MongoDB is unreachable. Demo mode deliberately leaves storage disabled. |
| Port already in use | Stop the old UniSchedule terminal or select another port; do not stop every Node process on the computer. |

For manual startup, web settings live in `apps/react-web/.env`; backend settings live in the root `.env`. Root web variables are not automatically loaded by the frontend. `npm run dev --prefix apps/react-web` watches frontend server code as well as updating the UI. `npm start --prefix apps/react-web` is production mode and requires a fresh `npm run build --prefix apps/react-web` first. Vite preview alone is not this application's API gateway.
