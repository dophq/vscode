/** Key names in two environments, split by where they are. */
export interface KeyComparison {
  onlyInBase: string[];
  onlyInOther: string[];
  inBoth: string[];
}

export function compareKeys(base: Iterable<string>, other: Iterable<string>): KeyComparison {
  const a = new Set(base);
  const b = new Set(other);
  const sorted = (keys: string[]) => keys.sort((x, y) => x.localeCompare(y));
  return {
    onlyInBase: sorted([...a].filter((key) => !b.has(key))),
    onlyInOther: sorted([...b].filter((key) => !a.has(key))),
    inBoth: sorted([...a].filter((key) => b.has(key))),
  };
}

/**
 * Stored keys no file in the workspace reads. A hint, not a verdict: a
 * key can be read by a deploy script outside the workspace, by a library
 * that reads the whole environment, or under a name built at runtime.
 */
export function unusedKeys(stored: Iterable<string>, read: ReadonlySet<string>): Set<string> {
  return new Set([...stored].filter((key) => !read.has(key)));
}
