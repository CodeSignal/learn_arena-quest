// Prepares a fresh Grafana for the sandbox. Safe to run again: everything is
// created only if it is missing, so whatever has been changed since is kept.
//
//   1. The data source over the analytics database, read-only.
//   2. The player and live-event dashboards.
//   With OBSERVABILITY=true, where Prometheus and Loki run:
//   3. Their two data sources.
//   4. The services dashboard.
//   5. The alerts over the services' metrics. They show in Grafana under
//      Alerting; no contact point is set up, so nothing is ever sent anywhere.
//      Each is checked every 10 seconds and fires after 20 seconds of being
//      true, so a fault switched on with `make fault` shows up within about
//      a minute.
//
// Grafana itself is the image its makers publish, configured by environment
// alone. Everything here goes through Grafana's own API, so what this creates
// can be opened, changed, and saved in Grafana like anything made by hand.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** Its own name in Docker Compose; one shared host elsewhere. */
const hostOf = (variable, name) => process.env[variable] || process.env.SINGLE_HOST || name;
const api = `http://${hostOf('GRAFANA_HOST', 'grafana')}:3001`;
const user = process.env.GRAFANA_ADMIN_USER;
const password = process.env.GRAFANA_ADMIN_PASSWORD;
const observability = process.env.OBSERVABILITY === 'true';
const READY_TIMEOUT_MS = 300_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, path, body, headers = {}) {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`,
      'content-type': 'application/json',
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  return response;
}

/** Sends a request that must succeed, or stops with what Grafana said. */
async function must(method, path, body, headers) {
  const response = await call(method, path, body, headers);
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${String(response.status)} ${await response.text()}`);
  }
  return response;
}

async function exists(path) {
  const response = await call('GET', path);
  if (response.status === 404) {
    return false;
  }
  if (!response.ok) {
    throw new Error(`GET ${path}: ${String(response.status)} ${await response.text()}`);
  }
  return true;
}

/** Grafana takes a while to start, and nothing orders the services. */
async function waitForGrafana() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let told = false;
  for (;;) {
    try {
      // Answers only once Grafana is up and has created its administrator.
      if ((await call('GET', '/api/org')).ok) {
        return;
      }
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) {
      throw new Error('grafana did not become ready');
    }
    if (!told) {
      console.log('grafana is not ready yet; waiting for it');
      told = true;
    }
    await sleep(2000);
  }
}

async function dataSource(definition) {
  if (await exists(`/api/datasources/uid/${definition.uid}`)) {
    return;
  }
  await must('POST', '/api/datasources', { access: 'proxy', ...definition });
  console.log(`created data source ${definition.name}`);
}

async function dashboard(file) {
  const definition = JSON.parse(await readFile(join(here, 'dashboards', file), 'utf8'));
  if (await exists(`/api/dashboards/uid/${definition.uid}`)) {
    return;
  }
  await must('POST', '/api/dashboards/db', {
    dashboard: { ...definition, id: null },
    overwrite: false,
    message: 'Created with the sandbox',
  });
  console.log(`created dashboard ${definition.title}`);
}

async function alerts() {
  const { folder, group, interval, rules } = JSON.parse(
    await readFile(join(here, 'alerts.json'), 'utf8'),
  );
  if (!(await exists(`/api/folders/${folder.uid}`))) {
    await must('POST', '/api/folders', folder);
  }
  const path = `/api/v1/provisioning/folder/${folder.uid}/rule-groups/${group}`;
  if (await exists(path)) {
    return;
  }
  await must(
    'PUT',
    path,
    {
      title: group,
      folderUid: folder.uid,
      interval,
      rules: rules.map((rule) => ({ ...rule, orgID: 1, folderUID: folder.uid, ruleGroup: group })),
    },
    // Without this Grafana locks the rules against changes made on its screens.
    { 'x-disable-provenance': 'true' },
  );
  console.log(`created ${String(rules.length)} alert rules in "${folder.title}"`);
}

await waitForGrafana();

// Grafana reads the analytics database as the role that may only read.
await dataSource({
  name: 'Arena Quest',
  uid: 'arena-pg',
  type: 'postgres',
  isDefault: true,
  url: `${hostOf('POSTGRES_HOST', 'postgres')}:5432`,
  user: process.env.ANALYTICS_READER_USER,
  secureJsonData: { password: process.env.ANALYTICS_READER_PASSWORD },
  jsonData: { database: process.env.ANALYTICS_DB, sslmode: 'disable', postgresVersion: 1600 },
});
await dashboard('arena-players.json');
await dashboard('arena-live.json');

if (observability) {
  // Both are on the sandbox's own network.
  await dataSource({
    name: 'Prometheus',
    uid: 'arena-prom',
    type: 'prometheus',
    url: `http://${hostOf('PROMETHEUS_HOST', 'prometheus')}:9090`,
    jsonData: { timeInterval: '5s' },
  });
  await dataSource({
    name: 'Loki',
    uid: 'arena-loki',
    type: 'loki',
    url: `http://${hostOf('LOKI_HOST', 'loki')}:3100`,
  });
  await dashboard('operations/arena-services.json');
  await alerts();
}
console.log('grafana is ready');

// A container that exits may be started again by whatever runs it. With
// KEEP_RUNNING=true this one stays, doing nothing, once its work is done.
if (process.env.KEEP_RUNNING === 'true') {
  console.log('done; staying up because KEEP_RUNNING is set');
  await new Promise(() => undefined);
}
