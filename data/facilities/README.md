# Faculty of Science directory

`faculty-science-rooms.json` contains the 15 University of Kelaniya rooms supplied in the directory update brief. It records full official codes, buildings, display names, confirmed types, explicitly identified floors, and the supplied use notes. Past use does not establish a permanent room type. Unverified capacities, equipment and live availability are not inferred. The disputed A8 602/603 auditorium and labs without matched official codes are excluded.

## Page source and editing

The `/facilities` page reads the existing MongoDB `facilities` collection through the React gateway and Facilities service. The normal Atlas directory is read-only. Synthetic CRUD is available only in the explicitly configured [isolated local test database](../../services/facilities-service/README.md#isolated-local-crud-demo-synthetic-records-only), with deletion guarded by a synthetic reference fixture.

New directory records have `capacity: null`, `status: "Unknown"`, and an empty equipment list. Unknown types are `null`. Unknown floors remain blank. The UI displays explicit unconfirmed labels. No production allocation logic consumes this directory; its capacity helper rejects unknown capacities for minimum-seat requests.

## Load the directory into the isolated local demo

Start the isolated Facilities CRUD demo and keep its MongoDB running on port 27018. From the repository root in PowerShell, run the local-only seed with the explicit test database name. For the existing reused demo:

```powershell
npm.cmd run seed:faculty:local --prefix services/facilities-service -- facilities_test_edit_manual
```

For a fresh demo started with `npm.cmd run dev:facilities-crud`, use `facilities_test_crud_manual` instead. Open or refresh `http://127.0.0.1:3000/facilities` to see the records through the live API.

This command connects only to the standalone loopback MongoDB at 127.0.0.1:27018 and requires a `facilities_test_*` name. It does not load the root `.env` or use its Atlas connection.

The seed uses `$setOnInsert` for missing rooms. It recognizes stable MongoDB and directory IDs, the original room code and its normalized code. Repeating the command preserves existing records, including edited codes, notes, statuses and capacities. New directory rooms have deterministic `faculty-science:<code>` string IDs, directory IDs equal to the original code, unknown capacity (`null`), and the supplied notes. A second run on a complete directory reports `0 inserted; 15 official rooms present`.

Existing synthetic rooms and original demo-code records remain. The seed never clears a collection, removes rooms, or changes booking references.

## Checks

```powershell
npm --prefix .\services\facilities-service test
Push-Location .\apps\react-web
node node_modules/typescript/bin/tsc --noEmit
node --test tests/facilities.test.cjs
npm run build
Pop-Location
```

The automated checks cover the room counts, search normalization, unknown capacity, and repeat seeding while preserving admin edits and existing references. Browser checks cover building totals (A7 3, A8 1, A11 4, B1 7), both 303 rooms, Physics, full-code search with spaces/hyphens, notes, and view details, disabled writes, loading, empty and retry states.
