// BOARD-STAFF-POSTS (owner 2026-12-24: "allow admin to post the things also"): SLIT writes an ordinary ad, on one screen with a live preview.
// An Admin's goes live when posted; other staff's waits. Students see it as "SLIT" and tap "I am interested".
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): the form of a SLIT ad; no configurable value.
import { brandText } from "@/lib/brandText";
import { useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, TextArea, TextInput } from "@/pages/admin/components/ui";
import { board, CATEGORIES, DETAIL_QUESTION, interestWords, messageOf, priceWords, SAFETY_TIPS, uploadPhoto, useBoardData } from "@/lib/board";
import { CategoryIcon, Photo } from "@/pages/agency/board/parts";
import type { AdForm } from "./forms";


const pill = (on: boolean) => `rounded-full border px-3 py-1.5 text-sm ${on ? "border-primary-500 bg-primary-50 font-semibold" : "border-background-300"}`;

export default function StaffAdDrawer({ value, admin, onClose, onSaved }: { value: AdForm; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(value);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  const limits = useBoardData<{ adDays: number; categoriesOff: string[] }>("board_ad_limits", {});
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  const max = limits.data?.adDays ?? 30;
  const days = f.days || max;
  const picture = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);
  const save = async () => {
    setBusy(true); setErr("");
    let id = f.id;
    try {
      // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
      const r = await board<{ id: string }>("board_staff_ad_save", { p: { id, clientKey: f.key, kind: f.kind, category: f.category, title: f.title, details: f.details, priceKind: f.priceKind,
        // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
        price: f.priceKind === "amount" ? Number(f.price || -1) : null, suburb: f.suburb, days } }, true);
      id = r.id;
      if (file) await uploadPhoto(id, file);
      onSaved();
    } catch (e) {
      // saved, but the photo was not: the form stays open on the saved ad, so only the photo is tried again
      if (id && !f.id) setF((p) => ({ ...p, id }));
      setErr(id && file ? `The ad is saved, but not its photo. ${messageOf(e)}` : messageOf(e));
    } finally { setBusy(false); }
  };
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  const price = priceWords({ kind: f.kind, priceKind: f.priceKind, price: f.price ? Math.round(Number(f.price) * 100) : null });
  return <Drawer title={value.id ? "Edit ad" : brandText("New ad from SLIT")} onClose={onClose} testId="board-staff-ad"
    // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    actions={<Button disabled={busy || !f.category || f.title.trim().length < 3} onClick={() => void save()} data-testid="board-staff-ad-save">{busy ? "Saving…" : !admin ? "Send for approval" : value.id ? "Save" : "Post"}</Button>}>
    <div className="grid gap-6 py-4 lg:grid-cols-2">
      <div className="space-y-4">
        <div className="flex gap-2">{([["offer", "We have it"], ["need", "We need it"]] as const).map(([v, l]) => <button key={v} type="button" aria-pressed={f.kind === v} onClick={() => setF({ ...f, kind: v })} className={pill(f.kind === v)}>{l}</button>)}</div>
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <Field label="Category" required><div className="flex flex-wrap gap-2">{CATEGORIES.filter((c) => c.id !== "jobs" && !limits.data?.categoriesOff.includes(c.id)).map((c) => <button key={c.id} type="button" aria-pressed={f.category === c.id}
          onClick={() => setF({ ...f, category: c.id })} className={pill(f.category === c.id)} data-testid={`board-staff-cat-${c.id}`}><i className={`${c.icon} mr-1`} aria-hidden />{c.label}</button>)}</div></Field>
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <Field label="Title" required><TextInput value={f.title} maxLength={80} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="board-staff-title" /></Field>
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <Field label="Details" hint={f.category ? DETAIL_QUESTION[f.category] : undefined}><TextArea rows={5} value={f.details} maxLength={2000} onChange={(e) => setF({ ...f, details: e.target.value })} data-testid="board-staff-details" /></Field>
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <Field label="Price"><div className="flex flex-wrap items-center gap-2">{([["none", "No price"], ["free", "Free"], ["amount", "A price"]] as const).map(([v, l]) => <button key={v} type="button" aria-pressed={f.priceKind === v} onClick={() => setF({ ...f, priceKind: v })} className={pill(f.priceKind === v)}>{l}</button>)}
          {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
          {f.priceKind === "amount" ? <TextInput inputMode="decimal" aria-label="Price in dollars" placeholder="$" className="!w-28" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^0-9.]/g, "") })} data-testid="board-staff-price" /> : null}</div></Field>
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <Field label="Place" hint="For example: Level 3 reception."><TextInput value={f.suburb} maxLength={60} onChange={(e) => setF({ ...f, suburb: e.target.value })} data-testid="board-staff-place" /></Field>
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <Field label={`Show it for (days, 1 to ${max})`}><TextInput type="number" min={1} max={max} value={days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })} /></Field>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-background-300 px-4 py-2 text-sm font-medium hover:bg-background-100"><i className="ri-camera-line" aria-hidden />{file || f.photo ? "Change the photo" : "Add a photo"}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="board-staff-photo" /></label>
        {err ? <p role="alert" className="text-sm text-red-700" data-testid="board-staff-error">{err}</p> : null}
      </div>
      <div><p className="mb-2 text-sm font-medium">What students see</p>
        <div className="mx-auto max-w-[360px] space-y-3 rounded-[28px] border-8 border-[#23282D] bg-white p-4" data-testid="board-staff-preview">
          {picture ? <img src={picture} alt="" className="aspect-[4/3] w-full rounded-2xl object-cover" /> : f.photo ? <Photo path={f.photo} alt="" className="aspect-[4/3] w-full rounded-2xl" />
            : <div className="flex aspect-[5/2] items-center justify-center rounded-2xl bg-background-100">{f.category ? <CategoryIcon id={f.category} size="h-16 w-16" /> : <i className="ri-image-line text-3xl text-foreground-400" aria-hidden />}</div>}
          <div><p className="font-heading text-lg font-bold text-[#23282D]">{f.title || "Title"}</p>
            {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
            <p className="text-sm text-foreground-600">{[brandText("SLIT"), f.kind === "need" ? "Looking for" : "Offering", price, f.suburb].filter(Boolean).join(" · ")}</p></div>
          {f.details ? <p className="whitespace-pre-wrap break-words text-[15px]">{f.details}</p> : null}
          {f.category ? <p className="rounded-2xl bg-[#FFF4EA] p-3 text-xs text-[#7A3D05]">{SAFETY_TIPS[f.category]}</p> : null}
          <span className="flex min-h-[44px] items-center justify-center rounded-xl bg-[#FDECDC] px-4 font-semibold text-[#9A4A06]">{interestWords({ kind: f.kind, category: f.category || "books" })}</span>
        </div></div>
    </div></Drawer>;
}
