/** A status history, newest first. One step can write two lines at the same moment (recording a CoE writes "CoE / VoE issued" and
 *  "Awaiting induction"); those are ordered by what follows what, so the line that starts where the other ended is the newer one. */
export function newestFirst<T>(rows: readonly T[], read: (row: T) => { at: string; from: string | null | undefined; to: string }): T[] {
  const time = (row: T) => Date.parse(read(row).at) || 0;
  const sorted = [...rows].sort((a, b) => time(b) - time(a));
  const out: T[] = [];
  for (let i = 0; i < sorted.length;) {
    let end = i + 1;
    while (end < sorted.length && read(sorted[end]).at === read(sorted[i]).at) end++;
    const same = sorted.slice(i, end);
    while (same.length) {
      // the newest of these: no other line of the same moment starts where it ended (a loop keeps the order given)
      const at = same.findIndex((row) => !same.some((other) => other !== row && read(other).from === read(row).to));
      out.push(...same.splice(Math.max(at, 0), 1));
    }
    i = end;
  }
  return out;
}
