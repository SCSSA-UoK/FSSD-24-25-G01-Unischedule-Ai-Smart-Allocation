const express = require('express');
const { parseId } = require('../validation/allocation-input');
const { resolveFixtureClients } = require('../clients/scenario-fixture-clients');
const { getScenarioCatalog, getScenarioDetails } = require('../services/scenario-catalog');

function createScenarioRouter({ clients, searchOptions } = {}) {
  const router = express.Router();
  router.get('/allocation/scenarios', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.json(await getScenarioCatalog(clients, {
      dependencyTimeoutMs: searchOptions?.dependencyTimeoutMs,
    }));
  });
  router.get('/allocation/scenarios/:scenarioId', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const scenarioId = parseId(request.params.scenarioId);
    const selectedClients = clients === undefined ? resolveFixtureClients(scenarioId) : clients;
    response.json(await getScenarioDetails(scenarioId, selectedClients, {
      dependencyTimeoutMs: searchOptions?.dependencyTimeoutMs,
    }));
  });
  return router;
}

module.exports = { createScenarioRouter };
