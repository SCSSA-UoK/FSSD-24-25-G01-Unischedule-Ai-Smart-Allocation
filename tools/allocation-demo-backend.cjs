const { createApp } = require('../services/allocation-service/src/app');
const { PlatformReferenceClient } = require('../services/allocation-service/src/clients/platform-reference-client');

// This entry point deliberately constructs the real fixture app without configuration
// loaders or a run store. It never opens MongoDB or loads the repository's root .env.
async function startDemoBackend({ port = 4001 } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The demo Allocation port must be from 1 to 65535.');
  const referenceClient = new PlatformReferenceClient({ baseUrl: 'http://127.0.0.1:8081', timeoutMs: 5000 });
  const app = createApp({ referenceClient, fixtureDemoExplicit: true });
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(port, '127.0.0.1');
    listener.once('error', reject);
    listener.once('listening', () => {
      listener.removeListener('error', reject);
      resolve(listener);
    });
  });
  return server;
}

if (require.main === module) {
  const rawPort = process.env.ALLOCATION_PORT ?? '4001';
  if (!/^\d+$/.test(rawPort)) {
    console.error('The demo Allocation port must be from 1 to 65535.');
    process.exitCode = 1;
  } else {
    startDemoBackend({ port: Number(rawPort) }).then((server) => {
      console.log(`Allocation demo listening on 127.0.0.1:${rawPort}. Fixture data; run storage disabled.`);
      let closing = false;
      const shutdown = () => {
        if (closing) return;
        closing = true;
        server.close((error) => {
          if (error) { console.error('The Allocation demo could not close cleanly.'); process.exitCode = 1; }
          if (process.connected) process.disconnect();
        });
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
      if (process.connected) process.on('message', message => {
        if (message?.type === 'unischedule:stop') shutdown();
      });
      server.on('error', () => {
        console.error('The Allocation demo HTTP server failed.');
        process.exitCode = 1;
        shutdown();
      });
    }).catch(() => {
      console.error('The Allocation demo could not start. Check that its port is free and dependencies are installed.');
      process.exitCode = 1;
    });
  }
}

module.exports = { startDemoBackend };
