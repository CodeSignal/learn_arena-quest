# Operations

What the `operations` and `full` profiles add for running the game as a live service: metrics, logs, a dashboard, alerts, switches that break things on purpose, and players to generate traffic.

```bash
make up PROFILE=operations
```

Open Grafana from the workspace page's tab. The dashboard is "Arena Quest services"; the alerts are under Alerting.

## What runs

| Service       | Image                                | What it does                                                             |
| ------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| `prometheus`  | Prometheus 3.16.0                    | Reads the game server's and the event collector's numbers every 5 s      |
| `loki`        | Loki 3.7.11                          | Keeps a day of logs                                                      |
| `log-shipper` | Fluent Bit 5.2.1                     | Receives the services' log lines over the network and sends them to Loki |
| `grafana`     | Grafana 13.3.0, as in other profiles | Shows all of it. The only one of these a browser can reach               |

Prometheus and Loki have no route through the ingress. Their data is read through Grafana.

## Metrics

| Metric                                                                  | From            | What it counts                                              |
| ----------------------------------------------------------------------- | --------------- | ----------------------------------------------------------- |
| `http_requests_total{service,route,status_class}`                       | Event collector | Requests it handled                                         |
| `http_request_duration_seconds{service,route}`                          | Event collector | How long they took (a histogram)                            |
| `telemetry_events_accepted_total{event_type}`                           | Event collector | Events stored                                               |
| `telemetry_events_duplicate_total`                                      | Event collector | Events it already had                                       |
| `telemetry_events_rejected_total`                                       | Event collector | Events refused: malformed, mistimed, or over the rate limit |
| `telemetry_ingest_failures_total`                                       | Event collector | Events it could not store and handed back to the sender     |
| `telemetry_events_dropped_total`                                        | Event collector | Events thrown away by the drop fault                        |
| `game_sessions_started_total`, `game_sessions_completed_total`          | Event collector | Rounds, from the events it stored                           |
| `nakama_count{rpc_id,rpc_code,transport}`                               | Nakama          | Calls to the game server, by result                         |
| `nakama_latency{rpc_id,quantile}`                                       | Nakama          | How long they took, in seconds                              |
| `nakama_custom_arena_runs_submitted{result}`                            | Server module   | Runs reported: accepted, duplicate, or refused              |
| `nakama_custom_arena_coins_credited{reason}`, `..._coins_spent{reason}` | Server module   | Coins added and spent                                       |
| `nakama_custom_arena_rewards_granted{reason}`                           | Server module   | Rewards granted                                             |
| `nakama_custom_arena_reward_failures{reason}`                           | Server module   | Coins or rewards that could not be saved                    |
| `nakama_custom_arena_rewards_reported`                                  | Server module   | Rewards sent on to the event collector                      |

No metric has a label for a player, a session, or a request: each of those would make a new time series for every player. A browser test reads every label and fails on one that looks like an id.

The collector serves its metrics on a second listener, port 9101, with its fault switches. The ingress has no route to it.

## Logs

In these two profiles the ingress, the game server, and the event collector send each log line to the log shipper over the network, as well as to standard output: the ingress as syslog, the other two as one JSON line per UDP packet. Containers share no folder, and nothing needs access to Docker itself. A line that does not arrive is not sent again, so the log in Loki can miss lines that standard output has.

In Grafana, choose the Loki data source in Explore:

```logql
{service="ingress"} | json | status >= 500
{service=~"nakama|event-collector"} | json | level=~"warn|error"
{service="ingress"} | json | path="/events-api/events" | duration_seconds > 0.5
sum by (status_class) (rate({service="ingress"} | json [1m]))
```

- **One label, `service`.** Everything else is inside the line and picked out with `| json`.
- **Request ids.** The ingress gives every request an id and passes it on. Find a failed request in the ingress's log, copy its `request_id`, and search the collector's log for it.
- **No query strings.** A request's path is logged without what follows the `?`, because that can be a key.
- **Not logged:** request bodies, tokens, and the ingress's own health check.

## The dashboard

"Arena Quest services" reads top to bottom, from the outside in:

1. Whether Prometheus can reach each service, and how busy the sandbox is.
2. Requests through the ingress by status, beside event batches at the collector by status.
3. How long the collector and the game server take.
4. What happened to events (stored, already stored, refused, handed back, lost), beside game-server calls by result.
5. Runs, coins, and rewards per minute.
6. Warnings and errors from the two services, beside the requests the ingress answered with a server error.

## Alerts

Checked every 10 seconds; each fires after 20 seconds of being true. No contact point is set up, so nothing is sent anywhere: they show in Grafana.

