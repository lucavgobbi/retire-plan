/**
 * Structural equality for plain JSON-shaped plan/scenario data (primitives, arrays, plain objects).
 * Object keys holding `undefined` are ignored; array holes count as `undefined`. Dates and class
 * instances are not supported. `-0` and `0` are treated as different (Object.is semantics).
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index++) {
      if (!deepEqual(a[index], b[index])) return false;
    }
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const defined = (record: Record<string, unknown>) => Object.keys(record).filter((key) => record[key] !== undefined);
  const keys = defined(left);
  return keys.length === defined(right).length && keys.every((key) => deepEqual(left[key], right[key]));
}
