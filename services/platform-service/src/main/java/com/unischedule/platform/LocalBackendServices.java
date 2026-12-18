package com.unischedule.platform;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/** Owns local Node backends only; deployed services can disable this component. */
@Component
@ConditionalOnProperty(name = "unischedule.local-services.enabled", havingValue = "true", matchIfMissing = true)
public class LocalBackendServices implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(LocalBackendServices.class);
    private final Environment environment;
    private final List<Process> children = new ArrayList<>();
    private volatile boolean running;

    public LocalBackendServices(Environment environment) {
        this.environment = environment;
    }

    static Path findRoot(Path start) {
        for (Path path = start.toAbsolutePath(); path != null; path = path.getParent()) {
            if (Files.isRegularFile(path.resolve("services/allocation-service/src/server.js"))
                    && Files.isRegularFile(path.resolve("services/facilities-service/src/server.js"))) return path;
        }
        throw new IllegalStateException("Cannot locate repository. Set unischedule.local-services.root to the repository directory.");
    }

    @Override
    public synchronized void start() {
        if (running) return;
        Path root = findRoot(Path.of(environment.getProperty("unischedule.local-services.root", System.getProperty("user.dir"))));
        String node = environment.getProperty("unischedule.local-services.node", "node");
        int allocationPort = port("ALLOCATION_PORT", 4001);
        int facilitiesPort = port("FACILITIES_PORT", 4002);
        if (allocationPort == facilitiesPort) throw new IllegalStateException("Backend ports must be different.");
        // Preflight both before starting anything. Never stop or reuse an unrelated listener.
        requireFree(allocationPort);
        requireFree(facilitiesPort);
        try {
            launch(root, node, "allocation-service", "ALLOCATION_PORT", allocationPort);
            launch(root, node, "facilities-service", "FACILITIES_PORT", facilitiesPort);
            if (children.stream().anyMatch(child -> !child.isAlive())) {
                throw new IllegalStateException("A backend exited during startup.");
            }
            running = true;
            for (Process child : children) child.onExit().thenRun(() -> {
                if (running) log.error("A local backend exited with code {}. Check its output and restart Platform.", child.exitValue());
            });
            log.info("Local Allocation and Facilities backends are ready. Start the frontend separately in apps/react-web.");
        } catch (Exception error) {
            stop();
            throw new IllegalStateException("Local backend startup failed. Check the backend output above; install Node dependencies and check database settings. Frontend startup is separate.", error);
        }
    }

    private int port(String key, int fallback) {
        int value = environment.getProperty(key, Integer.class, fallback);
        if (value < 1 || value > 65535) throw new IllegalStateException(key + " must be from 1 to 65535.");
        return value;
    }

    private static void requireFree(int port) {
        try (ServerSocket socket = new ServerSocket()) {
            socket.setReuseAddress(false);
            socket.bind(new InetSocketAddress("127.0.0.1", port));
        } catch (IOException error) {
            throw new IllegalStateException("Backend port " + port + " is occupied. Stop its old service terminal before starting Platform.", error);
        }
    }

    private void launch(Path root, String node, String service, String portKey, int port) throws Exception {
        Path directory = root.resolve("services").resolve(service);
        if (!Files.isDirectory(directory.resolve("node_modules"))) {
            throw new IllegalStateException("Install dependencies: npm ci --prefix services/" + service);
        }
        ProcessBuilder builder = new ProcessBuilder(node, "src/server.js").directory(directory.toFile()).inheritIO();
        builder.environment().put(portKey, Integer.toString(port));
        Process child = builder.start();
        children.add(child);
        log.info("Starting {} on port {}", service, port);
        long deadline = System.nanoTime() + Duration.ofSeconds(45).toNanos();
        while (System.nanoTime() < deadline) {
            if (!child.isAlive()) throw new IllegalStateException(service + " exited with code " + child.exitValue());
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress("127.0.0.1", port), 250);
                return;
            } catch (IOException ignored) {
                Thread.sleep(100);
            }
        }
        throw new IllegalStateException(service + " did not start listening within 45 seconds.");
    }

    @Override
    public synchronized void stop() {
        running = false;
        for (Process child : children.reversed()) {
            if (!child.isAlive()) continue;
            child.destroy();
            try {
                if (!child.waitFor(5, TimeUnit.SECONDS)) {
                    child.destroyForcibly();
                    child.waitFor(5, TimeUnit.SECONDS);
                }
            } catch (InterruptedException error) {
                child.destroyForcibly();
                Thread.currentThread().interrupt();
            }
        }
        children.clear();
    }

    @Override
    public boolean isRunning() { return running; }
}