| Alert                                 | Fires when                                               | A fault that causes it      |
| ------------------------------------- | -------------------------------------------------------- | --------------------------- |
| Game server is down                   | Prometheus cannot read Nakama                            | Stop the `nakama` container |
| Event collector is down               | Prometheus cannot read the collector                     | Stop `event-collector`      |
| Event collector is failing            | More than 5% of event batches get a server error         | `collector_error_rate`      |
| Event collector is slow               | The slowest 5% of batches take more than 0.5 s           | `collector_delay_ms`        |
| Gameplay events are being lost        | The collector throws events away                         | `collector_drop_rate`       |
| Game server RPCs are failing          | More than 5% of calls to the server module fail          | `game_rpc_error_rate`       |
| Game server RPCs are slow             | The slowest 5% of calls to some RPC take more than 0.5 s | `game_rpc_delay_ms`         |
| Coins and rewards are not being saved | Any coin or reward write fails                           | `game_reward_failure_rate`  |

Alerts about rates need traffic: with nobody playing there is nothing to be 5% of. Run `make load` beside the fault.

## Faults

```bash
make fault PROFILE=operations                                   # what is on, and the largest value each takes
make fault PROFILE=operations SET="collector_error_rate=0.5"
make fault PROFILE=operations SET="game_rpc_delay_ms=800 game_reward_failure_rate=1"
make fault PROFILE=operations CLEAR=1
```

| Fault                      | Value     | What it does                                                                | What the game does                                                      |
| -------------------------- | --------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `game_rpc_delay_ms`        | 0 to 5000 | Every call to the server module waits this long first                       | Waits up to its timeout (2.5 s), then carries on with local saves       |
| `game_rpc_error_rate`      | 0 to 1    | This share of calls fail with a server error                                | Says the run was not saved and sends it again later                     |
| `game_reward_failure_rate` | 0 to 1    | This share of coin and reward writes fail. The run itself is still recorded | Says the coins are on their way; they arrive when the run is sent again |
| `collector_delay_ms`       | 0 to 5000 | Every event batch waits this long first                                     | Nothing visible: events are sent in the background                      |
| `collector_error_rate`     | 0 to 1    | This share of batches are answered 503 and not stored                       | Keeps the batch and sends it again, with a growing pause                |
| `collector_drop_rate`      | 0 to 1    | This share of batches are answered as stored and thrown away                | Nothing: it was told all is well. Only the metric and the log show it   |

Faults on the game server are kept in its database and last until cleared. Faults on the collector are kept in memory and are off again when it restarts. `make fault` also works in the `backend` profile, for the game server alone.

The game server's faults can also be set from the Nakama Console: API Explorer, `admin_faults`, with no user id and a body such as `{"set": {"rpc_delay_ms": 800}}` (no `game_` in front there).

## Load

```bash
make load PROFILE=operations                                    # 10 players for 60 seconds
make load PROFILE=full LOAD_PLAYERS=40 LOAD_SECONDS=300 SEED=7
```

Each player signs in to the game server, plays rounds with the real game rules and the scripted player the simulator uses, sends each round's events to the collector, and reports the run. Everything goes through the ingress, as a browser's requests do. Eight players made about seven rounds a second between them when measured.

- Their ids start with `load-`, in the analytics data and on the leaderboard.
- The same `SEED` continues the same players; a different one makes new ones.
- With no game server in the profile (`analytics`), they only send events.
- This is real time against live services, so unlike the simulated dataset it is not repeatable to the byte.

## A first exercise

```bash
make up PROFILE=operations
make load PROFILE=operations LOAD_SECONDS=300 &
make fault PROFILE=operations SET="collector_error_rate=0.5"
```

Within a minute "Event collector is failing" fires. On the dashboard the ingress shows 5xx answers, the collector shows half its batches failing, and "handed back to the sender" rises while "stored" falls. The game would keep each failed batch and send it again. The load players do not, so their failed events are gone, and `make load` says how many batches failed. `make fault PROFILE=operations CLEAR=1` ends it, and the alert goes back to normal about a minute later.

## Limits

- Nakama reports counters every 5 seconds here (its default is 60), so a rate can lag by that much.
- Nakama's latency numbers are summaries it works out itself, per RPC. They cannot be combined across RPCs the way the collector's histogram can.
- The ingress has no metrics of its own. Its request rate and error rate come from its log, through Loki.
- Log lines sent before the log shipper was listening are not in Loki. Logs are kept for a day.
- The sandbox clock moves the game server's rewards and events only. Metrics, logs, and gameplay events are always in real time.
