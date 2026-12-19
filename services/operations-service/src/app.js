const express = require('express');
const { traceId } = require('./middleware/trace-id');
const { notFound, errorHandler } = require('./middleware/error-handler');
const { healthRouter } = require('./routes/health');
const { authRouter } = require('./routes/auth');
const { disruptionsRouter } = require('./routes/disruptions');
const { recoveryCasesRouter } = require('./routes/recovery-cases');
const { investigationsRouter } = require('./routes/investigations');
const { decisionsRouter } = require('./routes/decisions');
const { notificationsRouter } = require('./routes/notifications');
const { reportsRouter } = require('./routes/reports');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use((request, response, next) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    response.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Idempotency-Key, X-User-Id, X-Trace-Id'
    );
    if (request.method === 'OPTIONS') {
      return response.status(204).end();
    }
    return next();
  });
  app.use(traceId);
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter);
  app.use(authRouter);
  app.use(disruptionsRouter);
  app.use(recoveryCasesRouter);
  app.use(investigationsRouter);
  app.use(decisionsRouter);
  app.use(notificationsRouter);
  app.use(reportsRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
