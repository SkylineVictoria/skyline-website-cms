import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { messageOf, social, type Brand, type Look, type SocialRole, type TeamRow } from "./api";
import PlatformCards from "./PlatformCards";
import { Btn, input, Loading, Note, Panel, Problem } from "./kit";
import { LOOKS } from "./looks";

const DRAFT = "social-brand-draft";
const words = (s: string) => s.split(/[,\n]/).map((w) => w.trim()).filter(Boolean);
type Draft = { tagline: string; voice: string; hashtags: string; avoidWords: string; look: Look };
const toDraft = (b: Brand): Draft => ({ tagline: b.tagline, voice: b.voice, hashtags: b.hashtags.join(", "), avoidWords: b.avoidWords.join(", "), look: b.look });
const kept = (): Draft | null => { try { return JSON.parse(window.localStorage.getItem(DRAFT) ?? "null") as Draft | null; } catch { return null; } };
const keep = (d: Draft | null) => { try { if (d) window.localStorage.setItem(DRAFT, JSON.stringify(d)); else window.localStorage.removeItem(DRAFT); } catch { /* private mode: not kept */ } };

function BrandKit({ canEdit }: { canEdit: boolean }) {
  const [brand, setBrand] = useState<Brand | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => social<Brand>("social_brand_get").then((b) => { setBrand(b); setDraft(kept() ?? toDraft(b)); setError(""); }).catch((e) => setError(messageOf(e))), []);
  useEffect(() => { void load(); }, [load]);
  if (!brand || !draft) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Loading the brand kit" />;
  const set = (patch: Partial<Draft>) => { const next = { ...draft, ...patch }; setDraft(next); keep(next); setNote(""); };
  const save = async () => {
    setBusy(true); setError("");
    try { const b = await social<Brand>("social_brand_save", { p: { ...draft, hashtags: words(draft.hashtags), avoidWords: words(draft.avoidWords) } }, true); keep(null); setBrand(b); setDraft(toDraft(b)); setNote("Brand kit saved."); }
    catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  const missing = [!brand.logo && "logo", !brand.rto && "RTO number", !brand.cricos && "CRICOS code"].filter(Boolean);
  return <Panel title="Brand kit" note="Used on every poster and post." testId="social-brand">
    <div className="mb-5 flex flex-wrap items-center gap-4 rounded-2xl bg-[#ECEEF0] p-4">
      {brand.logo ? <img src={brand.logo} alt={brand.name} className="h-12 max-w-[200px] object-contain" /> : null}
      <p className="m-0 text-sm text-[#23282D]">{brand.name}<br />RTO {brand.rto || "missing"} · CRICOS {brand.cricos || "missing"}</p>
      <p className="m-0 basis-full text-sm text-[#55595E]">{missing.length ? `Add the ${missing.join(", ")} in Website Settings first.` : brandText("Always added by Skyline. Change them in Website Settings.")}</p>
    </div>
    <fieldset disabled={!canEdit || busy} className="space-y-4">
      <div><p className="m-0 text-sm font-semibold">Usual look</p><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Usual look">
        {(Object.keys(LOOKS) as Look[]).map((k) => <button key={k} type="button" role="radio" aria-checked={draft.look === k} data-testid={`look-${k}`} onClick={() => set({ look: k })} style={{ background: LOOKS[k].bg, color: LOOKS[k].ink }}
          className={`min-h-[56px] rounded-xl border border-[#8A9097] font-semibold ${draft.look === k ? "outline outline-4 outline-offset-2 outline-[#23282D]" : ""}`}>{LOOKS[k].label}{draft.look === k ? " ✓" : ""}</button>)}</div></div>
      {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value. */}
      <label className="block text-sm font-semibold">Tagline<input className={input} maxLength={120} value={draft.tagline} onChange={(e) => set({ tagline: e.target.value })} placeholder="Real skills. Real workshops." /></label>
      {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value. */}
      <label className="block text-sm font-semibold">How we sound<textarea className={input} rows={3} maxLength={600} value={draft.voice} onChange={(e) => set({ voice: e.target.value })} placeholder="Friendly and clear. Short sentences." /></label>
      <label className="block text-sm font-semibold">Usual hashtags<input className={input} value={draft.hashtags} onChange={(e) => set({ hashtags: e.target.value })} placeholder={brandText("#SLIT, #Melbourne")} /></label>
      <label className="block text-sm font-semibold">Words we never use<input className={input} value={draft.avoidWords} onChange={(e) => set({ avoidWords: e.target.value })} placeholder="cheap, easy" /></label>
      {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value. */}
      {canEdit ? <Btn data-testid="brand-save" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save brand kit"}</Btn> : <p className="m-0 text-sm text-[#55595E]">Only an Admin or an Approver can change this.</p>}
      {note ? <Note>{note}</Note> : null}{error ? <Note bad>{error}</Note> : null}
    </fieldset>
  </Panel>;
}

// rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value.
const PARTS: { role: SocialRole | null; label: string }[] = [{ role: null, label: "No access" }, { role: "writer", label: "Writer" }, { role: "approver", label: "Approver" }];
function Team() {
  const [rows, setRows] = useState<TeamRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(() => social<TeamRow[]>("social_team").then((r) => { setRows(r); setError(""); }).catch((e) => setError(messageOf(e))), []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const save = async (id: string, role: SocialRole | null) => {
    setBusy(id); setError("");
    try { setRows(await social<TeamRow[]>("social_team_save", { p_user: id, p_role: role }, true)); } catch (e) { setError(messageOf(e)); } finally { setBusy(""); }
  };
  if (!rows) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Loading the team" />;
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value.
  return <Panel title="Team" note="A Writer writes. An Approver checks and posts. An Admin does everything." testId="social-team">
    <ul className="m-0 list-none divide-y divide-[#ECEEF0] p-0">{rows.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0"><p className="m-0 font-semibold text-[#23282D]">{r.name}</p><p className="m-0 break-all text-sm text-[#55595E]">{r.email}</p></div>
      {r.fixed ? <span className="rounded-full bg-[#23282D] px-3 py-1 text-sm font-semibold text-white">Admin</span>
        : <div className="flex rounded-xl bg-[#ECEEF0] p-1" role="group" aria-label={`Part of ${r.name}`}>{PARTS.map((p) => <button key={p.label} type="button" disabled={busy === r.id} aria-pressed={r.role === p.role} onClick={() => { if (r.role !== p.role) void save(r.id, p.role); }}
          className={`min-h-[40px] rounded-lg px-3 text-sm font-semibold ${r.role === p.role ? "bg-white text-[#23282D] shadow-sm" : "text-[#4A4F55]"}`}>{p.label}</button>)}</div>}
    </li>)}</ul>
    {error ? <Note bad>{error}</Note> : null}
  </Panel>;
}

export default function AccountsTab({ role }: { role: SocialRole }) {
  return <div className="space-y-4"><PlatformCards role={role} /><BrandKit canEdit={role !== "writer"} />{role === "admin" ? <Team /> : null}</div>;
}
