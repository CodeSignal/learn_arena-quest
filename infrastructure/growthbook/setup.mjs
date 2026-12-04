// Prepares a fresh GrowthBook for the game. Safe to run again: everything is
// created only if it is missing.
//
//   1. The first account (GrowthBook has none until someone signs up).
//   2. A data source: the analytics database, read-only.
//   3. Fact tables and metrics over the game's events.
//   4. The coin-reward-test experiment, running since the first player was
//      put in it.
//   5. The game's feature flags. arena.coin_multiplier is driven by the
//      experiment.
//   6. A client key for the game. A client key is public: it can only read
//      flag values. The sandbox's own API looks it up in GrowthBook by name.
//   7. A first set of results for the experiment.
//
// Everything goes through the API that GrowthBook's own screens use, so what
// this creates is exactly what those screens would have created.
/** Its own name in Docker Compose; one shared host elsewhere. */
const hostOf = (variable, name) => process.env[variable] || process.env.SINGLE_HOST || name;
const api = `http://${hostOf('GROWTHBOOK_HOST', 'growthbook')}:3210`;
const email = process.env.GROWTHBOOK_ADMIN_EMAIL;
const password = process.env.GROWTHBOOK_ADMIN_PASSWORD;
const database = {
  // As GrowthBook's own container reaches the database.
  host: hostOf('POSTGRES_HOST', 'postgres'),
  name: process.env.ANALYTICS_DB,
  user: process.env.ANALYTICS_READER_USER,
  password: process.env.ANALYTICS_READER_PASSWORD,
};

const SDK_NAME = 'arena-quest-game';
const DATA_SOURCE = 'Arena Quest analytics';
/** GrowthBook's name for the kind of id an experiment assigns by. */
const PLAYER = 'player_id';
const EXPERIMENT_KEY = 'coin-reward-test';
const RESULTS_TIMEOUT_MS = 120_000;

/** Who was put in which group of which A/B test, and when first. */
const EXPOSURE_QUERY = `SELECT
  e.player_id,
  e.first_exposed_at AS timestamp,
  e.experiment_id,
  e.variant AS variation_id,
  p.source
FROM experiment_exposures e
JOIN players p ON p.player_id = e.player_id`;

/** Each is a query over a view of the analytics database (docs/analytics-data.md). */
const FACT_TABLES = [
  {
    name: 'Rounds',
    description: 'One row per round started. Abandoned rounds have no coins and are not finished.',
    sql: `SELECT
  player_id,
  started_at AS timestamp,
  session_id,
  source,
  outcome,
  (outcome <> 'abandoned')::int AS finished,
  coalesce(coins, 0) AS coins,
  coalesce(kills, 0) AS kills,
  coalesce(duration_seconds, 0) AS duration_seconds
FROM sessions
WHERE started_at IS NOT NULL`,
  },
  {
    name: 'Purchases',
    description: 'One row per upgrade bought at the base with coins.',
    sql: `SELECT
  player_id,
  occurred_at AS timestamp,
  source,
  upgrade_id,
  kind,
  cost
FROM purchases
WHERE cost > 0`,
  },
  {
    name: 'Player retention',
    description:
      'One row per player: whether they came back 1, 7, and 14 days after their first day, and whether that day has happened yet (known).',
    sql: `SELECT
  player_id,
  last_seen_at AS timestamp,
  source,
  day1_known,
  day1_returned,
  day7_known,
  day7_returned,
  day14_known,
  day14_returned
FROM player_retention`,
  },
];

const sum = (table, column) => ({ table, column, aggregation: 'sum' });
const rows = (table) => ({ table, column: '$$count' });

/**
 * Shown as a percentage. GrowthBook shows no result for a metric until each
 * group's total reaches the minimum, 150 by default; with a thousand players,
 * about a hundred per group come back on day 7, so the minimum is lowered.
 */
const RETENTION_SETTINGS = { displayAsPercentage: true, minSampleSize: 50 };

