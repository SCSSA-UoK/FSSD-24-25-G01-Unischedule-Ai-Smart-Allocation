package com.unischedule.platform.reference.controller;

import com.unischedule.platform.reference.model.ReferenceSession;
import com.unischedule.platform.reference.repository.ReferenceLecturerRepository;
import com.unischedule.platform.simulation.SimulationScenario;
import jakarta.servlet.http.HttpServletRequest;
import java.net.InetAddress;
import java.util.*;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

import static org.springframework.data.mongodb.core.query.Criteria.where;
import static org.springframework.data.mongodb.core.query.Query.query;

@RestController
@RequestMapping("/api/reference-sessions")
public class SessionEditorController {
    private final MongoTemplate mongo;
    private final ReferenceLecturerRepository lecturers;

    public SessionEditorController(MongoTemplate mongo, ReferenceLecturerRepository lecturers) {
        this.mongo = mongo;
        this.lecturers = lecturers;
    }

    public record Fields(String academicYear, String semester, Integer yearOfStudy, String dayOfWeek,
            String startTime, String endTime, String roomCode, List<String> moduleCodes,
            String moduleTitle, String sessionType, String group, List<String> reportedLecturerIds,
            Number registeredStudents, List<?> requiredFacilities, Number requiredWorkingComputers,
            List<?> studentGroupIds, Boolean replaceRequirements) {}

    private static class Problem extends RuntimeException {
        final int status;
        Problem(int status, String message) { super(message); this.status = status; }
    }

    @ExceptionHandler(Problem.class)
    ResponseEntity<?> problem(Problem ex) {
        return ResponseEntity.status(ex.status).body(Map.of("message", ex.getMessage()));
    }

    // Local development only. Browser writes must come from the same machine.
    private void authorize(HttpServletRequest request) {
        String origin = request.getHeader("Origin");
        String peer = request.getRemoteAddr();
        if (peer != null && peer.matches("[0-9a-fA-F:.]+") && origin != null
                && origin.matches("https?://(localhost|127[.]0[.]0[.]1|\\[::1\\])(:[0-9]{1,5})?")
                && "local".equals(request.getHeader("X-Timetable-Editor"))
                && request.getHeader("Forwarded") == null && request.getHeader("X-Forwarded-For") == null) {
            try {
                if (InetAddress.getByName(peer).isLoopbackAddress()) return;
            } catch (java.net.UnknownHostException ignored) {
                // Reject malformed peer addresses.
            }
        }
        throw new Problem(403, "Open the editor on localhost or 127.0.0.1 to change sessions.");
    }

    private static String required(String value, String label) {
        if (value == null || value.isBlank() || value.length() > 250)
            throw new Problem(400, "Check " + label + " (1–250 characters).");
        return value.strip();
    }

    private static String optional(String value) {
        return value == null || value.isBlank() ? null : required(value, "room or group");
    }

    private static String time(String value) {
        if (value == null || !value.matches("([01][0-9]|2[0-3]):[0-5][0-9]"))
            throw new Problem(400, "Enter a valid time in HH:mm format.");
        return value;
    }

    private static List<String> list(List<String> values, String label) {
        if (values == null || values.size() > 50) throw new Problem(400, "Check " + label + ".");
        return values.stream().map(v -> required(v, label)).distinct().toList();
    }

    // Validate the JSON number before conversion so fractional values cannot be truncated.
    private static Integer count(Number n, int min, String label) {
        if (n == null) return null;
        if (!(n instanceof Integer || n instanceof Long) || n.longValue() < min || n.longValue() > 100000)
            throw new Problem(400, label + " must be an integer from " + min + " to 100000.");
        return n.intValue();
    }

    private static List<String> identifiers(List<?> input, String label) {
        if (input == null) return null;
        if (input.size() > 100) throw new Problem(400, "Too many " + label + ".");
        var result = new LinkedHashSet<String>();
        for (Object raw : input) {
            if (!(raw instanceof String code) || !code.strip().matches("[A-Za-z0-9][A-Za-z0-9_-]{0,99}"))
                throw new Problem(400, "Check " + label + ". Use letters, digits, underscores and hyphens.");
            if (!result.add(code.strip())) throw new Problem(400, "Duplicate value in " + label + ".");
        }
        return List.copyOf(result);
    }

