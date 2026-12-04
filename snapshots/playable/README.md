# Arena Quest: the playable version

The first playable Arena Quest: survive 60 seconds against enemies that chase you. Attack with Space, collect the coins they drop, and watch your health, score, and the clock in the HUD. You can win, lose, pause with P, and play again.

There are no levels, upgrades, saved progress, configuration files, or gameplay events yet: the finished game has them.

```bash
pnpm install
pnpm dev      # http://localhost:3000, reloads on save
pnpm check    # type check and tests
```

| File                   | What it holds                                               |
| ---------------------- | ----------------------------------------------------------- |
| `src/main.ts`          | The engine, the loader, and the three scenes                |
| `src/config.ts`        | Every tunable number: sizes, speeds, damage, timings        |
| `src/state.ts`         | The game state and the rules that change it. No engine code |
| `src/title-scene.ts`   | Title screen                                                |
| `src/arena-scene.ts`   | The round: spawning, attacking, pausing, and ending         |
| `src/results-scene.ts` | Win or loss screen                                          |
| `src/player.ts`        | The player actor: input, movement, contact damage           |
| `src/enemy.ts`         | An enemy that chases the player                             |
| `src/attack.ts`        | The player's attack, a short-lived overlap detector         |
| `src/coin.ts`          | A collectible, awarded exactly once                         |
| `src/groups.ts`        | Collision groups: which actors can touch                    |
| `src/spawner.ts`       | Where enemies appear. No engine code                        |
| `src/rng.ts`           | Seeded random numbers                                       |
| `src/hud.ts`, `ui.ts`  | Screen-fixed health bar, clock, and score                   |
| `src/movement.ts`      | Movement maths. No engine code                              |
| `src/sprites.ts`       | The sprite sheet, sprites, and animations                   |
| `src/floor.ts`         | The arena floor and walls, drawn from tiles                 |

Files marked "no engine code" have tests next to them (`*.test.ts`). In the browser console, `game` is the running engine.
