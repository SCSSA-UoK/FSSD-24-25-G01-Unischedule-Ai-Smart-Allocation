const express = require('express');
const { getAnalytics } = require('../services/analytics');

function createAnalyticsRouter({ runStore } = {}) {
  const router = express.Router();
  router.get('/allocation/analytics', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.json(await getAnalytics(request.query, runStore));
  });
  return router;
}

module.exports = { createAnalyticsRouter };
