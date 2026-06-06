/**
 * Update a single item in a collection by ID, auto-setting updated_at to Date.now().
 */
export function updateCollectionItemWithTimestamp<T extends { id: number; updated_at: number }>(
  items: T[],
  id: number,
  updates: Partial<Omit<T, "id" | "created_at">>,
): T[] {
  const updatedAt = Date.now();
  return items.map((item) => (item.id === id ? { ...item, ...updates, updated_at: updatedAt } : item));
}
