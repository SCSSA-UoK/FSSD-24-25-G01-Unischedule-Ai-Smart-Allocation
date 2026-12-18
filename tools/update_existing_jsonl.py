#!/usr/bin/env python3
"""UniSchedule AI: update EXISTING data/*.jsonl, optionally synchronize MongoDB.

Preview:
    python tools/update_existing_jsonl.py
Write backed-up local JSONL files:
    python tools/update_existing_jsonl.py --apply
Synchronize the same source records to the configured UniSchedule MongoDB:
    python tools/update_existing_jsonl.py --sync-db

Existing 55 reference sessions are preserved. No live university systems are touched.
Sources: 2024/2025 Semester II Year 3 faculty timetables, revised 7/10 Sep 2026;
user-provided LMS titles and 14 Dec 2026 lecturer notes.
"""
import argparse
import copy
import json
import os
import re
import shutil
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
YEAR = "2024/2025"
SEM = "II"
SOURCE = "Year 3 - Semester II Timetable - Academic Year 2024.2025 - 10.09.2026.pdf"

# Lecturer IDs were matched only for four clear directory identities.
# Unconfirmed identities are left unlinked, not guessed from similar names.
COURSES = {
    "PMAT 32322": ("Mathematical Methods", "Dr. K.A. Suresh Nisansala", "KLN-SCI-MATH-014"),
    "PMAT 32332": ("Geometry I", "Dr. Upeksha Perera", "KLN-SCI-MATH-007"),
    "PMAT 32342": ("Number Theory I", "Dr. S.V. Ann Almeida", "KLN-SCI-MATH-012"),
    "AMAT 32323": ("Mathematical Modelling", "Dr. Mihiri De Silva", None),
    "AMAT 32333": ("Introduction to Fluid Dynamics", "Mr. K.D.W.J. Katugampola", "KLN-SCI-MATH-009"),
    "AMAT 32343": ("Mathematics for Finance II", "Dr. Nadeeka Premarathna", None),
    "AMAT 32353": ("Mechanics III", "Dr. Chathuri Fernando", None),
}

# Each position cross-checked against both dated revisions of the Year 3 PDF.
# (module, day, start, end, room)
CLASSES = [
    ("AMAT 32343", "MONDAY", "09:00", "10:50", "A11 207"),
    ("AMAT 32353", "MONDAY", "11:00", "11:50", "A11 207"),
    ("PMAT 32332", "MONDAY", "13:00", "14:50", "A7 406"),
    ("PMAT 32322", "WEDNESDAY", "08:00", "09:50", "A7 406"),
    ("AMAT 32333", "WEDNESDAY", "10:00", "11:50", "A7 201"),
    ("AMAT 32323", "THURSDAY", "08:00", "08:50", "A11 307"),
    ("PMAT 32342", "THURSDAY", "09:00", "10:50", "A11 307"),
    ("AMAT 32333", "THURSDAY", "13:00", "13:50", "B1 343"),
    ("AMAT 32353", "THURSDAY", "14:00", "15:50", "B1 343"),
    ("AMAT 32323", "FRIDAY", "09:00", "10:50", "A11 207"),
    ("AMAT 32343", "FRIDAY", "11:00", "11:50", "A11 207"),
]

KNOWN_TITLE_FIXES = {
    "PMAT 12253": "Theory of Calculus",
    "PMAT 12242": "Discrete Mathematics II",
    "STAT 12643": "Probability Distributions & Applications I",
    "STAT 12652": "Optimization II",
    "COSC 12043": "Object Oriented Programming",
}
PLACEHOLDERS = {"", "module title unavailable", "unknown module", "title unverified", "course title not confirmed in current batch", "module name not discovered"}


def missing_title(v):
    return v is None or str(v).strip().lower() in PLACEHOLDERS


def norm(s):
    return re.sub(r"\s+", " ", str(s or "").strip().upper())


def read_jsonl(path):
    if not path.exists():
        raise SystemExit(f"Missing required file: {path}")
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    records = [json.loads(s) for s in lines if s.strip()]
    ids = [d.get("_id") for d in records]
    if len(ids) != len(set(ids)):
        raise SystemExit(f"Duplicate _id values in {path}; aborting")
    return records


def write_jsonl(path, rows):
    content = "\n".join(json.dumps(d, ensure_ascii=False, separators=(",", ":")) for d in rows) + "\n"
    path.write_text(content, encoding="utf-8")


def session_key(d):
    return (d.get("academicYear"), d.get("semester"), d.get("yearOfStudy"),
            norm(d.get("dayOfWeek")), d.get("startTime"), d.get("endTime"),
            tuple(sorted(norm(x) for x in (d.get("moduleCodes") or []))),
            norm(d.get("group")), norm(d.get("roomCode")))


def session_near_key(d):
    return session_key(d)[:-1]


