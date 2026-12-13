#!/usr/bin/env python3
"""Safe, repeatable UniSchedule AI academic reference data import.

    python -m pip install pymongo python-dotenv
    python tools/import_verified_timetable_additions.py --project-root .
    python tools/import_verified_timetable_additions.py --project-root . --apply

Never edits university official systems. Writes only the configured UniSchedule
MongoDB reference database (normally platform_db). No placeholders for rooms.
"""

import argparse
import hashlib
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

SCRIPT = Path(__file__).resolve()
DATA_FILENAME = 'uni_schedule_additions_2024_25.json'


def norm_name(value):
    return re.sub(r'[^a-z0-9]+', '', str(value or '').lower())


def norm_code(value):
    value = re.sub(r'\s+', ' ', str(value or '').strip().upper())
    return re.sub(r'^([A-Z]{3,8})\s*-?\s*(\d)', r'\1 \2', value)


def canon_room(value):
    return re.sub(r'[^A-Z0-9]+', '', str(value or '').upper())


def key_for_session(doc):
    return '|'.join([
        str(doc['academicYear']), str(doc['yearOfStudy']),
        str(doc['semester']), str(doc['dayOfWeek']),
        str(doc['startTime']), str(doc['endTime']),
        norm_code(doc['moduleCodes'][0]), canon_room(doc.get('roomCode')),
        str(doc.get('group') or ''),
    ])


def safe_id(prefix, raw):
    return prefix + hashlib.sha256(raw.encode('utf-8')).hexdigest()[:24]


def unique_names(catalog):
    result = []
    for item in catalog:
        for n in item['lecturers']:
            if n not in result:
                result.append(n)
    return result


def existing_code_list(doc):
    values = []
    for key in ('moduleCodes', 'course_codes', 'courseCodes', 'moduleCode', 'courseCode', 'code', 'course_code'):
        x = doc.get(key)
        if isinstance(x, str):
            values.append(norm_code(x))
        elif isinstance(x, list):
            values.extend(norm_code(v) for v in x if v)
    return set(values)


def matching_existing_session(coll, sess):
    base = {
        'academicYear': sess['academicYear'],
        'yearOfStudy': sess['yearOfStudy'],
        'dayOfWeek': sess['dayOfWeek'],
        'startTime': sess['startTime'],
        'endTime': sess['endTime'],
    }
    candidates = list(coll.find(base))
    want_codes = set(map(norm_code, sess['moduleCodes']))
    exact = [c for c in candidates if want_codes.intersection(existing_code_list(c))
             and canon_room(c.get('roomCode')) == canon_room(sess.get('roomCode'))
             and str(c.get('group') or '') == str(sess.get('group') or '')
             and str(c.get('semester', 'II')).upper() in ('II', '2', 'SEMESTER II', 'SEMESTER 2')]
    if len(exact) > 1:
        return 'AMBIGUOUS', exact
    if exact:
        return 'EXISTS', exact
    # Refuse adding a booking when the same module/day/time already exists but the
    # recorded room differs. This might be another timetable revision.
    possible = [c for c in candidates if want_codes.intersection(existing_code_list(c))]
    if possible:
        return 'ROOM_OR_GROUP_CONFLICT', possible
    return 'NEW', []


