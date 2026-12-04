# Arena Quest: the player version

A player you can move around a one-screen arena with WASD or the arrow keys, animated from the sprite sheet. No enemies, combat, score, or HUD yet: the next version, `playable`, adds them.

```bash
pnpm install
pnpm dev      # http://localhost:3000, reloads on save
pnpm check    # type check and tests
```

| File                 | What it holds                                                          |
| -------------------- | ---------------------------------------------------------------------- |
| `src/main.ts`        | The engine, the loader, and the first scene                            |
| `src/config.ts`      | Sizes and speeds                                                       |
| `src/arena-scene.ts` | The scene: floor and player                                            |
| `src/player.ts`      | The player actor: keyboard input, velocity, walls, animation           |
| `src/movement.ts`    | Movement maths with no engine code, so it can be tested without a page |
| `src/sprites.ts`     | The sprite sheet, sprites, and animations                              |
| `src/floor.ts`       | The arena floor and walls, drawn from tiles                            |

In the browser console, `game` is the running engine.
