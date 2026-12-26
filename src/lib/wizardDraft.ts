// WIZARD-FRAMEWORK (owner 2026-12-26): a wizard's answers kept on this device, so it can be closed and resumed.
import { useEffect, useState } from "react";

/** Wizard answers kept on this device under a name, restored when the wizard opens again. */
export function useWizardDraft<T extends object>(name: string, start: T): [T, (patch: Partial<T>) => void, () => void, boolean] {
  const key = `wizard:${name}`;
  const [resumed] = useState(() => { try { return Boolean(localStorage.getItem(key)); } catch { return false; } });
  const [value, setValue] = useState<T>(() => { try { const raw = localStorage.getItem(key); return raw ? { ...start, ...(JSON.parse(raw) as Partial<T>) } : start; } catch { return start; } });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: nothing is kept */ } }, [key, value]);
  const clear = () => { try { localStorage.removeItem(key); } catch { /* nothing kept */ } };
  return [value, (patch) => setValue((v) => ({ ...v, ...patch })), clear, resumed];
}

