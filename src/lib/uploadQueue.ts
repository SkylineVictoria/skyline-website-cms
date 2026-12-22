/**
 * UPLOAD-ONE-BIG (owner 2026-12-22: "Fix the 8 MB academic file upload timeout"): uploads and scans share one server worker, and
 * several files sent at once (two 8 MB academic records with two others on 21 Dec) ran it out of CPU time together ("CPU Time
 * exceeded", 546), so every one of them failed. Files are sent through this queue: small ones up to `maxParallel` at a time, a big
 * one (3 MB or more) alone, with nothing else running beside it.
 */
// rule-policy: technical upload-one-big 2026-12-22 owner (UPLOAD-ONE-BIG): a big file (3 MB or more) is sent alone; no configurable value.
export const BIG_FILE_BYTES = 3 * 1024 * 1024;

export type SizeQueue = <T>(size: number, task: () => Promise<T>) => Promise<T>;

// rule-policy: technical upload-one-big 2026-12-22 owner (UPLOAD-ONE-BIG): part of the rule recorded in fixedRules.ts; no configurable value.
export function sizeAwareQueue(maxParallel = 2, bigBytes = BIG_FILE_BYTES): SizeQueue {
  let running = 0;
  let bigRunning = false;
  const waiting: { big: boolean; start: () => void }[] = [];
  const pump = () => {
    while (waiting.length && !bigRunning) {
      const next = waiting[0];
      // A big file waits until nothing runs; a small one while there is room and no big file runs.
      // rule-policy: technical upload-one-big 2026-12-22 owner (UPLOAD-ONE-BIG): part of the rule recorded in fixedRules.ts; no configurable value.
      if (next.big ? running > 0 : running >= maxParallel) return;
      waiting.shift();
      running += 1;
      if (next.big) bigRunning = true;
      next.start();
    }
  };
  return <T,>(size: number, task: () => Promise<T>) => new Promise<T>((resolve, reject) => {
    const big = size >= bigBytes;
    waiting.push({ big, start: () => {
      task().then(resolve, reject).finally(() => { running -= 1; if (big) bigRunning = false; pump(); });
    } });
    pump();
  });
}
