// INSTALL-BUTTON (owner 2026-12-24): is this a phone or tablet, or a computer? One answer for every install button.
// rule-policy: technical install-button 2026-12-24 owner (INSTALL-BUTTON): device check for the install buttons; no configurable value.
export type Device = "handheld" | "computer";
export function deviceOf(agent: string, touchPoints: number, coarse: boolean): Device {
  if (/Android|iPhone|iPad|iPod/i.test(agent)) return "handheld";
  if (/Macintosh/.test(agent) && touchPoints > 1) return "handheld"; // an iPad calls itself a Mac
  if (/X11; Linux/.test(agent) && touchPoints > 0 && coarse) return "handheld"; // Android with "Desktop site" on
  return "computer"; // a Windows laptop with a touch screen too
}
export const thisDevice = (): Device => typeof navigator === "undefined" ? "computer" : deviceOf(navigator.userAgent, navigator.maxTouchPoints ?? 0, window.matchMedia?.("(pointer: coarse)").matches === true);

export type AppButton = "phone" | "computer" | "desktop" | "desktop-off";
/** Which app buttons a menu shows. `desktop`: the desktop app download as the server answers it (undefined = still asking, null = not for this person). */
export function appButtons(s: { device: Device; inDesktopApp: boolean; installed: boolean; /** the browser can install the site now */ offer: boolean; phone: boolean; desktop: { on: boolean; admin: boolean } | null | undefined }): AppButton[] {
  if (s.inDesktopApp) return [];
  if (s.device === "handheld") return !s.installed && s.phone ? ["phone"] : [];
  if (s.desktop === undefined) return []; // nothing until the answer is there, so no button appears and disappears
  if (s.desktop?.on) return ["desktop"];
  return [...(s.offer && !s.installed ? ["computer" as const] : []), ...(s.desktop?.admin ? ["desktop-off" as const] : [])];
}
