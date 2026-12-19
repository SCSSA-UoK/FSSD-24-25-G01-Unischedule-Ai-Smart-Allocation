package com.unischedule.platform.reference.controller;

import com.unischedule.platform.reference.controller.SessionEditorController.Fields;
import com.unischedule.platform.reference.model.ReferenceSession;
import com.unischedule.platform.reference.repository.ReferenceLecturerRepository;
import com.unischedule.platform.simulation.SimulationScenario;
import java.util.List;
import org.springframework.mock.web.MockHttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SessionEditorControllerTest {
    private static MockHttpServletRequest local() {
        var request = new MockHttpServletRequest();
        request.setRemoteAddr("127.0.0.1");
        request.addHeader("Origin", "http://localhost:3000");
        request.addHeader("X-Timetable-Editor", "local");
        return request;
    }
    private final MongoTemplate mongo = mock(MongoTemplate.class);
    private final ReferenceLecturerRepository lecturers = mock(ReferenceLecturerRepository.class);
    private final SessionEditorController editor = new SessionEditorController(mongo, lecturers);

    private Fields sample(String end) {
        return new Fields("2024/2025", "II", 1, "Monday", "08:00", end, "A7 406",
                List.of("cosc 12033","BECS 12233"), "Networks", "LECTURE", "", List.of());
    }

    @Test void rejectsRemoteOrUntrustedWrites() {
        var remote = local();
        remote.setRemoteAddr("192.0.2.1");
        assertThrows(RuntimeException.class, () -> editor.create(remote, sample("09:00")));
        var other = local();
        other.removeHeader("Origin");
        other.addHeader("Origin", "https://example.org");
        assertThrows(RuntimeException.class, () -> editor.delete(other, "s1", 0));
        verifyNoInteractions(mongo);
    }

    @Test void rejectsInvalidInterval() {
        var problem = assertThrows(RuntimeException.class, () -> editor.create(local(), sample("07:59")));
        assertEquals("End time must be after start time.", problem.getMessage());
        verifyNoInteractions(mongo);
    }

    @Test void createsReferenceOnlyAndGuardsChanges() {
        when(mongo.insert(any(ReferenceSession.class))).thenAnswer(call -> call.getArgument(0));
        var created = editor.create(local(), sample("09:00"));
        assertEquals(List.of("COSC 12033", "BECS 12233"), created.moduleCodes());
        assertEquals("MONDAY", created.dayOfWeek());
        assertTrue(created.simulationOnly());
        assertFalse(created.facultyAuthorizedForLiveUse());
        when(mongo.findById(created.id(), ReferenceSession.class)).thenReturn(created);
        var stale = assertThrows(RuntimeException.class, () -> editor.delete(local(), created.id(), 0));
        assertTrue(stale.getMessage().contains("changed"));
        when(mongo.exists(any(Query.class), eq(SimulationScenario.class))).thenReturn(true);
        var used = assertThrows(RuntimeException.class, () -> editor.update(local(), created.id(), 1, sample("10:00")));
        assertTrue(used.getMessage().contains("simulation"));
    }
}
