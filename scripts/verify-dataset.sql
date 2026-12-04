-- Works out a simulated dataset's headline numbers from the events table
-- alone and prints them as one JSON value, shaped like the dataset's manifest.
-- scripts/verify-dataset.sh compares the two.
\pset tuples_only on
\pset format unaligned

WITH ev AS (
  SELECT *, (occurred_at AT TIME ZONE 'UTC')::date AS day
  FROM gameplay_events
  WHERE source = 'simulator'
),
period AS (
  SELECT first_day, first_day + days - 1 AS last_day FROM datasets LIMIT 1
),
firsts AS (
  SELECT player_id, min(day) AS first_day FROM ev GROUP BY 1
),
active AS (
  SELECT DISTINCT player_id, day FROM ev
),
-- Day N retention: of the players whose day N is inside the period, the ones
-- with an event exactly N days after their first. Read from the
-- player_retention view, which is what GrowthBook's retention metrics use;
-- the A/B groups further down work the same thing out from the events.
retention AS (
  SELECT n, sum(known) AS players, sum(returned) AS returned
  FROM (
    SELECT 1 AS n, day1_known AS known, day1_returned AS returned
      FROM player_retention WHERE source = 'simulator'
    UNION ALL
    SELECT 7, day7_known, day7_returned FROM player_retention WHERE source = 'simulator'
    UNION ALL
    SELECT 14, day14_known, day14_returned FROM player_retention WHERE source = 'simulator'
  ) AS days
  GROUP BY n
),
sim_sessions AS (
  SELECT * FROM sessions WHERE source = 'simulator'
),
daily AS (
  SELECT d.day,
         (SELECT count(*) FROM firsts f WHERE f.first_day = d.day) AS new_players,
         (SELECT count(*) FROM active a WHERE a.day = d.day) AS active_players,
         (SELECT count(*) FROM sim_sessions s
           WHERE (s.started_at AT TIME ZONE 'UTC')::date = d.day) AS sessions
  FROM period p, generate_series(p.first_day, p.last_day, interval '1 day') AS g(ts)
  CROSS JOIN LATERAL (SELECT g.ts::date AS day) d
),
variants AS (
  SELECT e.variant,
         count(DISTINCT e.player_id) AS players,
         (SELECT count(*) FROM sim_sessions s
            JOIN experiment_exposures x USING (player_id)
           WHERE x.variant = e.variant) AS sessions,
         (SELECT round(sum(s.coins) / nullif(count(*), 0), 2) FROM sim_sessions s
            JOIN experiment_exposures x USING (player_id)
           WHERE x.variant = e.variant AND s.outcome <> 'abandoned') AS coins_per_finished,
         (SELECT count(*) FROM firsts f JOIN experiment_exposures x USING (player_id), period p
           WHERE x.variant = e.variant AND f.first_day + 7 <= p.last_day) AS day7_players,
         (SELECT count(*) FROM firsts f JOIN experiment_exposures x USING (player_id)
            JOIN active a ON a.player_id = f.player_id AND a.day = f.first_day + 7, period p
           WHERE x.variant = e.variant AND f.first_day + 7 <= p.last_day) AS day7_returned
  FROM experiment_exposures e
  WHERE e.player_id LIKE 'sim-%'
  GROUP BY e.variant
)
SELECT jsonb_build_object(
  'totals', jsonb_build_object(
    'events', (SELECT count(*) FROM ev),
    'players', (SELECT count(*) FROM firsts),
    'sessions', (SELECT count(*) FROM sim_sessions),
    'byType', (SELECT jsonb_object_agg(event_type, n)
                 FROM (SELECT event_type, count(*) AS n FROM ev GROUP BY 1) t)
  ),
  'daily', (SELECT jsonb_agg(jsonb_build_object(
              'date', to_char(day, 'YYYY-MM-DD'),
              'newPlayers', new_players,
              'activePlayers', active_players,
              'sessions', sessions) ORDER BY day) FROM daily),
  'retention', (SELECT jsonb_object_agg('day' || n, jsonb_build_object(
                  'players', players,
                  'returned', returned,
                  'rate', round(returned::numeric / nullif(players, 0), 4))) FROM retention),
  'sessions', jsonb_build_object(
    'finished', (SELECT count(*) FROM sim_sessions WHERE outcome <> 'abandoned'),
    'abandoned', (SELECT count(*) FROM sim_sessions WHERE outcome = 'abandoned'),
    'averageDurationSeconds', (SELECT round(avg(duration_seconds), 2) FROM sim_sessions),
    'medianDurationSeconds', (SELECT round(
       (percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_seconds))::numeric, 2)
       FROM sim_sessions)
  ),
  'economy', jsonb_build_object(
    'coinsEarned', (SELECT sum(coins) FROM sim_sessions),
    'coinsSpent', (SELECT sum(cost) FROM purchases WHERE source = 'simulator'),
    'purchases', (SELECT count(*) FROM purchases WHERE source = 'simulator' AND cost > 0)
  ),
  'experiment', (SELECT jsonb_object_agg(variant, jsonb_build_object(
                   'players', players,
                   'sessions', sessions,
                   'coinsPerFinishedSession', coins_per_finished,
                   'day7', jsonb_build_object('players', day7_players, 'returned', day7_returned)
                 )) FROM variants)
);