/**
 * Retention is a ratio, not GrowthBook's own retention metric type, for two
 * reasons: that type needs a paid plan, and it counts everyone who has not
 * come back yet as lost, including players whose day 7 has not happened.
 */
const METRICS = [
  {
    name: 'Day-7 retention',
    description:
      'Of the players whose day 7 has happened, the share who played exactly 7 days after their first day.',
    metricType: 'ratio',
    numerator: sum('Player retention', 'day7_returned'),
    denominator: sum('Player retention', 'day7_known'),
    settings: RETENTION_SETTINGS,
    role: 'goal',
  },
  {
    name: 'Day-1 retention',
    description:
      'Of the players whose day 1 has happened, the share who played the day after their first day.',
    metricType: 'ratio',
    numerator: sum('Player retention', 'day1_returned'),
    denominator: sum('Player retention', 'day1_known'),
    settings: RETENTION_SETTINGS,
    role: 'secondary',
  },
  {
    name: 'Rounds per player',
    description: 'How many rounds a player started.',
    metricType: 'mean',
    numerator: rows('Rounds'),
    role: 'secondary',
  },
  {
    name: 'Coins per finished round',
    description: 'Coins earned in finished rounds, divided by the number of finished rounds.',
    metricType: 'ratio',
    numerator: sum('Rounds', 'coins'),
    denominator: sum('Rounds', 'finished'),
    role: 'secondary',
  },
  {
    name: 'Coins spent per player',
    description: 'Coins a player spent on upgrades at the base.',
    metricType: 'mean',
    numerator: sum('Purchases', 'cost'),
    role: 'secondary',
  },
  {
    name: 'Round length (seconds)',
    description: 'Seconds played in finished rounds, divided by the number of finished rounds.',
    metricType: 'ratio',
    numerator: sum('Rounds', 'duration_seconds'),
    denominator: sum('Rounds', 'finished'),
    role: 'guardrail',
  },
];

/** The settings GrowthBook's "new metric" form fills in. */
const METRIC_DEFAULTS = {
  inverse: false,
  windowSettings: {
    type: '',
    windowUnit: 'days',
    windowValue: 3,
    delayUnit: 'hours',
    delayValue: 0,
  },
  cappingSettings: { type: '', value: 0 },
  priorSettings: { override: false, proper: false, mean: 0, stddev: 0.3 },
  maxPercentChange: 0.5,
  minPercentChange: 0.005,
  minSampleSize: 150,
  targetMDE: 0.1,
  regressionAdjustmentOverride: false,
  regressionAdjustmentEnabled: false,
  regressionAdjustmentDays: 14,
  metricAutoSlices: [],
  quantileSettings: null,
  funnelSettings: null,
};

/** The flags the game reads. Each default leaves the game exactly as it is without GrowthBook. */
const FEATURES = [
  {
    id: 'arena.double_coins',
    description: 'Doubles the coins every enemy drops.',
    valueType: 'boolean',
    defaultValue: 'false',
  },
  {
    id: 'arena.config',
    description:
      'Remote configuration. A JSON object of gameplay settings to override, for example {"surgeStartSeconds": 120}. The game clamps every value to its allowed range.',
    valueType: 'json',
    defaultValue: '{}',
  },
  {
    id: 'arena.coin_multiplier',
    description:
      'Multiplies the coins every enemy drops. Driven by the coin-reward-test experiment: half of players get 1, half get 1.5.',
    valueType: 'number',
    defaultValue: '1',
    // One value per group of the experiment, in order.
    experimentValues: ['1', '1.5'],
  },
];

async function call(method, path, body, headers = {}) {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON; the status is enough.
  }
  return { ok: response.ok, status: response.status, json };
}

