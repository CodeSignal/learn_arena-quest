export function xpCostForLevel(level: number, first: number, growth: number): number {
  return Math.round(first * growth ** (level - 1));
}

export function levelFromXp(xp: number, first: number, growth: number): number {
  let level = 1;
  let spent = 0;
  while (level < 99) {
    const cost = xpCostForLevel(level, first, growth);
    if (xp < spent + cost) {
      break;
    }
    spent += cost;
    level += 1;
  }
  return level;
}

export function xpProgress(
  xp: number,
  first: number,
  growth: number,
): { level: number; into: number; needed: number } {
  const level = levelFromXp(xp, first, growth);
  let spent = 0;
  for (let step = 1; step < level; step += 1) {
    spent += xpCostForLevel(step, first, growth);
  }
  return {
    level,
    into: Math.max(0, xp - spent),
    needed: xpCostForLevel(level, first, growth),
  };
}
