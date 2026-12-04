/**
 * The analytics database: one table of events, and views that flatten it.
 * Every statement can be run again safely; the collector runs them at start.
 */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS gameplay_events (
     event_id       text        PRIMARY KEY,
     schema_version integer     NOT NULL,
     event_type     text        NOT NULL,
     occurred_at    timestamptz NOT NULL,
     player_id      text        NOT NULL,
     session_id     text,
     source         text        NOT NULL,
     properties     jsonb       NOT NULL DEFAULT '{}',
     received_at    timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS gameplay_events_player_time
     ON gameplay_events (player_id, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS gameplay_events_type_time
     ON gameplay_events (event_type, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS gameplay_events_session
     ON gameplay_events (session_id)`,

  // Which simulated dataset is loaded, if any. Written by the simulator.
  `CREATE TABLE IF NOT EXISTS datasets (
     checksum  text        PRIMARY KEY,
     name      text        NOT NULL,
     seed      bigint      NOT NULL,
     players   integer     NOT NULL,
     days      integer     NOT NULL,
     first_day date        NOT NULL,
     events    integer     NOT NULL,
     loaded_at timestamptz NOT NULL DEFAULT now()
   )`,

  // Properties are whatever a client sent. These read one as a number or as
  // text, and give NULL instead of an error when it is something else, so one
  // odd event can never break a view for everybody.
  `CREATE OR REPLACE FUNCTION event_number(properties jsonb, key text) RETURNS numeric
     LANGUAGE sql IMMUTABLE AS $$
       SELECT CASE WHEN jsonb_typeof(properties -> key) = 'number'
                   THEN (properties ->> key)::numeric END
     $$`,
  `CREATE OR REPLACE FUNCTION event_text(properties jsonb, key text) RETURNS text
     LANGUAGE sql IMMUTABLE AS $$
       SELECT CASE WHEN jsonb_typeof(properties -> key) = 'string'
                   THEN properties ->> key END
     $$`,

  // One row per round. A round that was closed before it ended has no
  // session_ended event: its outcome is 'abandoned' and its totals are NULL.
  `CREATE OR REPLACE VIEW sessions AS
     SELECT
       session_id,
       min(player_id) AS player_id,
       min(source)    AS source,
       min(occurred_at) FILTER (WHERE event_type = 'session_started') AS started_at,
       max(occurred_at) FILTER (WHERE event_type = 'session_ended')   AS ended_at,
       max(occurred_at) AS last_event_at,
       coalesce(
         max(event_text(properties, 'outcome')) FILTER (WHERE event_type = 'session_ended'),
         'abandoned'
       ) AS outcome,
       max(event_number(properties, 'durationSeconds'))
         FILTER (WHERE event_type = 'session_ended') AS duration_seconds,
       max(event_number(properties, 'score')) FILTER (WHERE event_type = 'session_ended') AS score,
       max(event_number(properties, 'kills')) FILTER (WHERE event_type = 'session_ended') AS kills,
       max(event_number(properties, 'coins')) FILTER (WHERE event_type = 'session_ended') AS coins,
       coalesce(
         max(event_number(properties, 'level')) FILTER (WHERE event_type = 'level_up'),
         1
       ) AS level_reached
     FROM gameplay_events
     WHERE session_id IS NOT NULL
     GROUP BY session_id`,

  // One row per player, from their first event to their last.
  `CREATE OR REPLACE VIEW players AS
     SELECT
       player_id,
       min(source)      AS source,
       min(occurred_at) AS first_seen_at,
       max(occurred_at) AS last_seen_at,
       count(DISTINCT session_id) AS sessions,
       count(DISTINCT (occurred_at AT TIME ZONE 'UTC')::date) AS active_days
     FROM gameplay_events
     GROUP BY player_id`,

  // Whether each player came back 1, 7, and 14 days after their first day.
  // A day counts as known only if there is data that late for the player's
  // source: simulated players end where their dataset ends, played rounds
  // run up to the last round anyone played. Someone who started too late to
  // have a day 7 is unknown (0), not lost. Retention is then
  // sum(day7_returned) / sum(day7_known).
  `CREATE OR REPLACE VIEW player_retention AS
     WITH active AS (
       SELECT DISTINCT player_id, source, (occurred_at AT TIME ZONE 'UTC')::date AS day
       FROM gameplay_events
     ),
     firsts AS (
       SELECT player_id, min(source) AS source, min(day) AS first_day
       FROM active
       GROUP BY player_id
     ),
     latest AS (
       SELECT source, max(day) AS data_through FROM active GROUP BY source
     ),
     seen AS (
       SELECT player_id, max(occurred_at) AS last_seen_at FROM gameplay_events GROUP BY player_id
     )
     SELECT
       f.player_id,
       f.source,
       f.first_day,
       l.data_through,
       s.last_seen_at,
       (f.first_day + 1 <= l.data_through)::int AS day1_known,
       (EXISTS (SELECT 1 FROM active a
                 WHERE a.player_id = f.player_id AND a.day = f.first_day + 1))::int AS day1_returned,
       (f.first_day + 7 <= l.data_through)::int AS day7_known,
       (EXISTS (SELECT 1 FROM active a
                 WHERE a.player_id = f.player_id AND a.day = f.first_day + 7))::int AS day7_returned,
       (f.first_day + 14 <= l.data_through)::int AS day14_known,
       (EXISTS (SELECT 1 FROM active a
                 WHERE a.player_id = f.player_id AND a.day = f.first_day + 14))::int AS day14_returned
     FROM firsts f
     JOIN latest l ON l.source = f.source
     JOIN seen s ON s.player_id = f.player_id`,

  // Which group of which A/B test each player was put in, and when first.
  `CREATE OR REPLACE VIEW experiment_exposures AS
     SELECT
       player_id,
       event_text(properties, 'experimentId') AS experiment_id,
       event_text(properties, 'variant')      AS variant,
       min(occurred_at) AS first_exposed_at
     FROM gameplay_events
     WHERE event_type = 'experiment_exposed'
     GROUP BY 1, 2, 3`,

  // Coins the game server gave a player outside a round: achievements, the
  // daily reward, event prizes, and grants. Reported by the server itself.
  `CREATE OR REPLACE VIEW rewards AS
     SELECT
       occurred_at,
       player_id,
       source,
       event_text(properties, 'rewardId') AS reward_id,
       event_text(properties, 'reason')   AS reason,
       coalesce(event_number(properties, 'coins'), 0) AS coins
     FROM gameplay_events
     WHERE event_type = 'reward_granted'`,

  // Coins spent. Upgrades picked during a round are free and have cost 0.
  `CREATE OR REPLACE VIEW purchases AS
     SELECT
       occurred_at,
       player_id,
       session_id,
       source,
       event_text(properties, 'upgradeId') AS upgrade_id,
       coalesce(event_text(properties, 'kind'), 'round') AS kind,
       coalesce(event_number(properties, 'cost'), 0) AS cost
     FROM gameplay_events
     WHERE event_type = 'upgrade_purchased'`,
];
