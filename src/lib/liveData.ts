// LIVE-DATA (owner 2026-12-10: "page must be refreshed automatically when data is changed ... make it a single page application, don't
// ask for refresh in all the app"): every successful write through the shared Supabase client (a table insert / update / delete, an RPC or
// an Edge Function action that changes data) announces "data changed"; open screens listening with useDataChanged load their data again
// in place (no page reload). Other tabs of the app hear it too (BroadcastChannel), and a tab shown again after a while catches up.
// rule-policy: technical live-data 2026-12-10 owner (LIVE-DATA): screens reload their data after a write; fixed, no configurable value.
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

const EVENT = "skyline:data-changed";
const channel: BroadcastChannel | null = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("skyline-data") : null;

// Reads never announce. An action / function name is a write when one of its "_"-separated words is one of these verbs (whole words:
// "enrolments_workspace" or "course_setup_ready" are reads); the wizard lock heartbeat, logging and
// previews are not writes for this purpose.
const WRITE = /(^|_)(save|set|create|insert|add|update|edit|delete|remove|assign|unassign|enrol|withdraw|finish|go_live|onboard|apply|cancel|approve|reject|decide|archive|restore|move|import|generate|submit|mark|sign|release|pause|reopen|toggle|link|unlink|upload|reset|void|book|swap|merge|close|publish|discard|confirm|complete|resolve|send|replace|rename|copy|duplicate|split|extend|defer|transfer|record|allocate|take_off|reschedule|place|unplace|activate|deactivate|retire|clear|setup|hold|change)($|_)/i;
const NOT_WRITE = /(^|_)(get|list|read|search|find|preview|check|load|count|summary|lookup|options|stats|report|export|history|detail|view|due|availability|acquire|heartbeat|renew|touch|ping|log|track|audit|is|has|can|ready|info|board|workspace|ids|waiting|missed|my)($|_)/i;

let timer: number | undefined;
let recent: number[] = [];
let quietUntil = 0;
function fire(remote: boolean) {
  if (typeof window === "undefined") return;
  const now = Date.now();
  if (now < quietUntil) return;
  // loop breaker: a screen whose reload itself looked like a write would announce for ever; more than 20 in 30 s goes quiet for 30 s
  recent = recent.filter((t) => now - t < 30000);
  // one write can announce more than once (the shared client and the caller): together they are one reload, counted once
  if (timer === undefined) recent.push(now);
  if (recent.length > 20) { quietUntil = now + 30000; recent = []; return; }
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = undefined;
    window.dispatchEvent(new CustomEvent(EVENT));
    if (!remote) channel?.postMessage("changed");
  }, 250);
}
channel?.addEventListener("message", () => fire(true));
if (typeof document !== "undefined") {
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 60000) fire(true); // back after a minute or more: others may have changed things
  });
}

/** Announces a change made outside the shared client (or by hand). */
export function announceDataChanged(): void { fire(false); }

function actionOf(body: unknown): string {
  if (typeof body !== "string" || !body.startsWith("{")) return "";
  try {
    const b = JSON.parse(body) as Record<string, unknown>;
    if (b.p_preview === true || b.preview === true || b.dryRun === true) return "-preview";
    const a = b.p_action ?? b.action ?? b.op;
    return typeof a === "string" ? a : "";
  } catch { return ""; }
}

/** Called by the shared client after every successful answer: announces when the request changed data. */
export function noteRequest(url: string, method: string, body: unknown): void {
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return;
  const path = (() => { try { return new URL(url).pathname; } catch { return url.split("?")[0]; } })();
  if (path.includes("/auth/v1/") || path.includes("/storage/v1/object/sign") || path.includes("/storage/v1/object/list")) return;
  const rpc = path.match(/\/rest\/v1\/rpc\/([^/?]+)/)?.[1];
  const fn = path.match(/\/functions\/v1\/([^/?]+)/)?.[1];
  if (!rpc && !fn) {
    if (path.includes("/rest/v1/") || path.includes("/storage/v1/object/")) fire(false); // a table insert / update / delete or an upload
    return;
  }
  const action = actionOf(body);
  if (action === "-preview") return;
  const name = action || (rpc ?? fn ?? "");
  // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): intake_enrol_batches only reads (the side's batches), though "enrol" in its name looks like a write (STUDENT-PLACE screens 2026-12-16: it looped the Add to batch drawer)
  // STUDENT-FOUR-FOLDERS (2026-12-23): induction_setup_pending ("setup") and axcelerate_import_allowed ("import") only read; as writes they
  // reloaded every open screen again and again (a request storm on the Students list and the student record)
  // rule-policy: technical live-data 2026-12-23 owner (STUDENT-FOUR-FOLDERS): two reads named like writes are reads; no configurable value.
  if (rpc === "rto_wizard_session" || rpc === "intake_enrol_batches" || rpc === "induction_setup_pending" || rpc === "axcelerate_import_allowed" || /report|error|log/i.test(fn ?? "")) return;
  if (action ? WRITE.test(action) && !NOT_WRITE.test(action) : WRITE.test(name) && !NOT_WRITE.test(name)) fire(false);
}

/** Runs `reload` (latest version) whenever data changes in this tab or another one. */
export function useDataChanged(reload: () => unknown): void {
  const ref = useRef(reload);
  useEffect(() => { ref.current = reload; });
  useEffect(() => {
    const run = () => { try { void ref.current(); } catch { /* the screen shows its own errors */ } };
    // someone typing keeps what they typed: the reload waits until they leave the field
    let waiting = false;
    const f = () => {
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(checkbox|radio|button|submit)$/i.test((el as HTMLInputElement).type ?? "")));
      if (!typing) { run(); return; }
      if (waiting) return;
      waiting = true;
      el!.addEventListener("blur", () => { waiting = false; run(); }, { once: true });
    };
    window.addEventListener(EVENT, f);
    return () => window.removeEventListener(EVENT, f);
  }, []);
}

/**
 * KEEP-TYPED: fills a form's state from the server. On a live reload (live = true: something changed elsewhere) what the person changed and has not
 * saved yet stays on the screen; a first load, or the load after their own save, always shows the server's values.
 */
// rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): a live reload never throws away unsaved typing; no configurable value.
export function useKept<T>(set: Dispatch<SetStateAction<T>>): (next: T, live?: boolean) => void {
  const filled = useRef<string | null>(null);
  return useCallback((next: T, live = false) => {
    const before = filled.current; filled.current = JSON.stringify(next);
    set((now) => (live && before !== null && JSON.stringify(now) !== before ? now : next));
  }, [set]);
}

/** A number that goes up whenever data changes (this tab or another): put it in a loading effect's dependencies to load again in place. */
export function useDataVersion(): number {
  const [v, setV] = useState(0);
  useDataChanged(() => setV((x) => x + 1));
  return v;
}
