const express = require('express');
const { AllocationInputError } = require('../validation/allocation-input');
const { getReferenceSessions } = require('../services/reference-sessions');

function createReferenceRouter({ referenceClient } = {}) {
  const router = express.Router();
  router.get('/allocation/reference-sessions', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    if (Object.keys(request.query).length > 0) {
      throw new AllocationInputError(422, 'INVALID_INPUT', 'The reference catalogue does not accept query parameters.');
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    request.once('aborted', cancel);
    response.once('close', cancel);
    try {
      response.json(await getReferenceSessions(referenceClient, { signal: controller.signal }));
    } finally {
      request.removeListener('aborted', cancel);
      response.removeListener('close', cancel);
    }
  });
  return router;
}

module.exports = { createReferenceRouter };