def is_existing_assignment(coll, module_code, lecturer_id, period, lecturer_names):
    c = norm_code(module_code)
    for d in coll.find({}):
        if c not in existing_code_list(d):
            continue
        if d.get('academicYear') not in (None, '', period['academicYear']):
            continue
        if d.get('semester') not in (None, '', period['semester']):
            continue
        if d.get('yearOfStudy') not in (None, period['yearOfStudy']):
            continue
        if d.get('lecturerId') == lecturer_id or d.get('lecturer_id') == lecturer_id:
            return True
        did = d.get('lecturerIds') or d.get('reportedLecturerIds') or []
        if lecturer_id in did:
            return True
        stored_name = (d.get('lecturerName') or d.get('lecturer_name')
                       or d.get('reportedLecturerName') or '')
        if norm_name(stored_name) in lecturer_names:
            return True
    return False


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--project-root', type=Path, default=Path.cwd())
    p.add_argument('--apply', action='store_true', help='Write to UniSchedule MongoDB; default is safe preview')
    p.add_argument('--database', default=None, help='Override PLATFORM_DB')
    args = p.parse_args()
    root = args.project_root.resolve()
    from dotenv import load_dotenv
    load_dotenv(root / '.env')
    uri = os.environ.get('MONGODB_URI')
    dbname = args.database or os.environ.get('PLATFORM_DB', 'platform_db')
    if not uri:
        raise SystemExit('MONGODB_URI not set. Configure the project-root ignored .env file.')
    if dbname in ('admin', 'local', 'config'):
        raise SystemExit('Refusing to change a MongoDB system database.')
    try:
        from pymongo import MongoClient
    except ImportError:
        raise SystemExit('Install dependencies: python -m pip install pymongo python-dotenv')

    datapath = root / 'data' / DATA_FILENAME
    if not datapath.exists():
        datapath = SCRIPT.parent.parent / 'data' / DATA_FILENAME
    if not datapath.exists():
        raise SystemExit(f'Missing dataset: {DATA_FILENAME} in data/')
    source = json.loads(datapath.read_text(encoding='utf-8'))
    catalogs = source['catalog']
    sessions = source['sessions']
    aliases = source['aliases']
    assert len(catalogs) == 11 and len(sessions) == 17, 'Unexpected supplied data count'
    assert all(s['academicYear'] == '2024/2025' and s['semester'] == 'II' for s in sessions)

    client = MongoClient(uri, serverSelectionTimeoutMS=10000, connectTimeoutMS=10000)
    client.admin.command('ping')
    db = client[dbname]
    current_counts = {n: db[n].count_documents({}) for n in
                      ('lecturers', 'reference_sessions', 'lecturer_course_assignments')}
    people = list(db.lecturers.find({}, {'_id': 1, 'name': 1, 'displayName': 1}))
    resolved = {}
    unmatched = []
    ambiguous = []
    for name in unique_names(catalogs):
        variants = {norm_name(v) for v in aliases.get(name, []) + [name]}
        found = [doc for doc in people if norm_name(doc.get('name')) in variants
                 or norm_name(doc.get('displayName')) in variants]
        if len(found) == 1:
            resolved[name] = {'id': found[0]['_id'], 'name': found[0].get('displayName') or found[0].get('name') or name}
        elif len(found) == 0:
            unmatched.append(name)
        else:
            ambiguous.append((name, [str(d['_id']) for d in found]))

    pending = {'new_sessions': [], 'existing_sessions': [], 'conflicts': [],
               'session_updates': [], 'new_mappings': [], 'existing_mappings': [],
               'new_catalog': [], 'existing_catalog': []}
    # Prepare catalogue: recorded modules only, not fictional timetable availability.
    for catalog in catalogs:
        module = norm_code(catalog['moduleCode'])
        cat_id = safe_id('catalog-2024-25-', f"{catalog['yearOfStudy']}|{module}")
        doc = dict(catalog, _id=cat_id,
                   moduleCode=module, verifiedForOfficialScheduling=False,
                   status='USER_REPORTED_HISTORICAL_REFERENCE')
        if db.course_catalog.find_one({'_id': cat_id}) or db.course_catalog.find_one({'moduleCode': module, 'academicYear': catalog['academicYear'], 'yearOfStudy': catalog['yearOfStudy'], 'semester': catalog['semester']}):
            pending['existing_catalog'].append(doc)
        else:
            pending['new_catalog'].append(doc)
        for who in catalog['lecturers']:
            if who not in resolved:
                continue
            person = resolved[who]
            akey = f"{catalog['academicYear']}|{catalog['semester']}|{catalog['yearOfStudy']}|{module}|{person['id']}"
            adoc = {
                '_id': safe_id('assignment-2024-25-', akey),
                'moduleCodes': [module],
                'moduleCode': module,
                'courseCode': module,
                'moduleTitle': catalog['moduleTitle'],
                'lecturerId': person['id'],
                'lecturerName': person['name'],
                'academicYear': catalog['academicYear'],
                'semester': catalog['semester'],
                'yearOfStudy': catalog['yearOfStudy'],
                'verificationStatus': 'USER_REPORTED_UNVERIFIED',
                'facultyAuthorizedForLiveUse': False,
                'sourceNotes': 'User-reported course assignment. Lecturer identity matched to existing directory; not proof of live availability.'
            }
            name_variants = {norm_name(v) for v in aliases.get(who, []) + [who, person['name']]}
            if is_existing_assignment(db.lecturer_course_assignments, module, person['id'], catalog, name_variants):
                pending['existing_mappings'].append(adoc)
            else:
                pending['new_mappings'].append(adoc)

    for sess in sessions:
        key = key_for_session(sess)
        doc = dict(sess)
        doc['_id'] = safe_id('reference-2024-25-', key)
        doc['originalSessionId'] = doc['_id']
        doc['reportedLecturerIds'] = [resolved[n]['id'] for n in sess['reportedLecturerNames'] if n in resolved]
        doc['reportedLecturerNames'] = [resolved[n]['name'] if n in resolved else n for n in sess['reportedLecturerNames']]
        doc['lecturerAssignmentStatus'] = 'USER_REPORTED_UNVERIFIED'
        doc['studentGroupsVerified'] = False
        doc['roomOccupancyKnown'] = bool(doc.get('roomCode'))
        doc['sourceNotes'] += ' Room/time from faculty timetable PDF.'
        state, candidates = matching_existing_session(db.reference_sessions, doc)
        if state in ('AMBIGUOUS', 'ROOM_OR_GROUP_CONFLICT'):
            pending['conflicts'].append({'new': doc, 'state': state, 'existing': candidates})
        elif state == 'EXISTS':
            old = candidates[0]
            pending['existing_sessions'].append({'new': doc, 'old': old})
            old_ids = old.get('reportedLecturerIds') or []
            old_names = old.get('reportedLecturerNames') or []
            # Only add missing instructor IDs to sessions with no existing staff
            # assertions, unless exact IDs already match. Never replace another
            # instructor from a prior imported source.
            if not old_ids and not old_names and doc['reportedLecturerIds']:
                pending['session_updates'].append({'_id': old['_id'],
                    'set': {'reportedLecturerIds': doc['reportedLecturerIds'],
                            'reportedLecturerNames': doc['reportedLecturerNames'],
                            'lecturerAssignmentStatus': 'USER_REPORTED_UNVERIFIED'}})
            # When only names were recorded, complete IDs if names match.
            elif not old_ids and old_names and doc['reportedLecturerIds']:
                old_norm = {norm_name(v) for v in old_names}
                candidate_norm = {norm_name(v) for v in doc['reportedLecturerNames']}
                # Existing imports may use user-reported aliases instead of the
                # official directory spelling. Accept only names among the
                # explicitly provided alias list for the same lecturer(s).
                alias_sets = [
                    {norm_name(v) for v in aliases.get(n, []) + [n]}
                    for n in sess['reportedLecturerNames']
                ]
                aliases_match = len(old_norm) == len(alias_sets) and all(
                    any(n in variants for variants in alias_sets)
                    for n in old_norm
                )
                if old_norm == candidate_norm or aliases_match:
                    pending['session_updates'].append({'_id': old['_id'],
                        'set': {'reportedLecturerIds': doc['reportedLecturerIds'],
                                'lecturerAssignmentStatus': 'USER_REPORTED_UNVERIFIED'}})
        else:
            pending['new_sessions'].append(doc)

    print(f"Database: {dbname}")
    print('Current counts:', current_counts)
    print(f'Found lecturer identities: {len(resolved)} / {len(unique_names(catalogs))}')
    for who, v in resolved.items(): print(f"  MATCH  {who} -> {v['name']} [{v['id']}]")
    for who in unmatched: print('  MISSING LECTURER:', who)
    for who, x in ambiguous: print('  AMBIGUOUS LECTURER:', who, x)
    for key in ('new_catalog', 'existing_catalog', 'new_mappings', 'existing_mappings',
                'new_sessions', 'existing_sessions', 'session_updates', 'conflicts'):
        print(f'{key:21s}: {len(pending[key])}')
    for item in pending['new_sessions']:
        print('  +SESSION', item['yearOfStudy'], '/'.join(item['moduleCodes']),
              item['dayOfWeek'], item['startTime'], item['endTime'], item['roomCode'] or 'ROOM UNKNOWN')
    for item in pending['conflicts']:
        print('  !CONFLICT', item['state'], item['new']['moduleCodes'],
              item['new']['dayOfWeek'], item['new']['startTime'])

    if not args.apply:
        print('DRY RUN: MongoDB was NOT changed. Review above, then run with --apply.')
        return
    if unmatched or ambiguous or pending['conflicts']:
        raise SystemExit('STOP: Missing/ambiguous lecturer identity or timetable collisions. Fix these before applying; no writes made.')
    # Backup all target collections before updates. This is local and outside Git.
    backups = Path.home() / '.unischedule_ai_backups'
    backups.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    outfile = backups / f'{dbname}_before_import_{stamp}.json'
    snapshots = {'timestampUtc': stamp, 'db': dbname, 'counts': current_counts, 'existingTargetSessions': [
        x['old'] for x in pending['existing_sessions']]}
    outfile.write_text(json.dumps(snapshots, indent=2, default=str), encoding='utf-8')
    print('Backup of affected existing timetable sessions:', outfile)

    # $setOnInsert does not overwrite existing data. Rerunning is safe.
    for doc in pending['new_catalog']:
        db.course_catalog.update_one({'_id': doc['_id']}, {'$setOnInsert': doc}, upsert=True)
    for doc in pending['new_mappings']:
        db.lecturer_course_assignments.update_one({'_id': doc['_id']}, {'$setOnInsert': doc}, upsert=True)
    for doc in pending['new_sessions']:
        state, candidates = matching_existing_session(db.reference_sessions, doc)
        if state != 'NEW':
            print('  NOT INSERTING due to new concurrent match/conflict:', doc['moduleCodes'], doc['dayOfWeek'])
            continue
        db.reference_sessions.update_one({'_id': doc['_id']}, {'$setOnInsert': doc}, upsert=True)
    for u in pending['session_updates']:
        db.reference_sessions.update_one({'_id': u['_id'], '$or': [{'reportedLecturerIds': {'$exists': False}}, {'reportedLecturerIds': None}, {'reportedLecturerIds': []}]},
                                         {'$set': u['set']})
    print('AFTER:', {n: db[n].count_documents({}) for n in
                     ('lecturers', 'reference_sessions', 'lecturer_course_assignments', 'course_catalog')})
    print('Import complete. Restart/reload Spring Boot dashboard to see updated records.')


if __name__ == '__main__':
    try:
        main()
    except Exception as err:
        print(f'Import failed: {err}', file=sys.stderr)
        raise