    private ReferenceSession validate(Fields f, String id, ReferenceSession old, long version) {
        String day = required(f.dayOfWeek(), "weekday").toUpperCase(Locale.ROOT);
        try { java.time.DayOfWeek.valueOf(day); }
        catch (IllegalArgumentException e) { throw new Problem(400, "Select a weekday."); }
        if (f.yearOfStudy() == null || f.yearOfStudy() < 1 || f.yearOfStudy() > 4)
            throw new Problem(400, "Select a study year from 1 to 4.");
        if (time(f.startTime()).compareTo(time(f.endTime())) >= 0)
            throw new Problem(400, "End time must be after start time.");
        var codes = list(f.moduleCodes(), "module codes").stream()
                .map(code -> code.toUpperCase(Locale.ROOT)).distinct().toList();
        if (codes.isEmpty()) throw new Problem(400, "Enter at least one module code.");
        var ids = list(f.reportedLecturerIds(), "lecturers");
        var names = new ArrayList<String>();
        boolean same = old != null && Objects.equals(old.reportedLecturerIds(), ids);
        if (!same) for (String lecturerId : ids) {
            var lecturer = lecturers.findById(lecturerId)
                    .orElseThrow(() -> new Problem(400, "A selected lecturer is missing. Refresh the directory."));
            names.add(lecturer.displayName() == null ? lecturer.name() : lecturer.displayName());
        }
        // Older clients omit requirements. The new form can explicitly clear a value to unknown.
        boolean keep = old != null && !Boolean.TRUE.equals(f.replaceRequirements());
        Integer students = keep && f.registeredStudents() == null ? old.registeredStudents()
                : count(f.registeredStudents(), 1, "Registered students");
        Integer computers = keep && f.requiredWorkingComputers() == null ? old.requiredWorkingComputers()
                : count(f.requiredWorkingComputers(), 0, "Working computers");
        var facilities = keep && f.requiredFacilities() == null ? old.requiredFacilities()
                : identifiers(f.requiredFacilities(), "facility codes");
        var groups = keep && f.studentGroupIds() == null ? old.studentGroupIds()
                : identifiers(f.studentGroupIds(), "student group IDs");
        String room = optional(f.roomCode());
        return new ReferenceSession(id, old == null ? id : old.originalSessionId(),
                required(f.academicYear(), "academic year"), required(f.semester(), "semester"),
                f.yearOfStudy(), day, f.startTime(), f.endTime(), room, codes,
                required(f.moduleTitle(), "module title"), required(f.sessionType(), "session type"),
                optional(f.group()), ids, same ? old.reportedLecturerNames() : names,
                same ? old.lecturerAssignmentStatus() : ids.isEmpty() ? "UNASSIGNED" : "REPORTED_NOT_FACULTY_VERIFIED",
                room != null, old != null && Objects.equals(old.studentGroupIds(), groups)
                        && Objects.equals(old.group(), optional(f.group())) && Boolean.TRUE.equals(old.studentGroupsVerified()),
                old == null ? "Timetable editor" : old.sourceFile(),
                old == null ? "manual" : old.sourceRevision(), old == null ? "" : old.sourceNotes(),
                true, false, version, students, facilities, computers, groups);
    }

    private ReferenceSession existing(String id, long version) {
        var old = mongo.findById(id, ReferenceSession.class);
        if (old == null) throw new Problem(404, "Session no longer exists. Refresh the list.");
        if (Boolean.TRUE.equals(old.facultyAuthorizedForLiveUse()) || Boolean.FALSE.equals(old.simulationOnly()))
            throw new Problem(403, "This editor only manages reference sessions.");
        if ((old.editVersion() == null ? 0L : old.editVersion()) != version) throw stale();
        if (mongo.exists(query(where("moves.sessionId").is(id)), SimulationScenario.class))
            throw new Problem(409, "A simulation has a move for this session. Remove that move first.");
        return old;
    }

    private Problem stale() {
        return new Problem(409, "This session changed. Close the editor and refresh before trying again.");
    }

    private Query match(ReferenceSession old) {
        return query(where("_id").is(old.id()).and("editVersion").is(old.editVersion()));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ReferenceSession create(HttpServletRequest request,
            @RequestBody Fields fields) {
        authorize(request);
        return mongo.insert(validate(fields, "MAN-" + UUID.randomUUID(), null, 1));
    }

    @PutMapping("/{id}")
    public ReferenceSession update(HttpServletRequest request,
            @PathVariable String id, @RequestParam long version, @RequestBody Fields fields) {
        authorize(request);
        var old = existing(id, version);
        var s = validate(fields, id, old, version + 1);
        // Update only editor-owned fields. Keep import metadata and unmapped MongoDB fields.
        var changes = new Update().set("academicYear", s.academicYear()).set("semester", s.semester())
                .set("yearOfStudy", s.yearOfStudy()).set("dayOfWeek", s.dayOfWeek())
                .set("startTime", s.startTime()).set("endTime", s.endTime()).set("roomCode", s.roomCode())
                .set("moduleCodes", s.moduleCodes()).set("moduleTitle", s.moduleTitle())
                .set("sessionType", s.sessionType()).set("group", s.group())
                .set("reportedLecturerIds", s.reportedLecturerIds()).set("reportedLecturerNames", s.reportedLecturerNames())
                .set("lecturerAssignmentStatus", s.lecturerAssignmentStatus())
                .set("roomOccupancyKnown", s.roomOccupancyKnown()).set("studentGroupsVerified", s.studentGroupsVerified())
                .set("registeredStudents", s.registeredStudents()).set("requiredFacilities", s.requiredFacilities())
                .set("requiredWorkingComputers", s.requiredWorkingComputers()).set("studentGroupIds", s.studentGroupIds())
                .set("simulationOnly", true).set("facultyAuthorizedForLiveUse", false).set("editVersion", s.editVersion());
        if (mongo.updateFirst(match(old), changes, ReferenceSession.class).getMatchedCount() != 1) throw stale();
        return s;
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(HttpServletRequest request,
            @PathVariable String id, @RequestParam long version) {
        authorize(request);
        if (mongo.remove(match(existing(id, version)), ReferenceSession.class).getDeletedCount() != 1) throw stale();
    }
}
