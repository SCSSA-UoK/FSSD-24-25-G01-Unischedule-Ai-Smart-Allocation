const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../app');
const { PlatformSnapshotClient, FacilitiesSnapshotClient } = require('../clients/live-input-clients');
const { PlatformValidationClient } = require('../clients/platform-validation-client');

function liveClients(fetchImpl = async () => { throw Error('No network request expected.'); }) {
  return {
    platformClient: new PlatformSnapshotClient({ baseUrl: 'https://platform.example.test', serviceToken: 'unit-platform-token', fetchImpl }),
    facilitiesClient: new FacilitiesSnapshotClient({ baseUrl: 'https://facilities.example.test', serviceToken: 'unit-facilities-token', fetchImpl }),
  };
}

function assertHeaders(response, source, demo, validation) {
  assert.equal(response.headers['x-allocation-data-source'], source);
  assert.equal(response.headers['x-allocation-demo-explicit'], String(demo));
  assert.equal(response.headers['x-allocation-validation-configured'], String(validation));
}

test('compatibility fixture defaults are labelled without claiming an explicit demonstration selection', async () => {
  const response = await request(createApp()).get('/health').expect(200);
  assertHeaders(response, 'fixture', false, false);
});

test('fixture demo selection requires a server boolean and cannot be supplied by request headers', async () => {
  for (const value of [false, 'true', 1]) {
    const response = await request(createApp({ fixtureDemoExplicit: value })).get('/health')
      .set('X-Allocation-Data-Source', 'live').set('X-Allocation-Demo-Explicit', 'true')
      .set('X-Allocation-Validation-Configured', 'true').expect(200);
    assertHeaders(response, 'fixture', false, false);
  }
  assertHeaders(await request(createApp({ fixtureDemoExplicit: true })).get('/health').expect(200), 'fixture', true, false);
});

test('live source labels require the actual input adapters and never claim fixture demonstration mode', async () => {
  assertHeaders(await request(createApp({ clients: liveClients(), fixtureDemoExplicit: true })).get('/health').expect(200), 'live', false, false);
  assertHeaders(await request(createApp({ clients: {
    platformClient: { source: 'live' }, facilitiesClient: { source: 'live' },
  } })).get('/health').expect(200), 'fixture', false, false);
});

test('validation configuration metadata requires actual live inputs and a same-origin actual validator', async () => {
  const clients = liveClients();
  const sameOrigin = new PlatformValidationClient({ baseUrl: 'https://platform.example.test', serviceToken: 'unit-validation-token' });
  const otherOrigin = new PlatformValidationClient({ baseUrl: 'https://different.example.test', serviceToken: 'unit-validation-token' });
  for (const [options, source, configured] of [
    [{ clients, validationClient: sameOrigin }, 'live', true],
    [{ clients, validationClient: otherOrigin }, 'live', false],
    [{ clients, validationClient: { source: 'platform', origin: clients.platformClient.origin } }, 'live', false],
    [{ validationClient: sameOrigin }, 'fixture', false],
  ]) assertHeaders(await request(createApp(options)).get('/health').expect(200), source, false, configured);
});

test('source metadata is present on route, parser, media-type and dependency failures', async () => {
  const app = createApp({ fixtureDemoExplicit: true });
  const responses = [
    await request(app).get('/missing').expect(404),
    await request(app).post('/allocation/candidates').set('Content-Type', 'application/json').send('{').expect(400),
    await request(app).post('/allocation/candidates').set('Content-Type', 'text/plain').send('{}').expect(415),
    await request(app).get('/allocation/reference-sessions').expect(503),
    await request(app).post('/allocation/candidates').set('Content-Type', 'application/json')
      .send(JSON.stringify({ padding: 'x'.repeat(110 * 1024) })).expect(413),
  ];
  for (const response of responses) assertHeaders(response, 'fixture', true, false);
});

test('configured live headers remain truthful when the peer API is missing rather than falling back to fixtures', async () => {
  const clients = liveClients(async () => new Response('Private provider body', { status: 404 }));
  const validationClient = new PlatformValidationClient({ baseUrl: clients.platformClient.origin, serviceToken: 'unit-validation-token' });
  const response = await request(createApp({ clients, validationClient, fixtureDemoExplicit: true }))
    .get('/allocation/scenarios').expect(503);
  assertHeaders(response, 'live', false, true);
  assert.equal(response.body.code, 'DEPENDENCY_API_MISSING');
  assert.deepEqual(response.body.details, { provider: 'platform' });
  assert.equal(response.body.scenarios, undefined);
  assert.doesNotMatch(JSON.stringify(response.body), /Private provider body|unit-validation-token/);
});