function fail(step, result) {
  // GrowthBook's own message says what was wrong with the request. It never
  // contains the values that were sent.
  const reason = typeof result?.json?.message === 'string' ? `: ${result.json.message}` : '';
  console.error(`growthbook setup failed at ${step}: http ${String(result?.status)}${reason}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  GROWTHBOOK_ADMIN_EMAIL: email,
  GROWTHBOOK_ADMIN_PASSWORD: password,
  ANALYTICS_DB: database.name,
  ANALYTICS_READER_USER: database.user,
  ANALYTICS_READER_PASSWORD: database.password,
})) {
  if (!value) {
    console.error(`${name} is required`);
    process.exit(1);
  }
}

// ---- 1. The account ----
// GrowthBook may still be starting: nothing orders the services where they
// all start at once. Keep asking for five minutes.
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let orgs = { ok: false, status: 0, json: null };
for (let attempt = 1; attempt <= 100 && !orgs.ok; attempt += 1) {
  try {
    orgs = await call('GET', '/auth/hasorgs');
  } catch {
    // Not answering yet.
  }
  if (!orgs.ok) {
    if (attempt === 1) console.log('growthbook is not ready yet; waiting for it');
    await pause(3000);
  }
}
if (!orgs.ok) fail('hasorgs', orgs);
const auth = orgs.json?.hasOrganizations
  ? await call('POST', '/auth/login', { email, password })
  : await call('POST', '/auth/firsttime', {
      email,
      password,
      name: 'Arena Quest Admin',
      companyname: 'Arena Quest',
    });
if (!auth.ok || !auth.json?.token) fail('sign-in', auth);
const bearer = { Authorization: `Bearer ${auth.json.token}` };

const user = await call('GET', '/user', undefined, bearer);
const organization = user.json?.organizations?.[0]?.id;
if (!user.ok || !organization) fail('organization', user);
const headers = { ...bearer, 'X-Organization': organization };

// ---- 2. The data source ----
const sources = await call('GET', '/datasources', undefined, headers);
if (!sources.ok) fail('data sources', sources);
let dataSource = (sources.json?.datasources ?? []).find(
  (source) => source.name === DATA_SOURCE,
)?.id;
if (!dataSource) {
  const created = await call(
    'POST',
    '/datasources',
    {
      name: DATA_SOURCE,
      description:
        "The game's events and the views over them. GrowthBook reads with a role that cannot change anything.",
      type: 'postgres',
      params: {
        host: database.host,
        port: 5432,
        user: database.user,
        password: database.password,
        database: database.name,
        ssl: false,
        defaultSchema: 'public',
      },
      settings: {
        userIdTypes: [{ userIdType: PLAYER, description: 'One player of the game' }],
        queries: {
          exposure: [
            {
              id: PLAYER,
              name: 'Players in A/B tests',
              description: 'From the experiment_exposed events the game sends.',
              userIdType: PLAYER,
              query: EXPOSURE_QUERY,
              dimensions: ['source'],
            },
          ],
        },
      },
    },
    headers,
  );
  dataSource = created.json?.id;
  if (!created.ok || !dataSource) fail('data source', created);
  console.log('created the data source');
}

/** Runs one query through GrowthBook, as its SQL editor would. */
async function query(sql) {
  const result = await call(
    'POST',
    '/query/test',
    { query: sql, datasourceId: dataSource },
    headers,
  );
  if (!result.ok || result.json?.error || !Array.isArray(result.json?.results)) {
    fail('query', { status: result.status, json: { message: result.json?.error } });
  }
  return result.json.results;
}

// The views are created by the event collector and the simulated players are
// loaded after that. Wait for both, so the fact tables can read their columns
// and the experiment starts on the day of its first player. After three
// minutes without them, carry on: the experiment then starts today.
for (let attempt = 1; attempt <= 60; attempt += 1) {
  const ready = await call(
    'POST',
    '/query/test',
    { query: 'SELECT count(*) AS loaded FROM datasets', datasourceId: dataSource },
    headers,
  );
  if (Number(ready.json?.results?.[0]?.loaded ?? 0) > 0) break;
  if (attempt === 1) console.log('the simulated players are not loaded yet; waiting for them');
  await pause(3000);
}

// ---- 3. Fact tables and metrics ----
const existingTables = await call('GET', '/fact-tables', undefined, headers);
if (!existingTables.ok) fail('fact tables', existingTables);
const tableIds = new Map(
  (existingTables.json?.factTables ?? [])
    .filter((table) => table.datasource === dataSource)
    .map((table) => [table.name, table.id]),
);
for (const table of FACT_TABLES) {
  if (tableIds.has(table.name)) continue;
  const created = await call(
    'POST',
    '/fact-tables',
    {
      name: table.name,
      description: table.description,
      sql: table.sql,
      datasource: dataSource,
      userIdTypes: [PLAYER],
      eventName: '',
      tags: [],
      projects: [],
      // Left empty so GrowthBook runs the query and reads the columns itself.
      columns: [],
    },
    headers,
  );
  const id = created.json?.factTable?.id;
  if (!created.ok || !id) fail(`fact table ${table.name}`, created);
  tableIds.set(table.name, id);
  console.log(`created fact table ${table.name}`);
}

const definitions = await call('GET', '/organization/definitions', undefined, headers);
if (!definitions.ok) fail('definitions', definitions);
const metricIds = new Map(
  (definitions.json?.factMetrics ?? [])
    .filter((metric) => metric.datasource === dataSource)
    .map((metric) => [metric.name, metric.id]),
);
const column = (ref) => {
  const factTableId = tableIds.get(ref.table);
  return {
    factTableId,
    column: ref.column,
    ...(ref.aggregation ? { aggregation: ref.aggregation } : {}),
  };
};
for (const metric of METRICS) {
  if (metricIds.has(metric.name)) continue;
  const created = await call(
    'POST',
    '/fact-metrics',
    {
      ...METRIC_DEFAULTS,
      ...metric.settings,
      name: metric.name,
      description: metric.description,
      metricType: metric.metricType,
      numerator: column(metric.numerator),
      denominator: metric.denominator ? column(metric.denominator) : null,
      datasource: dataSource,
      owner: '',
      tags: [],
      projects: [],
    },
    headers,
  );
  const id = created.json?.factMetric?.id;
  if (!created.ok || !id) fail(`metric ${metric.name}`, created);
  metricIds.set(metric.name, id);
  console.log(`created metric ${metric.name}`);
}
const metricsFor = (role) =>
  METRICS.filter((metric) => metric.role === role).map((metric) => metricIds.get(metric.name));

// ---- 4. The experiment ----
const found = await call(
  'GET',
  `/experiments/tracking-key?trackingKey=${EXPERIMENT_KEY}`,
  undefined,
  headers,
);
if (!found.ok) fail('experiment lookup', found);
let experiment;
if (found.json?.experimentId) {
  const existing = await call('GET', `/experiment/${found.json.experimentId}`, undefined, headers);
  experiment = existing.json?.experiment;
  if (!existing.ok || !experiment?.id) fail('experiment', existing);
} else {
  // It has been running since the first player was put in it. With no players
  // yet, it starts now.
  const first = (
    await query(
      `SELECT to_char(min(first_exposed_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day FROM experiment_exposures WHERE experiment_id = '${EXPERIMENT_KEY}'`,
    )
  )[0]?.day;
  const started = typeof first === 'string' ? `${first}T00:00:00.000Z` : new Date().toISOString();
  const variations = [
    {
      id: 'var_control',
      key: '0',
      name: 'Control',
      description: 'Coins as usual.',
      screenshots: [],
    },
    {
      id: 'var_more_coins',
      key: '1',
      name: 'More coins',
      description: 'Every enemy drops 1.5 times the coins.',
      screenshots: [],
    },
  ];
  const created = await call(
    'POST',
    '/experiments',
    {
      name: 'Coin reward test',
      trackingKey: EXPERIMENT_KEY,
      description:
        'Half of players get 1.5 times the coins from every enemy. The game reads the value from the arena.coin_multiplier flag.',
      hypothesis:
        'A bigger coin reward lets players afford upgrades sooner, so more of them come back a week later.',
      datasource: dataSource,
      exposureQueryId: PLAYER,
      hashAttribute: 'id',
      hashVersion: 2,
      status: 'running',
      goalMetrics: metricsFor('goal'),
      secondaryMetrics: metricsFor('secondary'),
      guardrailMetrics: metricsFor('guardrail'),
      variations,
      phases: [
        {
          name: 'Main',
          reason: '',
          dateStarted: started,
          coverage: 1,
          condition: '',
          namespace: { enabled: false, name: '', range: [0, 1] },
          variationWeights: [0.5, 0.5],
          variations: variations.map((variation) => ({ id: variation.id, status: 'active' })),
        },
      ],
    },
    headers,
  );
  experiment = created.json?.experiment;
  if (!created.ok || !experiment?.id) fail('experiment', created);
  console.log(`created experiment ${EXPERIMENT_KEY}, running since ${started.slice(0, 10)}`);
}

// ---- 5. The flags ----
for (const feature of FEATURES) {
  const existing = await call('GET', `/feature/${feature.id}`, undefined, headers);
  if (existing.ok) continue;
  const created = await call(
    'POST',
    '/feature',
    {
      id: feature.id,
      description: feature.description,
      valueType: feature.valueType,
      defaultValue: feature.defaultValue,
      environmentSettings: { production: { enabled: true, rules: [] } },
    },
    headers,
  );
  if (!created.ok) fail(`feature ${feature.id}`, created);
  if (feature.experimentValues) {
    const version = created.json?.feature?.version ?? 1;
    const linked = await call(
      'POST',
      `/feature/${feature.id}/${String(version)}/experiment`,
      {
        rule: {
          type: 'experiment-ref',
          description: '',
          experimentId: experiment.id,
          enabled: true,
          allEnvironments: true,
          environments: [],
          variations: experiment.variations.map((variation, index) => ({
            variationId: variation.id,
            value: feature.experimentValues[index],
          })),
        },
        autoPublish: true,
      },
      headers,
    );
    if (!linked.ok || linked.json?.published !== true) fail(`rule on ${feature.id}`, linked);
  }
  console.log(`created feature ${feature.id}`);
}

// ---- 6. The game's client key ----
const connections = await call('GET', '/sdk-connections', undefined, headers);
let clientKey = (connections.json?.connections ?? []).find((c) => c.name === SDK_NAME)?.key;
if (!clientKey) {
  const created = await call(
    'POST',
    '/sdk-connections',
    { name: SDK_NAME, environment: 'production', languages: ['javascript'], projects: [] },
    headers,
  );
  clientKey = created.json?.connection?.key;
  if (!created.ok || !clientKey) fail('sdk connection', created);
  console.log('created the game client key');
}

console.log('growthbook is ready for the game');

// ---- 7. First results ----
// The game does not need these, so a failure here is reported and not fatal:
// "Update" on the experiment's Results tab does the same thing.
const latest = await call('GET', `/experiment/${experiment.id}/snapshot/0`, undefined, headers);
if (!latest.json?.snapshot) {
  const started = await call(
    'POST',
    `/experiment/${experiment.id}/snapshot`,
    { phase: 0 },
    headers,
  );
  const snapshot = started.json?.snapshot?.id;
  if (!started.ok || !snapshot) {
    console.error(`could not start the experiment's first results: http ${String(started.status)}`);
  } else {
    const deadline = Date.now() + RESULTS_TIMEOUT_MS;
    let status = 'running';
    while (status === 'running' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const now = await call('GET', `/snapshot/${snapshot}`, undefined, headers);
      status = now.json?.snapshot?.status ?? 'running';
    }
    console.log(
      status === 'success'
        ? 'the experiment has its first results'
        : `the experiment's first results did not finish (${status}); use Update on its Results tab`,
    );
  }
}

// A container that exits may be started again by whatever runs it. With
// KEEP_RUNNING=true this one stays, doing nothing, once its work is done.
if (process.env.KEEP_RUNNING === 'true') {
  console.log('done; staying up because KEEP_RUNNING is set');
  await new Promise(() => undefined);
}
