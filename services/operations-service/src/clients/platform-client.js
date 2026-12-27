const crypto = require('node:crypto');
const { loadConfig } = require('../config/env');

class PlatformClient {
  constructor({ config = loadConfig(), fetchImpl = global.fetch } = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.mockApplications = new Map();
  }

  async registerConstraint({ scenarioId, scenarioRevision, disruption, traceId = null }) {
    if (this.config.useMockClients) {
      return this.mockRegisterConstraint({ scenarioRevision, disruption });
    }

    const url = `${this.config.platformBaseUrl}/api/scenarios/${encodeURIComponent(scenarioId)}/constraints`;
    const body = {
      type: disruption.type,
      lecturerId: disruption.lecturerId,
      roomId: disruption.roomId,
      startAt: disruption.startAt,
      endAt: disruption.endAt,
      disruptionId: disruption.disruptionId,
      scenarioRevision
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(traceId ? { 'X-Trace-Id': traceId } : {})
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      if (!response.ok) {
        const error = new Error(`Platform constraint sync failed with status ${response.status}.`);
        error.status = response.status === 409 ? 409 : 503;
        error.code = response.status === 409 ? 'STALE_SCENARIO' : 'PLATFORM_UNAVAILABLE';
        throw error;
      }

      const data = await response.json();
      return {
        constraintId: data.constraintId,
        scenarioRevision: data.scenarioRevision,
        isMock: false,
        mode: 'live'
      };
    } catch (error) {
      if (error.name === 'AbortError') {
        const timeoutError = new Error('Platform constraint sync timed out.');
        timeoutError.status = 504;
        timeoutError.code = 'PLATFORM_TIMEOUT';
        throw timeoutError;
      }
      if (error.status) {
        throw error;
      }
      const depError = new Error('Unable to reach Platform service for constraint sync.');
      depError.status = 503;
      depError.code = 'PLATFORM_UNAVAILABLE';
      throw depError;
    } finally {
      clearTimeout(timer);
    }
  }

  // Simulated constraint registration for independent local development.
  mockRegisterConstraint({ scenarioRevision, disruption }) {
    if (disruption.lecturerId === 'SIMULATE_SYNC_FAIL' || disruption.roomId === 'SIMULATE_SYNC_FAIL') {
      const error = new Error('Simulated platform constraint sync failure.');
      error.status = 503;
      error.code = 'CONSTRAINT_SYNC_FAILED';
      throw error;
    }

    return {
      constraintId: `mock-constraint-${crypto.randomUUID().slice(0, 8)}`,
      scenarioRevision: scenarioRevision + 1,
      isMock: true,
      mode: 'mock'
    };
  }

  async applyApprovedPlan({
    scenarioId,
    scenarioRevision,
    decisionId,
    recoveryPlanId,
    candidateId,
    moves,
    idempotencyKey,
    traceId = null
  }) {
    if (this.config.useMockClients) {
      return this.mockApplyApprovedPlan({
        scenarioId,
        scenarioRevision,
        decisionId,
        recoveryPlanId,
        idempotencyKey
      });
    }

    const url = `${this.config.platformBaseUrl}/api/scenarios/${encodeURIComponent(scenarioId)}/apply`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
          ...(traceId ? { 'X-Trace-Id': traceId } : {})
        },
        body: JSON.stringify({
          scenarioRevision,
          decisionId,
          recoveryPlanId,
          candidateId,
          moves
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        const error = new Error(`Platform apply failed with status ${response.status}.`);
        if (response.status === 409) {
          error.status = 409;
          error.code = 'STALE_SCENARIO';
        } else if (response.status === 422) {
          error.status = 422;
          error.code = 'VALIDATION_FAILED';
        } else {
          error.status = 503;
          error.code = 'PLATFORM_UNAVAILABLE';
        }
        throw error;
      }

      const data = await response.json();
      return {
        applicationId: data.applicationId,
        scenarioId: data.scenarioId || scenarioId,
        previousRevision: data.previousRevision ?? scenarioRevision,
        scenarioRevision: data.scenarioRevision,
        status: data.status || 'applied',
        isMock: false,
        mode: 'live'
      };
    } catch (error) {
      if (error.name === 'AbortError') {
        const timeoutError = new Error('Platform apply timed out. Outcome requires reconciliation.');
        timeoutError.status = 504;
        timeoutError.code = 'PLATFORM_TIMEOUT';
        throw timeoutError;
      }
      if (error.status) {
        throw error;
      }
      const depError = new Error('Unable to reach Platform service to apply recovery plan.');
      depError.status = 503;
      depError.code = 'PLATFORM_UNAVAILABLE';
      throw depError;
    } finally {
      clearTimeout(timer);
    }
  }

  // Simulated platform application with idempotency tracking for local tests.
  mockApplyApprovedPlan({ scenarioId, scenarioRevision, idempotencyKey }) {
    if (this.mockApplications.has(idempotencyKey)) {
      return this.mockApplications.get(idempotencyKey);
    }

    if (scenarioId === 'scenario-stale-apply') {
      const error = new Error('Scenario revision changed before application.');
      error.status = 409;
      error.code = 'STALE_SCENARIO';
      throw error;
    }

    if (scenarioId === 'scenario-timeout-apply') {
      const error = new Error('Simulated platform apply timeout. Reconciliation required.');
      error.status = 504;
      error.code = 'PLATFORM_TIMEOUT';
      throw error;
    }

    if (scenarioId === 'scenario-fail-apply') {
      const error = new Error('Simulated platform apply failure.');
      error.status = 503;
      error.code = 'PLATFORM_UNAVAILABLE';
      throw error;
    }

    const receipt = {
      applicationId: `application-${crypto.randomUUID().slice(0, 8)}`,
      scenarioId,
      previousRevision: scenarioRevision,
      scenarioRevision: scenarioRevision + 1,
      status: 'applied',
      isMock: true,
      mode: 'mock'
    };
    this.mockApplications.set(idempotencyKey, receipt);
    return receipt;
  }

  clearMockApplications() {
    this.mockApplications.clear();
  }
}

const platformClient = new PlatformClient();

module.exports = { PlatformClient, platformClient };
