const test = require('node:test');
const assert = require('node:assert/strict');
const { AgentClient } = require('../clients/agent-client');

function clientFor(plansResponse) {
  const calls = [];
  return { calls, client: new AgentClient({
    config: { useMockClients: false, agentBaseUrl: 'https://owned-agent.example.test' },
    fetchImpl: async url => {
      calls.push(url);
      return url.endsWith('/plans') ? plansResponse() : Response.json({ status: 'completed' });
    },
  }) };
}

test('an Agent plans failure cannot become a successful no-solution result', async () => {
  for (const status of [401, 404, 500, 503]) {
    const { client, calls } = clientFor(() => new Response('private provider details', { status }));
    await assert.rejects(client.getRunResult('outage-run'), error => {
      assert.equal(error.code, 'AGENT_UNAVAILABLE');
      assert.equal(error.status, 503);
      assert.doesNotMatch(error.message, /private provider details/);
      return true;
    });
    assert.equal(calls.length, 2);
  }
});

test('an explicit empty plan list is the no-solution case', async () => {
  for (const body of [[], { plans: [] }]) {
    const { client } = clientFor(() => Response.json(body));
    const result = await client.getRunResult('outage-run');
    assert.equal(result.status, 'no_solution');
    assert.deepEqual(result.plans, []);
    assert.equal(result.isMock, false);
  }
});

test('missing or invalid plan lists are an explicit provider contract error', async () => {
  for (const body of [{}, null, { plans: null }, { plans: 'not a list' }]) {
    const { client } = clientFor(() => Response.json(body));
    await assert.rejects(client.getRunResult('outage-run'), { code: 'AGENT_INVALID_RESPONSE', status: 502 });
  }
});

test('a completed plan is retained and a disconnected provider remains a failure', async () => {
  const plan = { recoveryPlanId: 'outage-test-plan', moves: [] };
  const { client } = clientFor(() => Response.json({ plans: [plan] }));
  assert.deepEqual((await client.getRunResult('outage-run')).plans, [plan]);
  const unavailable = clientFor(() => { throw new Error('owned simulated disconnect'); }).client;
  await assert.rejects(unavailable.getRunResult('outage-run'), { code: 'AGENT_UNAVAILABLE', status: 503 });
});
