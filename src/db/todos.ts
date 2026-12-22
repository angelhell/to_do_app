function normalizeBlockedByIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const ids: number[] = [];
  for (const item of raw) {
    if (typeof item === 'number' && Number.isSafeInteger(item) && item > 0) {
      if (!ids.includes(item)) ids.push(item);
    }
  }
  return ids;
}
