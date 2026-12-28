// DEFAULT-PREVIEW (owner 2026-12-28: "if u change default show all dependencies how it will look"; "only one logo can be used at time
// ... when u approve it will be inherited in future docs"): before an item becomes the one in use, a drawer shows the one in use now and
// the new one side by side, and every item that uses the current one. Confirming makes the new one the default and moves each of those
// items to it (each gets its own new version, approved in the same step), so new documents use it.
// rule-policy: technical default-preview 2026-12-28 owner (LOGO-WIZARD): the switch is shown before it is made; the server makes and checks every version.
import { useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Button } from "@/pages/admin/components/ui";
import { HeaderLook, LetterheadPreview, Picture } from "./StudioContent";
import { forPreview } from "@/lib/studioDesign";
import { inTheWay, letterheadOf, makeDefault } from "@/lib/studioTemplates";
import { KIND_LABEL, ONE_IN_USE, PICTURE_KINDS, versionInUse, numberOf, studioRel, type ChangePlan, type StudioContent, type StudioItem, type StudioVersion } from "@/lib/studioApi";

// rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): one logo in use; the default takes over every item using another logo, shown before and after, in one click; the server checks every step.
export default function DefaultPreview({ item, items, versions, onClose, onDone, before }: {
  item: StudioItem; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onDone: (message: string) => void;
  /** A change waiting for approval: approved first, in the same click. */
  before?: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const clicked = useRef(false);
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");
  const one = KIND_LABEL[item.kind].one.toLowerCase();
  const versionOf = (id: string) => versionInUse(versions, id)
    ?? versions.filter((x) => x.item_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const mineV = versionOf(item.id);
  // exactly what the switch will change: the server's own plan, the same one it carries out
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): the switch is planned, numbered and made by the server; what is shown is what happens (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const [server, setServer] = useState<ChangePlan | null>(null);
  useEffect(() => { let live = true;
    void studioRel<ChangePlan>("impact", { item: item.id, level: "organisation", scope: "" }).then((p) => { if (live) setServer(p); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "What changes could not be worked out."); });
    return () => { live = false; };
  }, [item.id]);
  const plan = server?.items ?? [];
  const blocked = inTheWay(server);
  // how each will look: the new one put in where the default is used, at every level
  const swapped = (v: unknown): unknown => { if (Array.isArray(v)) return v.map(swapped); if (!v || typeof v !== "object") return v; const o = v as Record<string, unknown>;
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if (typeof o.item === "string" && typeof o.version === "string") return o.mode !== "pin" && o.role !== "relies_on" && mineV && items.find((i) => i.id === o.item)?.kind === item.kind ? { ...o, item: item.id, version: mineV.id } : o;
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, k === "overrides" ? x : swapped(x)])); };
  const planned = new Set(plan.map((p) => p.from));
  const after = versions.map((v) => (planned.has(v.id) ? { ...v, content: swapped(v.content) as StudioContent } : v));
  // the one in use now: the current default (another one), else the one those items use
  // rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): one logo in use; the default takes over every item using another logo, shown before and after, in one click; the server checks every step.
  // fixed when the drawer opens, so it does not change under the person while it works
  const [start] = useState(() => ({ wasDefault: item.is_default,
    // rule-policy: technical names-by-system 2026-12-28 owner (LOGO-WIZARD): new items are named by the system; pick from three designs; one logo in use; the server checks every step.
    now: items.find((i) => i.kind === item.kind && i.id !== item.id && i.is_default && i.status === "active") ?? null }));
  const now = start.now;
  const nothing = start.wasDefault && server !== null && !plan.length && !before;
  const look = (kind: StudioItem["kind"], at: string, vs: StudioVersion[], label: string) => {
    const c = vs.find((v) => v.id === at)?.content ?? {};
    const r = (x: unknown) => (x && typeof x === "object" && "version" in x ? vs.find((v) => v.id === (x as { version: string }).version) : undefined);
    const o = c as Record<string, unknown>;
    const logo = r(o.logo)?.content.file?.path; const cols = r(o.colours)?.content.colours;
    return <div className="flex-1 space-y-1"><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{label}</p>
      {kind === "letterhead" ? <LetterheadPreview content={c} versions={vs} />
        // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
        : kind === "policy" ? (() => { const lh = letterheadOf(c); const l = vs.find((v) => v.id === lh?.version); return l ? <LetterheadPreview content={l.content} versions={vs} body={forPreview(c.html ?? "")} /> : null; })()
        : kind === "header" ? <HeaderLook content={c} versions={vs} />
        : <div className="space-y-2 rounded-md border border-background-200 bg-white p-3">
          <div className="flex h-16 items-center justify-center">{logo ? <Picture path={logo} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-foreground-400">No logo</span>}</div>
          {Array.isArray(cols) && cols.length ? <div className="flex gap-1">{cols.map((x, n) => <span key={n} className="h-4 flex-1 rounded-sm border border-background-200" style={{ background: x.hex }} title={x.hex} />)}</div> : null}</div>}</div>;
  };
  const show = (it: StudioItem | null, label: string) => { const v = it ? versionOf(it.id) : undefined; return <div className="flex-1 space-y-1">
    <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{label}</p>
    <div className="flex h-28 items-center justify-center rounded-md border border-background-200 bg-white p-2">
      {v && it?.kind === "header" ? <div className="w-full"><HeaderLook content={v.content} versions={versions} /></div> : v?.content.file?.path ? <Picture path={v.content.file.path} alt="" className="max-h-full max-w-full object-contain" /> : v?.content.html ? <div className="studio-html max-h-full w-full overflow-hidden text-[10px]" dangerouslySetInnerHTML={{ __html: forPreview(v.content.html) }} /> : <span className="text-sm text-foreground-400">{it ? "No picture" : `No ${one} in use yet`}</span>}</div>
    {it ? <p className="text-xs text-foreground-600">{it.name}{v?.state === "published" ? ` · ${numberOf(v)}` : ""}</p> : null}</div>; };
  // rule-policy: technical names-by-system 2026-12-28 owner (LOGO-WIZARD): new items are named by the system; pick from three designs; one logo in use; the server checks every step.
  const title = nothing ? `“${item.name}” is the ${one} in use` : start.wasDefault ? `Move everything to “${item.name}”` : `Use “${item.name}” as the ${one}`;
  // one click does it all; a second click is ignored
  const go = () => {
    if (clicked.current) return;
    clicked.current = true; setBusy(true); setError("");
    void (async () => {
      if (before) await before().catch((e) => { if (!/already published/i.test(e instanceof Error ? e.message : "")) throw e; });
      // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      const r = await makeDefault(item.id, "organisation", "", `${item.name} is now the ${one} in use`);
      onDone(`“${item.name}” is now the ${one} in use${r.made.length ? `: ${r.made.map((m) => `${m.name} ${m.number}`).join(", ")} now use it` : ""}. New documents use it.${r.said ? ` ${r.said}` : ""}`);
    })().catch((e) => { clicked.current = false; setBusy(false); setError(e instanceof Error ? e.message : `It could not be made the ${one} in use.`); });
  };
  // rule-policy: technical names-by-system 2026-12-28 owner (LOGO-WIZARD): new items are named by the system; pick from three designs; one logo in use; the server checks every step.
  return <Drawer title={title} onClose={onClose} testId="studio-default-preview"
    /* // rule-policy: technical names-by-system 2026-12-28 owner (LOGO-WIZARD): new items are named by the system; pick from three designs; one logo in use; the server checks every step. */
    actions={<><Button variant="outline" onClick={onClose} disabled={busy}>{nothing ? "Close" : "Cancel"}</Button>{nothing ? null : <Button icon={busy ? "ri-loader-4-line" : "ri-check-line"} disabled={busy || !server || Boolean(blocked)} title={blocked ? `Finish first: ${blocked}` : !server ? "Working out what changes" : undefined} onClick={go} data-testid="studio-default-confirm">{busy ? "Switching…" : start.wasDefault ? `Move them to this ${one}` : before ? `Approve and use this ${one}` : `Use this ${one}`}</Button>}</>}>
    <div className="space-y-4">
      {PICTURE_KINDS.includes(item.kind) || ONE_IN_USE.includes(item.kind) ? (nothing ? <div className="flex gap-3">{show(item, "In use now")}</div> : <div className="flex gap-3">{show(now, "In use now")}{show(item, "After")}</div>) : null}
      {plan.length ? <div className="space-y-2">
        <p className="text-sm font-medium text-foreground-800">These switch to {item.name} (open one to see how it will look). Documents already sent keep what they had.</p>
        <ul className="divide-y divide-background-200 rounded-md border border-background-200">{plan.map((p) => { const on = open === p.item;
          // rule-policy: technical names-by-system 2026-12-28 owner (LOGO-WIZARD): new items are named by the system; pick from three designs; one logo in use; the server checks every step.
          return <li key={p.item} data-testid="studio-default-used">
            <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-background-50" aria-expanded={on} onClick={() => setOpen(on ? "" : p.item)}>
              <span className="flex items-center gap-1 font-medium text-foreground-900"><i className={on ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />{p.name}</span>
              <span className="text-xs text-foreground-500">{KIND_LABEL[p.kind].one} · <span className="font-mono">{p.from_number} → {p.to_number}</span>{p.blocked ? <span className="text-red-700"> · {p.blocked}</span> : null} · {on ? "Hide" : "See how it looks"}</span></button>
            {on ? <div className="flex gap-3 px-3 pb-3">{look(p.kind, p.from, versions, "Now")}{look(p.kind, p.from, after, "After")}</div> : null}</li>; })}</ul></div>
        : <p className="text-sm text-foreground-600">{!server ? "Working out what changes…" : nothing ? `Everything already uses ${item.name}. Nothing needs to change.` : `Nothing else needs to change: new documents will use ${item.name}.`}</p>}
      {server?.pinned.length ? <p className="text-xs text-foreground-600">Fixed to their own version, so left as they are: {server.pinned.map((p) => p.name).join(", ")}.</p> : null}
      {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
      {blocked ? <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900" data-testid="studio-default-blocked">Finish first: {blocked}. Until then nothing changes.</p> : null}
      {error ? <p role="alert" className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
    </div>
  </Drawer>;
}