def make_session(code, day, start, end, room):
    title, name, lecturer_id = COURSES[code]
    sid = f"Y3-ADDED-{code.replace(' ', '-')}-{day[:3]}-{start.replace(':','')}"
    return {
        "_id": f"SIM-{sid}", "originalSessionId": sid,
        "academicYear": YEAR, "semester": SEM, "yearOfStudy": 3,
        "dayOfWeek": day, "startTime": start, "endTime": end,
        "moduleCodes": [code], "moduleTitle": title,
        "sessionType": "LECTURE", "group": None, "roomCode": room,
        "reportedLecturerIds": [lecturer_id] if lecturer_id else [],
        "reportedLecturerNames": [name],
        "lecturerAssignmentStatus": "REPORTED_NOT_FACULTY_VERIFIED" if lecturer_id else "REPORTED_IDENTITY_MATCH_UNVERIFIED",
        "studentGroupsVerified": False, "roomOccupancyKnown": True,
        "sourceFile": SOURCE, "sourceRevision": "2026-09-10",
        "sourceNotes": "Timetable slot checked in 7 and 10 Sep PDF revisions; subject title from 2024/25 LMS screenshot; lecturer reported 14 Dec 2026. Not faculty-verified.",
        "simulationOnly": True, "facultyAuthorizedForLiveUse": False,
    }


def make_assignment(code, title, name, lecturer_id):
    return {
        "_id": f"ASSIGN-Y3-2024-25-{code.replace(' ', '-')}",
        "lecturerId": lecturer_id, "lecturerName": name,
        "moduleCodes": [code], "moduleTitle": title,
        "teachingAssignmentStatus": "USER_REPORTED_NEEDS_CONFIRMATION",
        "sessionInstructorVerified": False,
        "sourceMappingId": "USER_MESSAGE_2026_12_14",
        "academicYear": YEAR, "semester": SEM, "yearOfStudy": 3,
        "sourceNotes": "Lecturer identity unlinked if initials/full name do not have a confirmed directory match.",
    }


def update_refs(existing):
    out = copy.deepcopy(existing)
    counts = {"fixed_title": 0, "added_session": 0, "already_present": 0}
    conflicts = []
    for d in out:
        if missing_title(d.get("moduleTitle")):
            codes = d.get("moduleCodes") or []
            matches = [KNOWN_TITLE_FIXES[c] for c in codes if c in KNOWN_TITLE_FIXES]
            if matches:
                new_title = matches[0]
                if norm(d.get("sessionType")) == "LAB" and "LAB" not in new_title.upper():
                    new_title += " (LAB)"
                if norm(d.get("sessionType")) == "TUTORIAL":
                    new_title += " (Tutorial)"
                d["moduleTitle"] = new_title
                counts["fixed_title"] += 1
    for info in CLASSES:
        new = make_session(*info)
        key = session_key(new)
        if any(session_key(d) == key for d in out):
            counts["already_present"] += 1
            continue
        near = [d for d in out if session_near_key(d) == session_near_key(new)]
        if near:
            conflicts.append({"requested": new, "existing": near})
            continue
        if any(d.get("_id") == new["_id"] for d in out):
            raise SystemExit(f"Unexpected duplicate ID: {new['_id']}")
        out.append(new)
        counts["added_session"] += 1
    return out, counts, conflicts


def update_assignments(existing):
    out = copy.deepcopy(existing)
    counts = {"added_mapping": 0, "already_present": 0}
    for code, (title, name, lid) in COURSES.items():
        found = any(code in (d.get("moduleCodes") or []) and
                    d.get("academicYear") in (None, YEAR) and
                    d.get("semester") in (None, SEM) and
                    (d.get("lecturerId") == lid if lid is not None else norm(d.get("lecturerName")) == norm(name))
                    for d in out)
        if found:
            counts["already_present"] += 1
            continue
        new = make_assignment(code, title, name, lid)
        if any(d.get("_id") == new["_id"] for d in out):
            counts["already_present"] += 1
            continue
        out.append(new)
        counts["added_mapping"] += 1
    # Fix old source-only placeholder assignment titles without changing IDs or lecturer details.
    fixed = 0
    for d in out:
        if missing_title(d.get("moduleTitle")):
            names = [KNOWN_TITLE_FIXES.get(c) for c in (d.get("moduleCodes") or [])]
            if any(names):
                d["moduleTitle"] = next(s for s in names if s)
                fixed += 1
    counts["fixed_title"] = fixed
    return out, counts


