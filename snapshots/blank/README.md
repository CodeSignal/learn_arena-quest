# Arena Quest: the blank version

An empty Vite and TypeScript project with Excalibur installed and the sprite sheet in place. Nothing runs yet. The next version, `player`, builds this up to a keyboard-controlled, animated player.

```bash
pnpm install
pnpm dev      # http://localhost:3000, reloads on save
pnpm check    # type check
```

| Path                             | What it is                                              |
| -------------------------------- | ------------------------------------------------------- |
| `index.html`                     | The page, with the `<canvas id="game-canvas">` to use   |
| `src/main.ts`                    | Where the game starts. Empty                            |
| `public/sprites/arena-quest.png` | Sprite sheet: 8 columns by 5 rows of 48 by 48 px frames |

Sprite sheet rows, top to bottom: player walk (4 frames), chaser, swarm, brute, then tiles and items (floor, wall, two gem frames, dart, orb, health pack).
