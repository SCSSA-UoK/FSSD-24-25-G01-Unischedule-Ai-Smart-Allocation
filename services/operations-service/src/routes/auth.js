const express = require('express');
const { loadConfig } = require('../config/env');
const { signAuthToken, resolveJwtSecret, normalizeRole } = require('../middleware/auth');

const ALLOWED_DEV_ROLES = new Set(['admin', 'administrator', 'operator', 'lecturer', 'student']);

function createAuthRouter({ configProvider = loadConfig } = {}) {
  const authRouter = express.Router();

  // Local mock-mode token issuer; disabled when USE_MOCK_CLIENTS=false.
  authRouter.post('/operations/auth/dev-token', (request, response, next) => {
    try {
      const config = configProvider();
      if (!config.useMockClients) {
        const notFound = new Error('Route not found.');
        notFound.status = 404;
        notFound.code = 'NOT_FOUND';
        throw notFound;
      }

      const role = normalizeRole(request.body?.role || 'admin');
      const userId = String(request.body?.userId || `${role}-demo-01`).trim();

      if (!ALLOWED_DEV_ROLES.has(role) || !userId) {
        const badRequest = new Error('Valid userId and role are required.');
        badRequest.status = 400;
        badRequest.code = 'VALIDATION_ERROR';
        throw badRequest;
      }

      const expiresInSeconds = 3600;
      const token = signAuthToken(
        { userId, role, expiresInSeconds },
        { secret: resolveJwtSecret(config) }
      );

      return response.status(200).json({
        token,
        tokenType: 'Bearer',
        userId,
        role,
        expiresInSeconds,
        isMockAuth: true
      });
    } catch (error) {
      return next(error);
    }
  });

  return authRouter;
}

const authRouter = createAuthRouter();

module.exports = { authRouter, createAuthRouter };
