const { createApp } = require('./app');
const { loadConfig } = require('./config/env');
const { createValidationClientFromEnv } = require('./clients/platform-validation-client');
const { createRunStoreFromEnv } = require('./models/mongo-run-store');
const { createInputClientsFromEnv, isLiveInputClients } = require('./clients/live-input-clients');
const { createReferenceClientFromEnv } = require('./clients/platform-reference-client');

async function startServer({ env = process.env, envFile } = {}) {
  const config = loadConfig({ env, envFile });
  const clients = createInputClientsFromEnv(env);
  const referenceClient = createReferenceClientFromEnv(env);
  const validationClient = createValidationClientFromEnv(env);
  if (isLiveInputClients(clients) && validationClient && validationClient.origin !== clients.platformClient.origin) {
    throw new Error('Platform input and validation origins must match.');
  }
  const runStore = await createRunStoreFromEnv(env);
  // The input factory has already validated this live transport deadline.
  const dependencyOptions = isLiveInputClients(clients)
    ? { dependencyTimeoutMs: Number(env.ALLOCATION_DEPENDENCY_TIMEOUT_MS ?? '5000') } : undefined;
  const server = createApp({
    clients, validationClient, runStore, referenceClient, fixtureDemoExplicit: env.ALLOCATION_DATA_SOURCE === 'fixture',
    searchOptions: dependencyOptions, validationOptions: dependencyOptions,
  }).listen(config.port);
  server.once('listening', () => {
    console.log(`Allocation service listening on port ${config.port}. ${isLiveInputClients(clients) ? 'Live' : 'Fixture'} data mode.`);
  });

  server.on('error', async (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${config.port} is already in use. Set a different ALLOCATION_PORT.`);
    } else {
      console.error('Allocation service could not start.');
    }
    process.exitCode = 1;
    if (runStore) await runStore.close().catch(() => {});
    if (process.connected) process.disconnect();
  });

  let shuttingDown = false;
  function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(async (error) => {
      if (error) {
        console.error('Allocation service could not close cleanly.');
        process.exitCode = 1;
      }
      if (runStore) {
        try { await runStore.close(); } catch {
          console.error('Allocation result storage could not close cleanly.');
          process.exitCode = 1;
        }
      }
      if (process.connected) process.disconnect();
    });
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  if (process.connected) process.on('message', message => {
    if (message?.type === 'unischedule:stop') shutdown();
  });
  return server;
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { startServer };
