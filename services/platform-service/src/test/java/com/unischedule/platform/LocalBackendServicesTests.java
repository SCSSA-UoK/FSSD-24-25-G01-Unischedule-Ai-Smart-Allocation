package com.unischedule.platform;

import static org.junit.jupiter.api.Assertions.*;

import java.net.ServerSocket;
import java.net.Socket;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.env.MockEnvironment;

class LocalBackendServicesTests {
    @TempDir Path root;

    private void service(String name, String source) throws Exception {
        Path directory = root.resolve("services").resolve(name);
        Files.createDirectories(directory.resolve("src"));
        Files.createDirectories(directory.resolve("node_modules"));
        Files.writeString(directory.resolve("src/server.js"), source);
    }

    private int freePort() throws Exception {
        try (ServerSocket socket = new ServerSocket(0)) { return socket.getLocalPort(); }
    }

    private MockEnvironment config(int allocation, int facilities) {
        return new MockEnvironment().withProperty("unischedule.local-services.root", root.toString())
            .withProperty("ALLOCATION_PORT", Integer.toString(allocation))
            .withProperty("FACILITIES_PORT", Integer.toString(facilities));
    }

    private void assertStopped(int port) throws Exception {
        for (int attempt = 0; attempt < 50; attempt++) {
            try (Socket socket = new Socket("127.0.0.1", port)) {
                Thread.sleep(100);
            } catch (IOException expected) { return; }
        }
        fail("Child listener remained active on " + port);
    }

    @Test void startsBothBackendsAndStopsOwnedProcesses() throws Exception {
        service("allocation-service", "require('node:net').createServer().listen(Number(process.env.ALLOCATION_PORT));");
        service("facilities-service", "require('node:net').createServer().listen(Number(process.env.FACILITIES_PORT));");
        int allocation = freePort();
        int facilities = freePort();
        while (facilities == allocation) facilities = freePort();
        LocalBackendServices services = new LocalBackendServices(config(allocation, facilities));
        try {
            services.start();
            assertTrue(services.isRunning());
            try (Socket first = new Socket("127.0.0.1", allocation);
                 Socket second = new Socket("127.0.0.1", facilities)) {
                assertTrue(first.isConnected() && second.isConnected());
            }
        } finally { services.stop(); }
        assertFalse(services.isRunning());
        assertStopped(allocation);
        assertStopped(facilities);
    }

    @Test void failedSecondBackendCleansUpFirst() throws Exception {
        service("allocation-service", "require('node:net').createServer().listen(Number(process.env.ALLOCATION_PORT));");
        service("facilities-service", "process.exit(1);");
        int allocation = freePort();
        int facilities = freePort();
        while (facilities == allocation) facilities = freePort();
        LocalBackendServices services = new LocalBackendServices(config(allocation, facilities));
        assertThrows(IllegalStateException.class, services::start);
        assertFalse(services.isRunning());
        assertStopped(allocation);
    }

    @Test void occupiedPortIsNotReusedOrStopped() throws Exception {
        service("allocation-service", "process.exit(1);");
        service("facilities-service", "process.exit(1);");
        try (ServerSocket existing = new ServerSocket(0)) {
            LocalBackendServices services = new LocalBackendServices(config(existing.getLocalPort(), freePort()));
            assertThrows(IllegalStateException.class, services::start);
            assertFalse(existing.isClosed());
        }
    }

    @Test void findsRepositoryFromServiceWorkingDirectory() throws Exception {
        service("allocation-service", "");
        service("facilities-service", "");
        assertEquals(root.toAbsolutePath(), LocalBackendServices.findRoot(root.resolve("services/platform-service")));
    }
}
