# Faculty of Science directory

`faculty-science-rooms.json` contains the 15 University of Kelaniya rooms supplied in the directory update brief. It records full official codes, buildings, display names, confirmed types, explicitly identified floors, and the supplied use notes. Past use does not establish a permanent room type. Unverified capacities, equipment and live availability are not inferred. The disputed A8 602/603 auditorium and labs without matched official codes are excluded.

## Page source and editing

The `/facilities` page reads the existing MongoDB `facilities` collection through the React gateway and Facilities service. Registration, editing and deletion are disabled for this listing-only step.

New directory records have `capacity: null`, `status: "Unknown"`, and an empty equipment list. Unknown types are `null`. Unknown floors remain blank. The UI displays explicit unconfirmed labels. No production allocation logic consumes this directory; its capacity helper rejects unknown capacities for minimum-seat requests.

## MongoDB seed

From the repository root in PowerShell, using the existing ignored root `.env`:

```powershell
npm --prefix .\services\facilities-service run seed:faculty
npm --prefix .\services\facilities-service run seed:faculty
npm --prefix .\services\facilities-service start
# In a separate terminal:
npm --prefix .\apps\react-web run dev
```

Open `http://localhost:3000/facilities`. The frontend requires the Facilities backend to show this directory.

The seed uses the existing Mongoose connection and ping, selects `FACILITIES_DB`, and upserts the `facilities` collection by full room code with `$setOnInsert`. Deterministic inserted identifiers prevent concurrent duplicate inserts. A second successful run reports `0 inserted; 15 official rooms present`. Existing official-code documents, admin edits, statuses, capacities, user rooms and identifiers are preserved.

The original nine demos existed only in frontend source. If matching codes are found in MongoDB, the seed reports their count and preserves them for reference/booking review. It never clears a collection, deletes a pre-existing room, or transfers a booking to a real room. There is no existing room/booking model from which to establish safe deletion of such documents.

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
