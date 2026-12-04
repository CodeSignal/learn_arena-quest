# Earlier versions of Arena Quest

Each folder here is the game at an earlier point in its construction. The finished game is the rest of this repository (`apps/game` and `packages/game-core`).

| Folder                 | Contains                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| [`blank`](blank)       | An empty Vite and Excalibur project with the sprite sheet. Nothing runs yet                  |
| [`player`](player)     | An animated player moving around a one-screen arena with the keyboard                        |
| [`playable`](playable) | The first playable round: enemies, an attack, coins, score, a HUD, win, loss, pause, restart |

Each continues from the one before: `player` is `blank` with a player built in it, and `playable` is `player` with a game built around it. The finished game goes further again (weapons, dash, elites, permanent upgrades, a leaderboard) and moves its rules into a separate package.

## Running one

On its own, with live reload:

```bash
cd snapshots/playable
pnpm install
pnpm dev      # http://localhost:3000, reloads on save
pnpm check    # type check and tests
```

Or through the repository's stack, as a production build at the same address:

```bash
make up GAME_VERSION=playable
```

## Rules

These are meant to be read and built on, so they follow different rules from the finished game.

- **Plain Excalibur.** Scenes, actors, and collision events used directly. No `game-core`, no Docker, no design system.
- **Self-contained.** Each folder has its own `package.json` with exact versions, `tsconfig.json`, and copy of the sprite sheet. Nothing is imported from outside the folder, so the folder can be handed out on its own.
- **Small files, one idea each.** Logic that needs no engine (movement maths, damage, spawn positions, scoring) lives in pure functions with tests beside them.
- **No more than the version needs.** `player` has no enemies; `playable` has no weapons catalog, dash, upgrades, or saved progress.
- **Deterministic.** Seeded random numbers, and elapsed time instead of frame counts.

Changing the finished game does not require changing these, and they should not grow to match it.
