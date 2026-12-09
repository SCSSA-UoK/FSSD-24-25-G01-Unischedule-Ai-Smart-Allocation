const { getCaseHistory, generateOperationalReport } = require('../services/reports');

async function handleGetCaseHistory(request, response, next) {
  try {
    const { caseId } = request.params;
    const result = await getCaseHistory(caseId);
    return response.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

async function handleGetReports(request, response, next) {
  try {
    const { from, to } = request.query;
    if (from && Number.isNaN(Date.parse(from))) {
      const error = new Error('from must be a valid ISO-8601 date string.');
      error.status = 400;
      error.code = 'VALIDATION_ERROR';
      throw error;
    }
    if (to && Number.isNaN(Date.parse(to))) {
      const error = new Error('to must be a valid ISO-8601 date string.');
      error.status = 400;
      error.code = 'VALIDATION_ERROR';
      throw error;
    }

    const report = await generateOperationalReport({ from: from || null, to: to || null });
    return response.status(200).json(report);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  handleGetCaseHistory,
  handleGetReports
};
