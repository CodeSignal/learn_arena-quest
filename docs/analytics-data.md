# Analytics data

What is in the `analytics` database, where it comes from, and how the simulated players are made. The database exists in the `analytics`, `experiments`, and `full` profiles.

```bash
make sql PROFILE=analytics QUERY="SELECT event_type, count(*) FROM gameplay_events GROUP BY 1"
```

`make sql` and Grafana connect as a role that can only read, with a 30-second limit per query.

## The event

One row of `gameplay_events` is one thing a player did. The shape is `AnalyticsEvent` in `packages/contracts`.

| Column           | Type          | Notes                                                                          |
| ---------------- | ------------- | ------------------------------------------------------------------------------ |
| `event_id`       | `text`        | Primary key. The same event sent twice is stored once                          |
| `schema_version` | `integer`     | `1`                                                                            |
| `event_type`     | `text`        | One of the types below                                                         |
| `occurred_at`    | `timestamptz` | When it happened, by the sender's clock. UTC                                   |
| `player_id`      | `text`        | A random id. Simulated players are `sim-00001` to `sim-01000`                  |
| `session_id`     | `text`        | The round. `NULL` for events outside a round, such as a purchase at base       |
| `source`         | `text`        | `game` (a browser, or `make load`), `simulator`, or `server` (the game server) |
| `properties`     | `jsonb`       | Flat: text, numbers, and true/false only                                       |
| `received_at`    | `timestamptz` | When the collector stored it. For simulated events, equal to occurred_at       |

Indexes: `(player_id, occurred_at)`, `(event_type, occurred_at)`, `(session_id)`.

### Event types and their properties

| Type                 | Sent when                                            | Properties                                                                                       |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `session_started`    | A round begins                                       | `configVersion`, `roundDurationSeconds`, `seed`, `arenaLayout`                                   |
| `session_ended`      | A round ends in defeat or survival                   | `outcome`, `score`, `kills`, `coins`, `bestCombo`, `durationSeconds`; `clearBonus` when survived |
| `experiment_exposed` | A round begins, once per A/B test                    | `experimentId`, `variant`                                                                        |
| `level_up`           | The player gains a level in a round                  | `level`, `xp`                                                                                    |
| `upgrade_purchased`  | An upgrade is taken                                  | `upgradeId`, `kind`, `cost`; plus `level` in a round, `balanceAfter` at base                     |
| `enemy_defeated`     | An enemy is defeated                                 | `enemyType`, `weaponId`, `waveId`, `combo`                                                       |
| `coin_collected`     | A pickup is collected                                | `coins`, `xp`                                                                                    |
| `player_damaged`     | The player is hit                                    | `enemyType`, `amount`, `health`                                                                  |
| `reward_granted`     | The game server gives a player coins outside a round | `rewardId`, `reason` (`achievement`, `daily_reward`, `event_prize`, `admin_grant`), `coins`      |
| `tournament_joined`  | A player joins a live event                          | `eventId`                                                                                        |

`upgrade_purchased` has three kinds. `round` is a free pick at a level-up (`cost` is 0). `permanent` and `weapon` are bought at the base with coins and have no `session_id`.

A round that is closed before it ends has a `session_started` and no `session_ended`. Coins from such a round are not kept, in the game or in the simulation.

`reward_granted` is sent by the game server itself, with `source = 'server'`, and only exists in profiles with both Nakama and the event collector. The game does not send it, so each reward is counted once. The baseline dataset has neither of the last two: the simulated players have no game server.

The collector also accepts `feature_exposed` and `client_error`. Nothing sends them yet.

## Views

The views flatten the event table. They never fail on an odd event: a property of the wrong type reads as `NULL`.

