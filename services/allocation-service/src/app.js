const express = require('express');
const { healthRouter } = require('./routes/health');
const { createCandidateRouter } = require('./routes/candidates');
const { createResultRouter } = require('./routes/results');
const { createScenarioRouter } = require('./routes/scenarios');
const { createAnalyticsRouter } = require('./routes/analytics');
const { createReferenceRouter } = require('./routes/reference-sessions');
const { isLiveInputClients } = require('./clients/live-input-clients');
const { PlatformValidationClient } = require('./clients/platform-validation-client');
const { traceId } = require('./middleware/trace-id');
const { notFound, errorHandler } = require('./middleware/error-handler');

function createApp({ clients, searchOptions, validationClient, validationOptions, runStore, referenceClient, fixtureDemoExplicit = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(traceId);
  app.use((request, response, next) => {
    const live = isLiveInputClients(clients);
    response.set('X-Allocation-Data-Source', live ? 'live' : 'fixture');
    response.set('X-Allocation-Demo-Explicit', !live && fixtureDemoExplicit === true ? 'true' : 'false');
    response.set('X-Allocation-Validation-Configured', live && validationClient instanceof PlatformValidationClient
      && validationClient.origin === clients.platformClient.origin ? 'true' : 'false');
    if (request.method === 'POST') {
      response.set('X-Allocation-Persistence', runStore ? 'enabled' : 'disabled');
    }
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use(healthRouter);
  app.use(createScenarioRouter({ clients, searchOptions }));
  app.use(createCandidateRouter({ clients, searchOptions, validationClient, validationOptions, runStore }));
  app.use(createResultRouter({ runStore }));
  app.use(createAnalyticsRouter({ runStore }));
  app.use(createReferenceRouter({ referenceClient }));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
