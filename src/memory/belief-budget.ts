/**
 * How many beliefs about the owner go into a turn, from how much of today's
 * token budget is used: more context while there is room, less as it runs
 * out. With no daily budget set, usage reads 0%: the generous end.
 */
export function beliefsForBudget(usedPercent: number): number {
  if (!Number.isFinite(usedPercent) || usedPercent < 50) return 8;
  if (usedPercent < 85) return 5;
  return 2;
}