| View                   | One row per                 | Columns                                                                                                                                                   |
| ---------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions`             | Round                       | `session_id`, `player_id`, `source`, `started_at`, `ended_at`, `last_event_at`, `outcome`, `duration_seconds`, `score`, `kills`, `coins`, `level_reached` |
| `players`              | Player                      | `player_id`, `source`, `first_seen_at`, `last_seen_at`, `sessions`, `active_days`                                                                         |
| `experiment_exposures` | Player, A/B test, and group | `player_id`, `experiment_id`, `variant`, `first_exposed_at`                                                                                               |
| `purchases`            | Upgrade taken               | `occurred_at`, `player_id`, `session_id`, `source`, `upgrade_id`, `kind`, `cost`                                                                          |
| `rewards`              | Reward granted              | `occurred_at`, `player_id`, `source`, `reward_id`, `reason`, `coins`                                                                                      |
| `player_retention`     | Player                      | `player_id`, `source`, `first_day`, `data_through`, `last_seen_at`, and `known` and `returned` for days 1, 7, and 14 (`day7_known`, `day7_returned`, ...) |

In `sessions`, an abandoned round has `outcome = 'abandoned'` and `NULL` for `ended_at`, `duration_seconds`, `score`, `kills`, and `coins`.

In `player_retention`, `day7_returned` is 1 when the player has an event exactly 7 days after their first day. `day7_known` is 1 when that day has happened: when there is data that late for the player's `source`. Simulated players end where their dataset ends; played rounds run up to the last round anyone played. Someone who started too late to have a day 7 is unknown, not lost, so retention is:

```sql
SELECT sum(day7_returned)::numeric / sum(day7_known) FROM player_retention WHERE source = 'simulator';
```

`event_number(properties, key)` and `event_text(properties, key)` read one property as a number or as text, giving `NULL` when it is something else.

The `datasets` table has one row describing the simulated dataset that is loaded: its name, seed, players, days, first day, and event count.

## Simulated players

`apps/simulator` generates players from a scenario: a seed, a number of players, a period, and the player types below. The same scenario always produces the same events, byte for byte.

For each player it decides, from a random generator seeded by the scenario's seed and the player's number:

1. **Type**, by the shares below, and a skill within the type's range.
2. **First day.** Spread over the period, with more new players in the first three days and at weekends.
3. **Each later day:** whether the player leaves for good (the daily chance below), and if not, whether they play. Weekends raise the chance of playing by a fifth.
4. **Each round:** played with the rules in `packages/game-core` by a scripted player that auto-attacks and backs away from the nearest enemy; a more skilled one backs away sooner and dashes. Skill grows slightly with every round and varies a little from round to round.
5. **After a finished round:** the coins are kept, and the player may buy what they can afford, using the game's own purchase rules and prices.

| Type        | Share | Leaves, per day | Plays, per day | Rounds per playing day | Skill       | Buys after a round | Abandons a round |
| ----------- | ----: | --------------: | -------------: | ---------------------: | ----------- | -----------------: | ---------------: |
| `newcomer`  |   40% |             45% |            60% |                    1.2 | 0 to 0.25   |                10% |              12% |
| `casual`    |   25% |              8% |            35% |                    1.3 | 0.1 to 0.45 |                30% |               8% |
| `regular`   |   15% |              4% |            70% |                    1.6 | 0.3 to 0.7  |                50% |               5% |
| `dedicated` |    8% |              1% |            92% |                    3.0 | 0.6 to 1    |                70% |               2% |
| `spender`   |    5% |              3% |            75% |                    2.0 | 0.2 to 0.6  |                95% |               4% |
| `returning` |    7% |             25% |            60% |                    1.5 | 0.2 to 0.6  |                40% |               6% |

A `returning` player who leaves comes back once, 6 to 12 days later, four times in five.

A player's type is not in the database. It is in `players.ndjson` beside the dataset, with their first day, A/B group, and skill, for checking an analysis against what was generated.

### The A/B test in the data

Every simulated player is in `coin-reward-test`, in group `0` or `1`, and every round reports it with `experiment_exposed`. The keys are the ones the live game reports from GrowthBook.

- Group `1` is paid 1.5 times the coins per kill, through the same configuration value the live flag changes.
- Group `1` is also 30% less likely to leave each day. This is put in on purpose, so the data holds a real difference in retention to find.
- Groups alternate within each player type, so both have the same mix of types. Assigned purely by chance, a thousand players split unevenly enough to hide the effect. A real test cannot be balanced this way.

### The same test in GrowthBook

In the `experiments` and `full` profiles GrowthBook has this test as a running experiment, reading this database:

| In GrowthBook         | Reads                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------- |
| Assignment query      | `experiment_exposures` joined to `players`, with `source` as a dimension to split results by |
| Fact table "Rounds"   | `sessions`: one row per round started                                                        |
| "Purchases"           | `purchases` with a cost above 0                                                              |
| "Player retention"    | `player_retention`                                                                           |
| Day-7 retention, goal | `sum(day7_returned) / sum(day7_known)`                                                       |
| Secondary metrics     | Day-1 retention, rounds per player, coins per finished round, coins spent per player         |
| Guardrail metric      | Round length in seconds                                                                      |

Its results for the baseline are the numbers in the table further down: day-7 retention of 25.0% against 27.0%, and 4,951 against 7,327 coins per finished round. GrowthBook rates the coin difference as certain and the retention difference as about a 73% chance that group `1` is better: a thousand players are too few to settle a difference of two points.

Players of the live game are in the same experiment, so the player counts and the per-round numbers move as rounds are played. The retention numbers do not move until a played round is a day old.

### Combat events

`enemy_defeated`, `coin_collected`, and `player_damaged` make up most of what a round produces: with them, a dataset is about 24 times larger. The baseline leaves them out for simulated players; a round's totals are on `session_ended` either way. Rounds played in a browser always send them. To have them for simulated players, generate a smaller set:

```bash
make simulate PROFILE=analytics PLAYERS=50 DAYS=7 COMBAT=1
```

## The baseline dataset

`infrastructure/datasets/baseline/` holds the dataset every sandbox starts with:

| File               | Contents                                                          |
| ------------------ | ----------------------------------------------------------------- |
| `events.ndjson.gz` | The events, one JSON object per line                              |
| `manifest.json`    | The scenario, a checksum of the events, and the headline numbers  |
| `players.ndjson`   | What the generator decided about each player. Not loaded anywhere |

It covers 2026-11-01 to 2026-11-30, from seed 42:

| Measure                           |                        Value |
| --------------------------------- | ---------------------------: |
| Players                           |                        1,000 |
| Rounds started                    |                        8,071 |
| Rounds finished                   |                        7,616 |
| Rounds abandoned                  |                          455 |
| Events                            |                      202,627 |
| Median length of a finished round |                        221 s |
| Day-1 retention                   |           50.2% (485 of 967) |
| Day-7 retention                   |           26.0% (203 of 782) |
| Day-14 retention                  |           20.3% (115 of 566) |
| Coins earned                      |                   46,958,380 |
| Coins spent                       | 2,172,193 in 4,676 purchases |

| A/B group | Players | Rounds | Coins per finished round | Day-1 retention | Day-7 retention |
| --------- | ------: | -----: | -----------------------: | --------------: | --------------: |
| `0`       |     501 |  3,963 |                    4,951 |           48.5% |           25.0% |
| `1`       |     499 |  4,108 |                    7,327 |           51.7% |           27.0% |

Players earn far more coins than there is to spend them on: prices were set for a short demo, not for a month of play. That is how the game is today, and the data shows it.

Retention here means: of the players whose day N falls inside the period, the share with at least one event exactly N days after their first. Players who started too late to have a day N are left out, not counted as lost.

`manifest.json` also lists new players, active players, and rounds for each of the 30 days, and the A/B test's numbers per group. `make verify-dataset` computes every one of them again with SQL (`scripts/verify-dataset.sql`) on the loaded table and compares.

### Changing it

A change to the game's rules or to the generator changes the events. To rebuild the baseline:

```bash
pnpm --filter @arena-quest/simulator build
node apps/simulator/dist/cli.js generate --out infrastructure/datasets/baseline
```

It takes about 2.5 minutes. Commit all three files together, and bump `GENERATOR_VERSION` in `apps/simulator/src/manifest.ts` if the generator itself changed.

`make simulate` replaces the simulated players in a running stack with a newly generated set and leaves played rounds alone. `make down` and `make up` bring the baseline back.

## Limits

- Simulated rounds use a 1/30 second step where the browser uses 1/60. The rules are the same; a round's exact outcome differs from what a browser would produce for the same seed.
- The scripted player is simple. Real players vary far more in how they play.
- All times are UTC. Simulated players have no time zone or country.
- The collector takes the sender's word for `occurred_at`, within five minutes ahead and a day behind its own clock. `received_at` is the collector's clock.
- The collector's limit on events per player is kept in memory and resets when it restarts.
- Players made by `make load` are stored as `game`, like a browser's, with ids that start with `load-`. Leave them out with `WHERE player_id NOT LIKE 'load-%'`.
- A `source` of `server` can be trusted: it is given only to events that arrive with the game server's key, from inside the sandbox. A `source` of `game` is whatever a browser sent.
