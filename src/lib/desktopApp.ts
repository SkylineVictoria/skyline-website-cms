// SKYLINE-DESKTOP (owner 2026-12-24): the website's side of the desktop app. The app lets this page do two things only: ask how the agent is, and tell
// it that the punch state changed. There is no file, command or screenshot call, and the computer's secret never reaches the page (only its fingerprint).
// DESKTOP-LINK-FIX (owner 2026-12-24): a failed answer is never hidden; the caller gets the reason and shows it, and the app shows the same in the tray.
// rule-policy: technical skyline-desktop 2026-12-24 owner (SKYLINE-DESKTOP): the bridge to the desktop app; no configurable value.
import { brandText } from "./brandText";

export interface AgentStatus { hash: string; device: string; os: string; version: string; recording: boolean; linked: boolean; /** From 1.0.2: "blocked" = switched off in Windows itself. */ autostart?: "on" | "off" | "blocked" }
type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
const invoke = (): Invoke | null => (typeof window === "undefined" ? null : ((window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__?.invoke ?? null));
export const inDesktopApp = (): boolean => invoke() !== null;

/** The app sends this when "Not set up yet" is chosen in the tray. */
export const OPEN_SETUP = "skyline:desktop-setup";
/** The same words are used in the tray (Skyline-Desktop, NO_ANSWER). */
export const NO_ANSWER = brandText("The app and this page cannot reach each other. Quit Skyline from the tray and open it again.");
const ANSWER_WITHIN = 10_000;

/** How the agent is; `signedIn` tells it whether a staff member is signed in here (it records nothing while nobody is), `problem` what the tray shows. Fails with a reason to show. */
export async function agentStatus(signedIn: boolean, problem = ""): Promise<AgentStatus> {
  const call = invoke();
  let timer: number | undefined;
  try {
    if (!call) throw new Error("no app");
    const late = new Promise<never>((_, refuse) => { timer = window.setTimeout(() => refuse(new Error("no answer")), ANSWER_WITHIN); });
    const answer = (await Promise.race([call("agent_status", { signedIn, problem }), late])) as AgentStatus | null;
    if (!answer?.hash) throw new Error("no answer");
    return answer;
  } catch (e) {
    console.warn("Skyline Desktop:", e instanceof Error ? e.message : String(e));
    throw new Error(NO_ANSWER, { cause: e });
  } finally { window.clearTimeout(timer); }
}
/** The punch state changed on this page: the agent asks the server now instead of at its next check. */
export async function agentPunchChanged(): Promise<void> { try { await invoke()?.("punch_changed"); } catch { /* it follows at its next check, and agentStatus reports an app that does not answer */ } }
