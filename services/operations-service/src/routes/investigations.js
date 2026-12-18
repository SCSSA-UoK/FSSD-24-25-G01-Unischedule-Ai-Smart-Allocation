const express = require('express');
const { requireRecoveryRole, optionalAuthenticate } = require('../middleware/auth');
const {
  handleStartInvestigation,
  handleGetRecommendations
} = require('../controllers/investigations');

const investigationsRouter = express.Router();

investigationsRouter.post(
  '/operations/cases/:caseId/investigations',
  requireRecoveryRole,
  handleStartInvestigation
);
investigationsRouter.get(
  '/operations/cases/:caseId/recommendations',
  optionalAuthenticate,
  handleGetRecommendations
);

module.exports = { investigationsRouter };
