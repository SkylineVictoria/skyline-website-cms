// COURSE-UNIT-ORDER (owner 2026-12-08): the delivery-order rules shared by the Add units step (prerequisites always first).
// rule-policy: technical course-unit-order 2026-12-08 owner (COURSE-UNIT-ORDER): delivery order 1..N per course, prerequisites first; no configurable value.
export interface OrderItem { code: string; name: string; hours: number | null; prereqs: string[]; isNew: boolean }

export const unitKey = (code: string) => code.trim().toUpperCase();

/** Does `a` need `b` first? */
export const needs = (a: OrderItem | undefined, b: OrderItem | undefined) => !!a && !!b && a.prereqs.some((code) => unitKey(code) === unitKey(b.code));
/** Is this unit a prerequisite of another unit in the list? */
export const isPrereq = (item: OrderItem | undefined, all: OrderItem[]) => !!item && all.some((other) => other !== item && needs(other, item));

/**
 * The order kept as close as possible to `prev`: units no longer listed drop out, new ones go at the end, then prerequisite units move to
 * the start as one block and every unit follows the units it needs (stable: a valid order is returned unchanged).
 */
export function syncOrder(prev: string[], items: OrderItem[]): string[] {
  const byKey = new Map(items.map((item) => [unitKey(item.code), item]));
  const kept = prev.filter((code) => byKey.has(unitKey(code))).map(unitKey);
  const order = [...kept, ...items.map((item) => unitKey(item.code)).filter((code) => !kept.includes(code))];
  const all = [...byKey.values()];
  const sortBlock = (block: string[]) => {
    const left = [...block];
    const out: string[] = [];
    while (left.length) {
      const i = left.findIndex((code) => !left.some((other) => other !== code && needs(byKey.get(code), byKey.get(other))));
      out.push(...left.splice(i < 0 ? 0 : i, 1));
    }
    return out;
  };
  const prereqs = order.filter((code) => isPrereq(byKey.get(code), all));
  return [...sortBlock(prereqs), ...sortBlock(order.filter((code) => !prereqs.includes(code)))];
}

/** Why this order breaks the prerequisites-first rule, or "" when it is fine. */
export function orderProblem(order: string[], items: OrderItem[]): string {
  const byKey = new Map(items.map((item) => [unitKey(item.code), item]));
  const all = [...byKey.values()];
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      if (needs(byKey.get(order[i]), byKey.get(order[j]))) return `${order[i]} needs ${order[j]} first.`;
    }
  }
  const firstPlain = order.findIndex((code) => !isPrereq(byKey.get(code), all));
  const latePrereq = firstPlain < 0 ? -1 : order.findIndex((code, i) => i > firstPlain && isPrereq(byKey.get(code), all));
  if (latePrereq >= 0) return `${order[latePrereq]} is a prerequisite unit: prerequisite units are taught first.`;
  return "";
}
