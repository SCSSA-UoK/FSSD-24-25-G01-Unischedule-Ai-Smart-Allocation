const path = require('node:path');
const dotenv = require('dotenv');

const ROOT_ENV_PATH = path.resolve(__dirname, '../../../../.env');

function loadConfig({ env = process.env, envFile = ROOT_ENV_PATH } = {}) {
  const result = dotenv.config({ path: envFile, processEnv: env, override: false, quiet: true });
  if (result.error && result.error.code !== 'ENOENT') {
    throw new Error('Unable to read root environment file.');
  }

  const uri = env.FACILITIES_MONGODB_URI ?? env.MONGODB_URI;
  try {
    const parsed = new URL(uri);
    if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) || !parsed.hostname) {
      throw new Error();
    }
  } catch {
    throw new Error('FACILITIES_MONGODB_URI must be a valid mongodb:// or mongodb+srv:// connection string.');
  }

  const dbName = env.FACILITIES_DB;
  if (typeof dbName !== 'string' || !/^[A-Za-z0-9_-]{1,63}$/.test(dbName)) {
    throw new Error('FACILITIES_DB must contain 1–63 letters, numbers, underscores or hyphens.');
  }

  const portValue = String(env.FACILITIES_PORT ?? '4002');
  const port = Number(portValue);
  if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('FACILITIES_PORT must be an integer from 1 to 65535.');
  }

  const editEnabled = env.FACILITIES_EDIT_ENABLED === '1';
  if (editEnabled && (env.NODE_ENV !== 'development'
      || !/^facilities_test_[A-Za-z0-9_-]+$/.test(dbName)
      || !/^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(env.FACILITIES_MONGODB_URI ?? ''))) {
    throw new Error('Facilities editing requires development mode, an explicit loopback MongoDB URI and a facilities_test_* database.');
  }
  if (editEnabled && port === 4002) throw new Error('Port 4002 is reserved for the normal read-only Facilities service.');
  const referenceFixtureUrl = editEnabled ? env.FACILITIES_REFERENCE_FIXTURE_URL : undefined;
  if (referenceFixtureUrl && !/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(referenceFixtureUrl)) {
    throw new Error('Facilities reference fixture must be an explicit loopback HTTP origin.');
  }
  const serviceToken = env.FACILITIES_SERVICE_TOKEN;
  if (serviceToken && !/^[^\s\x00-\x1f\x7f]+$/.test(serviceToken)) {
    throw new Error('FACILITIES_SERVICE_TOKEN must be a non-whitespace service credential.');
  }
  return { uri, dbName, port, editEnabled, referenceFixtureUrl, serviceToken };
}

module.exports = { loadConfig, ROOT_ENV_PATH };
