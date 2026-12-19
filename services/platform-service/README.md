# platform-service

**Owner:** Member 1  
**Stack:** Java / Spring Boot / Spring Security / Spring Data MongoDB

Run `mvn.cmd spring-boot:run` here with Java 21+ and Maven. Platform starts the implemented Allocation and Facilities Node backends automatically. Install their dependencies first from the repository root:

```powershell
npm.cmd ci --prefix services/allocation-service
npm.cmd ci --prefix services/facilities-service
```

Keep database settings in the root `.env`. Backend output is shown in this terminal; stopping Platform stops its child backends. Stop old standalone backend terminals before starting Platform. A backend startup failure also fails Platform startup and cleans up already started children.

Start the frontend separately with `npm.cmd run dev` in `apps/react-web`. Operations and Agent are still skeletons and are not launched. Set `UNISCHEDULE_LOCAL_SERVICES_ENABLED=false` when deploying services separately. Spring context tests should set `unischedule.local-services.enabled=false` to avoid launching local backends.

See `../../docs/01-team-ownership.md` and `../../docs/04-service-interfaces.md` for responsibilities and APIs.