def sync_mongo(oldrefs, newrefs, oldassign, newassign, root):
    try:
        from dotenv import load_dotenv
        from pymongo import MongoClient
    except ImportError:
        raise SystemExit('Install: python -m pip install pymongo python-dotenv')
    load_dotenv(root / '.env')
    uri = os.environ.get('MONGODB_URI')
    database = os.environ.get('PLATFORM_DB', 'platform_db')
    if not uri or database in ('admin','config','local'):
        raise SystemExit('Configure MONGODB_URI and PLATFORM_DB=platform_db in ignored root .env')
    with MongoClient(uri, serverSelectionTimeoutMS=12000) as client:
        client.admin.command('ping')
        db = client[database]
        writes = {'sessions_inserted':0,'titles_updated':0,'assignments_inserted':0,'assignments_title_updated':0,'unchanged':0}
        target_session_ids = {make_session(*item)['_id'] for item in CLASSES}
        target_title_ids = {d['_id'] for d in newrefs if
                            any(c in KNOWN_TITLE_FIXES for c in (d.get('moduleCodes') or []))}
        for d in newrefs:
            if d['_id'] not in target_session_ids and d['_id'] not in target_title_ids:
                continue
            coll = db['reference_sessions']
            found = coll.find_one({'_id':d['_id']})
            if found:
                if missing_title(found.get('moduleTitle')) and not missing_title(d.get('moduleTitle')):
                    coll.update_one({'_id':d['_id'], 'moduleTitle':found.get('moduleTitle')}, {'$set':{'moduleTitle':d['moduleTitle']}})
                    writes['titles_updated'] += 1
                else:
                    writes['unchanged'] += 1
                continue
            # Another _id may already represent this exact class; skip to avoid duplicate.
            base = {'academicYear':d.get('academicYear'), 'semester':d.get('semester'),
                    'yearOfStudy':d.get('yearOfStudy'),'dayOfWeek':d.get('dayOfWeek'),
                    'startTime':d.get('startTime'),'endTime':d.get('endTime')}
            other = [x for x in coll.find(base) if set(x.get('moduleCodes') or []) & set(d.get('moduleCodes') or [])]
            if other:
                if any(session_key(x) == session_key(d) for x in other):
                    writes['unchanged'] += 1
                    continue
                print('CONFLICT (different room/group/version):',d['_id'])
                continue
            coll.insert_one(d)
            writes['sessions_inserted'] += 1
        target_mapping_ids = {make_assignment(code, *parts)['_id'] for code, parts in COURSES.items()}
        for d in newassign:
            if d['_id'] not in target_mapping_ids and not any(
                    c in KNOWN_TITLE_FIXES for c in (d.get('moduleCodes') or [])):
                continue
            coll = db['lecturer_course_assignments']
            found = coll.find_one({'_id':d['_id']})
            if found:
                if missing_title(found.get('moduleTitle')) and not missing_title(d.get('moduleTitle')):
                    coll.update_one({'_id':d['_id'], 'moduleTitle':found.get('moduleTitle')}, {'$set':{'moduleTitle':d['moduleTitle']}})
                    writes['assignments_title_updated'] += 1
                continue
            current = list(coll.find({'academicYear':YEAR,'semester':SEM,'moduleCodes':d['moduleCodes'][0]}))
            if any((d.get('lecturerId') and x.get('lecturerId') == d['lecturerId']) or
                   (norm(x.get('lecturerName')) == norm(d.get('lecturerName'))) for x in current):
                writes['unchanged'] += 1
                continue
            coll.insert_one(d)
            writes['assignments_inserted'] += 1
        print('MongoDB changes:', writes)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--project-root',type=Path,default=ROOT)
    p.add_argument('--apply',action='store_true',help='Write local JSONL with timestamped backups')
    p.add_argument('--sync-db',action='store_true',help='Synchronize to MongoDB from local JSONL; requires --apply already used')
    args = p.parse_args()
    root = args.project_root.resolve()
    rpath=root/'data'/'reference_sessions.jsonl'
    apath=root/'data'/'lecturer_course_assignments.jsonl'
    oldr=read_jsonl(rpath)
    olda=read_jsonl(apath)
    newr,rs,conflicts=update_refs(oldr)
    newa,aps=update_assignments(olda)
    print('Reference sessions:',len(oldr),'->',len(newr),rs)
    print('Course mappings:',len(olda),'->',len(newa),aps)
    for c in conflicts:
        print('SOURCE CONFLICT:',c['requested']['moduleCodes'],c['requested']['dayOfWeek'],c['requested']['startTime'],c['requested']['roomCode'])
    if conflicts:
        raise SystemExit('Conflicting source sessions found; no writes performed.')
    if args.sync_db:
        if rs['added_session'] or rs['fixed_title'] or aps['added_mapping'] or aps['fixed_title']:
            raise SystemExit('Run --apply first to update local JSONL; then run --sync-db.')
        sync_mongo(oldr,newr,olda,newa,root)
        return
    if args.apply:
        stamp=datetime.now().strftime('%Y%m%d-%H%M%S')
        for path in (rpath,apath):
            shutil.copy2(path,path.with_name(path.name+'.backup-'+stamp))
        write_jsonl(rpath,newr)
        write_jsonl(apath,newa)
        print('UPDATED existing JSONL files; backups saved next to originals.')
    else:
        print('DRY RUN ONLY. Use --apply after reviewing.')
    print('Unlinked lecturer identities: Dr. Mihiri De Silva, Dr. Nadeeka Premarathna, Dr. Chathuri Fernando')

if __name__=='__main__':
    main()
