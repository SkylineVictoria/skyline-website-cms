// SKYLINE-DESKTOP (owner 2026-12-24): the website's side of the desktop app. The app lets this page do two things only: ask how the agent is, and tell
// it that the punch state changed. There is no file, command or screenshot call, and the computer's secret never reaches the page (only its fingerprint).
// rule-policy: technical skyline-desktop 2026-12-24 owner (SKYLINE-DESKTOP): the bridge to the desktop app; no configurable value.

export interface AgentStatus { hash: string; device: string; os: string; version: string; recording: boolean; linked: boolean }
type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
const invoke = (): Invoke | null => (typeof window === "undefined" ? null : ((window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__?.invoke ?? null));
export const inDesktopApp = (): boolean => invoke() !== null;

/** How the agent is; `signedIn` tells it whether a staff member is signed in here (it records nothing while nobody is). */
export async function agentStatus(signedIn: boolean): Promise<AgentStatus | null> {
  const call = invoke();
  if (!call) return null;
  try { return (await call("agent_status", { signedIn })) as AgentStatus; } catch { return null; }
}
/** The punch state changed on this page: the agent asks the server now instead of at its next check. */
export async function agentPunchChanged(): Promise<void> { try { await invoke()?.("punch_changed"); } catch { /* it follows at its next check */ } }
