# Arena Quest sprite sheet

Hand `arena-quest.png` and this folder to a designer. The game loads that PNG as-is. Replace the file in place; do not rename it.

`arena-quest-guide.png` is a labeled overlay for layout only. It is not used at runtime.

## Contract

| Property         | Value                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------- |
| File             | `arena-quest.png`                                                                      |
| Image size       | **384 × 240** px                                                                       |
| Frame size       | **48 × 48** px                                                                         |
| Grid             | **8 columns × 5 rows**                                                                 |
| Padding / margin | none                                                                                   |
| Background       | transparent                                                                            |
| Origin           | center of each cell                                                                    |
| Facing           | **+X (right)**. Characters stay upright and flip when moving left. Darts still rotate. |

Keep unused cells empty. Extra frames can go in those cells later without changing the grid.

## Cells

| Row | Columns | Name            | Notes                         |
| --: | ------- | --------------- | ----------------------------- |
|   0 | 0–3     | Hunter (player) | visored soldier, 4-frame walk |
|   1 | 0–3     | Chaser          | cyber wolf, 4-frame run       |
|   2 | 0–3     | Swarm           | bat, 4-frame wing flap        |
|   3 | 0–3     | Brute           | crystal golem, 4-frame stomp  |
|   4 | 0       | Floor tile      | fills the cell                |
|   4 | 1       | Wall tile       | fills the cell                |
|   4 | 2–3     | XP gem          | 2-frame pulse                 |
|   4 | 4       | Dart            | projectile, tip to the right  |
|   4 | 5       | Orb             | orbit shard                   |
|   4 | 6       | Health pack     | medkit / heal pickup          |
| 0–3 | 4–7     | unused          | leave transparent             |
|   4 | 7       | unused          | leave transparent             |

Drop the new PNG here and reload the game. No code change is needed unless you change the grid size.
