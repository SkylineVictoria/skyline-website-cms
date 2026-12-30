// STUDENT-BOARD (owner 2026-12-23): Post an ad, one question per screen. Every new or changed ad waits for a SLIT Admin.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import { useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { board, CATEGORIES, categoryOf, DETAIL_QUESTION, JOB_NOTICE, messageOf, newKey, SAFETY_TIPS, uploadPhoto, useBoardData, useDraft, type Ad, type Category } from "@/lib/board";
import { Big, CategoryIcon, SafetyBox, States } from "./parts";

interface Form { kind: "" | "offer" | "need"; category: "" | Category; title: string; details: string; priceKind: "amount" | "free" | "ask" | "none"; price: string;
  suburb: string; days: number; truth: boolean; ownWorkplace: boolean; key: string }
const EMPTY: Form = { kind: "", category: "", title: "", details: "", priceKind: "amount", price: "", suburb: "", days: 0, truth: false, ownWorkplace: false, key: "" };
const STEPS = ["what", "title", "details", "price", "suburb", "check", "photo", "days", "send"] as const;
type Step = typeof STEPS[number];
const STEP_FIELD: Partial<Record<string, Step>> = { title: "title", details: "details", price: "price", suburb: "suburb", category: "what", photo: "photo" };

export default function PostDrawer({ id, onClose, onDone }: { id: string | null; onClose: () => void; onDone: () => void }) {
  const editing = Boolean(id);
  const existing = useBoardData<Ad>("board_ad", id ? { p_id: id } : null);
  const home = useBoardData<{ adDays: number; categoriesOff: string[] }>("board_home", { p: { category: "none" } });
  const [f, setF, clear] = useDraft<Form>(`post:${id ?? "new"}`, EMPTY);
  const [step, setStep] = useState<Step>("what");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [done, setDone] = useState<{ unsafe: boolean; photoError: string } | null>(null);
  const loaded = useRef(false);
  const maxDays = home.data?.adDays ?? 30;

  useEffect(() => { if (!f.key) setF((p) => ({ ...p, key: newKey() })); }, [f.key, setF]);
  useEffect(() => {
    const a = existing.data;
    if (!a || loaded.current) return;
    loaded.current = true;
    if (f.title) return; // the student's unsent changes win
    setF({ kind: a.kind === "need" ? "need" : "offer", category: a.category, title: a.title, details: a.details, priceKind: a.priceKind,
      price: a.price != null ? String(a.price / 100) : "", suburb: a.suburb, days: a.showDays ?? 0, truth: false, ownWorkplace: Boolean(a.extra?.ownWorkplace), key: newKey() });
    const first = a.sendBackFields?.map((x) => STEP_FIELD[x]).find(Boolean);
    if (first) setStep(first);
  }, [existing.data, f.title, setF]);

  const days = f.days || maxDays;
  const at = STEPS.indexOf(step);
  const fixThis = (s: Step) => existing.data?.sendBackFields?.some((x) => STEP_FIELD[x] === s);
  const canNext: Record<Step, boolean> = {
    what: Boolean(f.kind && f.category && (f.category !== "jobs" || f.kind !== "offer" || f.ownWorkplace)),
    title: f.title.trim().length >= 3,
    details: true,
    price: f.priceKind !== "amount" || (f.price !== "" && Number(f.price) >= 0 && Number(f.price) <= 100000),
    suburb: !/\d/.test(f.suburb),
    check: true, photo: true, days: days >= 1 && days <= maxDays, send: f.truth,
  };
  const send = async () => {
    setBusy(true); setError("");
    try {
      const r = await board<{ id: string; unsafe?: boolean }>("board_ad_save", { p: { id: id ?? undefined, clientKey: f.key, kind: f.kind, category: f.category, title: f.title, details: f.details,
        priceKind: f.priceKind, price: f.priceKind === "amount" ? Number(f.price) : null, suburb: f.suburb, days, truth: f.truth, extra: { ownWorkplace: f.ownWorkplace } } }, true);
      let photoError = "";
      if (photo) { try { await uploadPhoto(r.id, photo); } catch (e) { photoError = messageOf(e); } }
      clear(); setDone({ unsafe: Boolean(r.unsafe), photoError });
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };

  const field = "mt-2 w-full rounded-xl border border-background-300 bg-white px-3 text-[16px]";
  const c = f.category ? categoryOf(f.category) : null;
  const body = (() => {
    switch (step) {
      case "what": return <div className="space-y-4">
        <p className="font-heading text-xl font-bold">Do you have it, or need it?</p>
        <div className="grid grid-cols-2 gap-2">{([["offer", "I have it", "ri-hand-heart-line"], ["need", "I need it", "ri-search-line"]] as const).map(([v, l, icon]) =>
          <button key={v} type="button" onClick={() => setF((p) => ({ ...p, kind: v }))} aria-pressed={f.kind === v} data-testid={`board-post-${v}`}
            className={`flex min-h-[64px] items-center justify-center gap-2 rounded-2xl border-2 text-[16px] font-semibold ${f.kind === v ? "border-[#F58220] bg-[#FDECDC]" : "border-background-200 bg-white"}`}><i className={icon} aria-hidden />{l}</button>)}</div>
        <p className="font-heading text-lg font-bold">Which category?</p>
        <div className="grid grid-cols-2 gap-2">{CATEGORIES.filter((x) => !home.data?.categoriesOff.includes(x.id)).map((x) =>
          <button key={x.id} type="button" onClick={() => setF((p) => ({ ...p, category: x.id }))} aria-pressed={f.category === x.id} data-testid={`board-post-cat-${x.id}`}
            className={`flex min-h-[56px] items-center gap-2 rounded-2xl border-2 px-3 text-left text-[15px] font-semibold ${f.category === x.id ? "border-[#F58220]" : "border-transparent"}`} style={{ backgroundColor: x.soft, color: x.ink }}>
            <i className={`${x.icon} text-xl`} aria-hidden />{x.label}</button>)}</div>
        {f.category === "jobs" && f.kind === "offer" ? <label className="flex min-h-[48px] items-start gap-3 rounded-2xl bg-[#FFF5D6] p-3 text-[15px] text-[#5A4300]">
          <input type="checkbox" checked={f.ownWorkplace} onChange={(e) => setF((p) => ({ ...p, ownWorkplace: e.target.checked }))} className="mt-0.5 h-5 w-5 accent-[#F58220]" data-testid="board-post-own-workplace" />
          <span>This job is at my own workplace. (Outside employers cannot post.)<span className="mt-1 block text-sm">{JOB_NOTICE}</span></span></label> : null}
      </div>;
      case "title": return <label className="block"><span className="font-heading text-xl font-bold">Give it a short title</span>
        <input autoFocus value={f.title} maxLength={80} onChange={(e) => setF((p) => ({ ...p, title: e.target.value }))} className={`${field} h-12`} data-testid="board-post-title" placeholder={c?.id === "rooms" ? "e.g. Room near the station" : "e.g. Study desk"} />
        <span className="mt-1 block text-right text-xs text-foreground-500">{f.title.length}/80</span></label>;
      case "details": return <label className="block"><span className="font-heading text-xl font-bold">{f.category ? DETAIL_QUESTION[f.category] : "Tell us more"}</span>
        <textarea autoFocus value={f.details} maxLength={2000} rows={7} onChange={(e) => setF((p) => ({ ...p, details: e.target.value }))} className={`${field} py-3`} data-testid="board-post-details" />
        <span className="mt-1 block text-sm text-foreground-600">Do not write your phone, email or address. People message you here.</span></label>;
      case "price": return <div className="space-y-3"><p className="font-heading text-xl font-bold">Price</p>
        <div className="grid grid-cols-2 gap-2">{([["amount", "A price"], ["free", "Free"], ["ask", "Ask me"], ["none", "No price"]] as const).map(([v, l]) =>
          <button key={v} type="button" onClick={() => setF((p) => ({ ...p, priceKind: v }))} aria-pressed={f.priceKind === v}
            className={`min-h-[52px] rounded-2xl border-2 text-[15px] font-semibold ${f.priceKind === v ? "border-[#F58220] bg-[#FDECDC]" : "border-background-200 bg-white"}`}>{l}</button>)}</div>
        {f.priceKind === "amount" ? <label className="block text-sm font-semibold">Price in dollars
          <span className="relative block"><span className="absolute left-3 top-1/2 mt-1 -translate-y-1/2 text-lg">$</span>
            <input inputMode="decimal" value={f.price} onChange={(e) => setF((p) => ({ ...p, price: e.target.value.replace(/[^0-9.]/g, "") }))} className={`${field} h-12 pl-7`} data-testid="board-post-price" /></span></label> : null}
      </div>;
      case "suburb": return <label className="block"><span className="font-heading text-xl font-bold">Which suburb?</span>
        <input value={f.suburb} maxLength={60} onChange={(e) => setF((p) => ({ ...p, suburb: e.target.value }))} className={`${field} h-12`} placeholder="e.g. Footscray" data-testid="board-post-suburb" />
        <span className={`mt-1 block text-sm ${/\d/.test(f.suburb) ? "font-semibold text-red-700" : "text-foreground-600"}`}>Suburb only. Never your street or house number.</span></label>;
      case "check": return <div className="space-y-3"><p className="font-heading text-xl font-bold">Check your ad</p>
        <div className="rounded-2xl border border-background-200 p-3"><div className="flex gap-3">{f.category ? <CategoryIcon id={f.category} /> : null}
          <div className="min-w-0"><p className="font-semibold">{f.title}</p><p className="text-sm text-foreground-600">{f.kind === "need" ? "Looking for" : "Offering"} · {c?.label}{f.suburb ? ` · ${f.suburb}` : ""}</p>
            <p className="font-heading font-bold">{f.priceKind === "amount" ? `$${f.price || 0}` : f.priceKind === "free" ? "Free" : f.priceKind === "ask" ? "Ask" : ""}</p></div></div>
          {f.details ? <p className="mt-2 whitespace-pre-wrap break-words text-sm">{f.details}</p> : null}</div>
        {f.category ? <p className="rounded-2xl bg-[#FFF4EA] p-3 text-sm text-[#7A3D05]"><i className="ri-shield-check-line" aria-hidden /> {SAFETY_TIPS[f.category]}</p> : null}
        <p className="text-sm text-foreground-600">Tap Back to change anything.</p></div>;
      case "photo": return <div className="space-y-3"><p className="font-heading text-xl font-bold">Add a photo (optional)</p>
        <label className="flex min-h-[120px] cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-background-300 bg-white text-[15px]">
          <i className="ri-camera-line text-3xl text-[#F58220]" aria-hidden />{photo ? photo.name : existing.data?.photo ? "Change the photo" : "Choose a photo"}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} data-testid="board-post-photo" /></label>
        {photo ? <button type="button" className="min-h-[44px] text-sm font-semibold text-red-700" onClick={() => setPhoto(null)}>Remove this photo</button> : null}
        <p className="text-sm text-foreground-600">JPEG, PNG or WebP, under 5 MB. We take out the photo's location before it is kept. No faces of other people, no documents.</p></div>;
      case "days": return <div className="space-y-3"><p className="font-heading text-xl font-bold">How long should it stay?</p>
        <div className="grid grid-cols-3 gap-2">{[7, 14, maxDays].filter((d, i, all) => d <= maxDays && all.indexOf(d) === i).map((d) =>
          <button key={d} type="button" onClick={() => setF((p) => ({ ...p, days: d }))} aria-pressed={days === d} data-testid={`board-post-days-${d}`}
            className={`min-h-[56px] rounded-2xl border-2 text-[15px] font-semibold ${days === d ? "border-[#F58220] bg-[#FDECDC]" : "border-background-200 bg-white"}`}>{d} days</button>)}</div>
        <p className="text-sm text-foreground-600">We tell you 3 days before it ends. You can keep it longer then.</p></div>;
      case "send": return <div className="space-y-4"><p className="font-heading text-xl font-bold">Ready to send?</p>
        <label className="flex min-h-[56px] items-start gap-3 rounded-2xl border-2 border-background-200 bg-white p-3 text-[16px]">
          <input type="checkbox" checked={f.truth} onChange={(e) => setF((p) => ({ ...p, truth: e.target.checked }))} className="mt-0.5 h-6 w-6 accent-[#F58220]" data-testid="board-post-truth" />
          <span>{brandText("This is true, and it follows SLIT rules.")}</span></label>
        <p className="text-sm text-foreground-600">{brandText("A SLIT Admin checks every ad before it goes on the board.")}</p></div>;
    }
  })();

  return <Drawer title={editing ? "Change your ad" : "Post an ad"} width="narrow" testId="board-post" onClose={onClose}>
    <div className="py-3">
      {done ? <div className="space-y-4 py-4 text-center" data-testid="board-post-done">
        {done.unsafe ? <SafetyBox /> : null}
        <i className="ri-time-line text-5xl text-[#F58220]" aria-hidden />
        <p className="font-heading text-xl font-bold">Sent</p>
        <p className="text-[16px]">{brandText("A SLIT Admin must approve it first.")}</p>
        {done.photoError ? <p role="alert" className="text-sm text-red-700">The ad was sent, but the photo was not added: {done.photoError} Add it again from My ads.</p> : null}
        <Big onClick={onDone} testId="board-post-to-mine">See My ads</Big></div>
      : <States loading={existing.loading && editing} error={editing ? existing.error : null} empty={editing && !existing.data} emptyText="This ad cannot be changed." onAgain={existing.again}>
        {existing.data?.sendBackNote ? <div className="mb-3 rounded-2xl bg-orange-50 p-3 text-sm text-orange-900" data-testid="board-post-sendback"><b>{brandText("SLIT asked you to fix it:")}</b> {existing.data.sendBackNote}</div> : null}
        {editing && existing.data?.status === "live" ? <p className="mb-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">{brandText("Your ad leaves the board while a SLIT Admin checks the change.")}</p> : null}
        <div className="mb-4 flex gap-1" aria-hidden>{STEPS.map((s, i) => <span key={s} className={`h-1.5 flex-1 rounded-full ${i <= at ? "bg-[#F58220]" : "bg-background-200"} ${fixThis(s) ? "ring-2 ring-orange-400" : ""}`} />)}</div>
        <p className="mb-1 text-xs font-semibold text-foreground-500">Step {at + 1} of {STEPS.length}</p>
        {body}
        {error ? <p role="alert" className="mt-3 text-sm text-red-700" data-testid="board-post-error">{error}</p> : null}
        <div className="mt-6 grid grid-cols-2 gap-2">
          <Big kind="line" disabled={at === 0 || busy} onClick={() => setStep(STEPS[at - 1])}>Back</Big>
          {step === "send" ? <Big disabled={!f.truth || busy} onClick={() => void send()} testId="board-post-send">{busy ? "Sending…" : "Send"}</Big>
            : <Big disabled={!canNext[step]} onClick={() => setStep(STEPS[at + 1])} testId="board-post-next">Next</Big>}
        </div>
      </States>}
    </div>
  </Drawer>;
}
