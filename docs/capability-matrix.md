# Capability matrix

What each profile gives the game and whoever runs the sandbox. Start one with `make up PROFILE=<name>`.

## What the game has

| Capability                                    | `game`       | `backend` | `analytics`  | `experiments` | `operations` | `full` | Provided by                    |
| --------------------------------------------- | ------------ | --------- | ------------ | ------------- | ------------ | ------ | ------------------------------ |
| Playable game                                 | yes          | yes       | yes          | yes           | yes          | yes    | The game itself                |
| Accounts and saved progress                   | this browser | server    | this browser | server        | server       | server | Nakama                         |
| Leaderboard with real players                 | no           | yes       | no           | yes           | yes          | yes    | Nakama                         |
| Runs checked by a server                      | no           | yes       | no           | yes           | yes          | yes    | Nakama server module           |
| Coins, prices, and inventory kept by a server | this browser | server    | this browser | server        | server       | server | Nakama server module           |
| Daily reward, achievements                    | no           | yes       | no           | yes           | yes          | yes    | Nakama server module           |
| Live events with prizes                       | no           | yes       | no           | yes           | yes          | yes    | Nakama server module           |
| Feature flags and remote configuration        | defaults     | defaults  | defaults     | yes           | defaults     | yes    | GrowthBook                     |
| A/B test                                      | no           | no        | no           | yes           | no           | yes    | GrowthBook                     |
| Gameplay events stored                        | no           | no        | yes          | yes           | yes          | yes    | Event collector and PostgreSQL |
| Rewards in the analytics data                 | no           | no        | no           | yes           | yes          | yes    | Server module to the collector |

"This browser" and "defaults" are what the game does without the service: it keeps its own save and coin count in the browser's storage, and every flag reads as its default. The game's base screen says which services it found ("Server: Nakama", "Flags: none", "Events: collector"), and "unreachable" when one that should be there is not answering.

## What whoever runs the sandbox has

| Tool or data                                | `game` | `backend` | `analytics` | `experiments` | `operations` | `full` |
| ------------------------------------------- | ------ | --------- | ----------- | ------------- | ------------ | ------ |
| Nakama Console                              | no     | yes       | no          | yes           | yes          | yes    |
| GrowthBook, with the experiment and results | no     | no        | no          | yes           | no           | yes    |
| Grafana: player and live-event dashboards   | no     | no        | yes         | no            | yes          | yes    |
| Grafana: services dashboard and alerts      | no     | no        | no          | no            | yes          | yes    |
| 30 days of simulated players                | no     | no        | yes         | yes           | yes          | yes    |
| Prometheus and Loki (through Grafana)       | no     | no        | no          | no            | yes          | yes    |

## Commands

| Command                                 | Needs                         | `game` | `backend` | `analytics` | `experiments` | `operations` | `full` |
| --------------------------------------- | ----------------------------- | ------ | --------- | ----------- | ------------- | ------------ | ------ |
| `make sql`                              | The analytics database        | no     | no        | yes         | yes           | yes          | yes    |
| `make simulate`, `make verify-dataset`  | The event collector           | no     | no        | yes         | yes           | yes          | yes    |
| `make clock`, `make event`              | Nakama                        | no     | yes       | no          | yes           | yes          | yes    |
| `make fault`, game server faults        | Nakama                        | no     | yes       | no          | yes           | yes          | yes    |
| `make fault`, collector faults          | The event collector           | no     | no        | yes         | yes           | yes          | yes    |
| `make load`                             | The event collector or Nakama | no     | runs only | events only | yes           | yes          | yes    |
| `make reset`, `make seed`, `make state` | Nakama                        | no     | yes       | no          | yes           | yes          | yes    |

`make clock`, `make event`, and `make fault` say so when their service is not in the profile, and change nothing.

## Memory

Measured values are in [technology-decisions.md](technology-decisions.md) under "Profile memory".
