import { rtoZone } from "./brandText";
import { functionUrl } from "@/lib/functionRegion";
import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";

/** MULTI-TENANT: the platform area (/platform). Every call is checked again by the database (tenancy.platform_only) and written to the audit log. */
export interface Part { key: string; name: string; about: string }
export interface Usage { staff: number; students: number; applications: number; files: number; emails30: number; errors7: number }
export interface RtoRow {
  id: string; name: string; short: string; prefix: string; status: "active" | "inactive"; founding: boolean; demo: boolean; trialLabel: string | null; host: string | null;
  rto: string | null; state: string | null; logo: string; primary: string | null; createdAt: string; admins: number; usage: Usage;
}
export type Values = Record<string, string>;
export interface RtoDetail {
  id: string; status: "active" | "inactive"; founding: boolean; demo: boolean; createdAt: string; prefix: string; values: Values;
  domains: { host: string; main: boolean; verifiedAt: string | null; evidence: string | null }[];
  admins: { userId: string; name: string; email: string; active: boolean; lastSignIn: string | null }[];
  modulesOff: string[]; usage: Usage; connections: { connector: string; status: string }[];
  errors: { at: string; function: string; status: number | null; error: string; times: number }[];
  audit: { at: string; action: string; actor: string | null; details: Record<string, unknown> }[];
}
export interface PlatformAdmin { userId: string; email: string; active: boolean; since: string; you: boolean }

export async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(["22023", "23505", "P0002", "42501"].includes(error.code) && error.message ? error.message : "That did not work. Please try again.");
  return data as T;
}
/** Loads, and loads again after every change. */
export function useLoaded<T>(load: () => Promise<T>): { value: T | null; error: string; again: () => void } {
  const [value, setValue] = useState<T | null>(null), [error, setError] = useState("");
  const again = useCallback(() => { void load().then((v) => { setValue(v); setError(""); }).catch((e: unknown) => setError(e instanceof Error ? e.message : "This could not load.")); }, [load]);
  useEffect(again, [again]);
  useDataChanged(again);
  return { value, error, again };
}

/** Invites an administrator of another organisation. The request names that organisation's own address, so the login, the email and its link are its. */
export async function inviteAdmin(host: string, name: string, email: string): Promise<{ joined: boolean; emailSent: boolean; link: string | null }> {
  const { data } = await supabase.auth.getSession();
  const local = /(^|\.)localhost$/.test(host), site = local ? `${window.location.protocol}//${host}${window.location.port ? `:${window.location.port}` : ""}` : `https://${host}`;
  const answer = await fetch(functionUrl("cms-admin-users"), { method: "POST", body: JSON.stringify({ action: "invite", role: "Admin", name, email, redirectTo: `${site}/admin/set-password` }),
    headers: { "Content-Type": "application/json", apikey: String(import.meta.env.VITE_PUBLIC_SUPABASE_ANON_KEY ?? ""), Authorization: `Bearer ${data.session?.access_token ?? ""}`, "x-tenant-domain": host } }).catch(() => null);
  const said = await answer?.json().catch(() => null) as { error?: string; joined?: boolean; emailSent?: boolean; inviteLink?: string | null } | null;
  if (!answer?.ok || !said) throw new Error(said?.error ?? "The administrator could not be invited. Please try again.");
  return { joined: Boolean(said.joined), emailSent: Boolean(said.emailSent), link: said.inviteLink ?? null };
}

export const STATES = ["VIC", "NSW", "QLD", "SA", "WA", "TAS", "NT", "ACT"];
export const ZONE_OF: Record<string, string> = { VIC: "Australia/Melbourne", NSW: "Australia/Sydney", QLD: "Australia/Brisbane", SA: "Australia/Adelaide", WA: "Australia/Perth", TAS: "Australia/Hobart", NT: "Australia/Darwin", ACT: "Australia/Canberra" };
export const day = (at: string | null) => (at ? new Date(at).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() }) : "Never");

/** A logo chosen on this computer, made small enough to keep with the organisation's settings. */
export async function smallLogo(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Choose a PNG, JPG or WebP picture.");
  const picture = await createImageBitmap(file).catch(() => { throw new Error("This picture could not be read."); });
  for (const width of [480, 360, 240, 160]) {
    const scale = Math.min(1, width / picture.width, 200 / picture.height), canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale)); canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/png");
    if (data.length < 55000) return data;
  }
  throw new Error("This picture is too detailed for a logo. Choose a simpler one.");
}
