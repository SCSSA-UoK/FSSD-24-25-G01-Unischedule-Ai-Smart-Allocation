const express = require('express');
const { handleGetCaseHistory, handleGetReports } = require('../controllers/reports');

const reportsRouter = express.Router();

reportsRouter.get('/operations/cases/:caseId/history', handleGetCaseHistory);
reportsRouter.get('/operations/reports', handleGetReports);

module.exports = { reportsRouter };
