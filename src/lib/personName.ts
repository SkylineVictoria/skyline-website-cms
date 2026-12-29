// HR-PORTAL-TIDY (owner 2026-12-25): "Show names in consistent capitals, display only." The stored legal name never changes; edit forms and
// documents keep showing it exactly as stored.
const SMALL = new Set(["de", "da", "di", "du", "del", "della", "der", "den", "van", "von", "la", "le", "bin", "binti", "al", "el"]);
const cap = (s: string) => s.replace(/(^|[-'’])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
/** "mihir amin" and "MIHIR AMIN" -> "Mihir Amin"; a name typed with its own capitals (McDonald, O'Brien, JP) stays as typed. */
export function showName(name: string | null | undefined): string {
  const words = (name ?? "").trim().split(/\s+/), shouted = words.join("") === words.join("").toUpperCase();
  return words.map((w, i) => {
    const lower = w.toLowerCase();
    if (w === lower) return i > 0 && SMALL.has(w) ? w : cap(w);
    if (w === w.toUpperCase() && (shouted ? w.length > 1 : w.replace(/[^\p{L}]/gu, "").length > 3)) return i > 0 && SMALL.has(lower) ? lower : cap(lower);
    return w;
  }).join(" ");
}
/** Names for a sentence; two people with the same name also show their email. */
export function sameNames<T extends { profileId: string; name: string }>(people: T[]): Set<string> {
  const seen = new Map<string, string[]>(); for (const p of people) { const k = p.name.trim().toLowerCase(); seen.set(k, [...(seen.get(k) ?? []), p.profileId]); }
  return new Set([...seen.values()].filter((ids) => new Set(ids).size > 1).flat());
}
