// BRING-A-FRIEND (owner 2026-12-24): the student's screen, made for the phone: Invite, My friends, My savings.
import { useMemo, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useBoardState } from "@/lib/board";
import qrcode from "qrcode-generator";
import { STAGES, creditWords, dollars, friendLink, inviteWords, useFriendState, useFriends, whatsAppLink, wordsOf, type MyFriend, type MyFriends } from "@/lib/friends";

const box = "rounded-2xl border border-background-200 bg-white p-5";
const day = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");

function Problem({ error, again }: { error: unknown; again: () => void }) {
  const e = error as { code?: string; offline?: boolean };
  if (e.code === "42501") return <div role="alert" className={`${box} text-center`} data-testid="friends-no-access"><i className="ri-lock-line text-3xl" aria-hidden="true" /><p className="mt-2 font-semibold">You cannot open this</p><p className="mt-1">{wordsOf(error)}</p></div>;
  return <div role="alert" className={`${box} text-center`} data-testid={e.offline ? "friends-offline" : "friends-error"}><i className={`${e.offline ? "ri-wifi-off-line" : "ri-error-warning-line"} text-3xl text-red-700`} aria-hidden="true" /><p className="mt-2 font-semibold">{wordsOf(error)}</p>
    <button type="button" onClick={again} className="mt-3 min-h-[48px] rounded-xl border border-[#8A9097] px-5 font-semibold">Try again</button></div>;
}

function Invite({ d }: { d: MyFriends }) {
  const link = friendLink(d.code), [copied, setCopied] = useState("");
  const svg = useMemo(() => { const qr = qrcode(0, "M"); qr.addData(link); qr.make(); return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true }); }, [link]);
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied("Copied. Send it to your friend."); } catch { setCopied(`Copy this link: ${link}`); } };
  return <section className="overflow-hidden rounded-2xl bg-[#23282D] p-5 text-white sm:p-7" data-testid="friends-invite">
    <h1 className="m-0 font-heading text-2xl font-bold sm:text-3xl">Bring a friend. <span className="text-[#F58220]">Save {dollars(d.amountCents)}.</span></h1>
    <p className="mt-2">Your friend starts class and pays the first fee. You pay less on your next invoice.</p>
    <div className="mt-5 grid items-center gap-5 sm:grid-cols-[200px_1fr]">
      <div className="mx-auto text-center"><div className="aspect-square w-[180px] rounded-xl bg-white p-2 [&>svg]:h-full [&>svg]:w-full" role="img" aria-label="QR code of your link" data-testid="friends-qr" dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="mt-2 text-sm">Your code</p><p className="font-mono text-lg font-bold tracking-wide" data-testid="friends-code">{d.code}</p></div>
      <div className="space-y-3">
        <a href={whatsAppLink(inviteWords(d.code))} target="_blank" rel="noopener noreferrer" className="flex min-h-[56px] items-center justify-center gap-2 rounded-xl bg-[#F58220] px-4 text-lg font-bold text-[#23282D]" data-testid="friends-whatsapp"><i className="ri-whatsapp-line text-2xl" aria-hidden="true" />Send on WhatsApp</a>
        <button type="button" onClick={() => void copy()} className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl border-2 border-white px-4 text-lg font-bold" data-testid="friends-copy"><i className="ri-link text-2xl" aria-hidden="true" />Copy my link</button>
        {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
        <p role="status" className="m-0 min-h-[24px] break-all text-sm">{copied}</p>
      </div>
    </div>
    <p className="mt-3 text-sm">No credit if your friend uses an agent or already applied.</p>
  </section>;
}

function Friend({ f }: { f: MyFriend }) {
  const at = STAGES.findIndex((s) => s.id === f.stage);
  return <li className="border-t border-background-200 py-4 first:border-t-0 first:pt-0" data-testid="friends-row">
    <p className="m-0 text-lg font-semibold">{f.firstName}</p>
    {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
    <ol className="mt-2 grid grid-cols-4 gap-1" aria-label={`Step ${at + 1} of 4: ${STAGES[at]?.label}`}>{STAGES.map((s, i) => <li key={s.id} className="text-center"><span className={`block h-2 rounded-full ${i <= at ? "bg-[#F58220]" : "bg-background-200"}`} /><span className={`mt-1 block text-sm ${i === at ? "font-bold" : ""}`}>{s.label}</span></li>)}</ol>
    <p className="mt-2">{creditWords(f)}.</p></li>;
}

const Line = ({ name, value, strong }: { name: ReactNode; value: string; strong?: boolean }) => <div className={`flex justify-between gap-3 py-1.5 ${strong ? "border-t border-background-200 text-lg font-bold" : ""}`}><dt>{name}</dt><dd className="m-0 whitespace-nowrap">{value}</dd></div>;
function Savings({ s }: { s: MyFriends["savings"] }) {
  return <section className={box} data-testid="friends-savings"><h2 className="m-0 font-heading text-xl font-bold">My savings</h2>
    <div className="mt-3 grid grid-cols-2 gap-3"><div className="rounded-xl bg-[#FDECDC] p-3"><p className="m-0 text-sm">Total saved</p><p className="m-0 font-heading text-2xl font-bold" data-testid="friends-saved">{dollars(s.savedCents)}</p></div>
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      <div className="rounded-xl bg-background-100 p-3"><p className="m-0 text-sm">Waiting for approval</p><p className="m-0 font-heading text-2xl font-bold">{dollars(s.waitingCents)}</p></div></div>
    {s.next ? <><h3 className="mb-0 mt-4 font-heading text-base font-bold">Next invoice{s.next.number ? ` ${s.next.number}` : ""}</h3><dl className="m-0 mt-1" data-testid="friends-next">
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      <Line name={`Due ${day(s.next.dueDate)}`} value={dollars(s.next.totalCents)} />{s.next.creditCents > 0 ? <Line name="Bring a friend credit" value={`-${dollars(s.next.creditCents)}`} /> : null}<Line name="To pay" value={dollars(s.next.toPayCents)} strong /></dl></> : <p className="mt-4">You have no invoice to pay now.</p>}
    {s.restCents > 0 ? <p className="mt-2 font-semibold">{dollars(s.restCents)} more comes off your next invoice.</p> : null}
    <p className="mt-3 text-sm">Credits come off your fees. They are not paid in cash.</p></section>;
}

export default function BringAFriendPage() {
  const state = useFriendState(), open = Boolean(state?.on && state.role === "student");
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  const q = useFriends<MyFriends>("friend_mine", {}, open), d = q.data;
  if (state && !open) return <div className={`${box} text-center`} data-testid="friends-closed"><p className="m-0 font-semibold">Bring a friend is not open.</p></div>;
  if (q.error && !d) return <Problem error={q.error} again={q.again} />;
  if (!d) return <div className="space-y-4" aria-busy="true" data-testid="friends-loading"><div className="h-80 animate-pulse rounded-2xl bg-background-200" /><div className="h-40 animate-pulse rounded-2xl bg-background-100" /></div>;
  return <div className="mx-auto max-w-3xl space-y-4 text-base text-[#23282D]" data-testid="friends-page">
    <Invite d={d} />
    {q.error ? <Problem error={q.error} again={q.again} /> : null}
    <section className={box} data-testid="friends-list"><h2 className="m-0 font-heading text-xl font-bold">My friends</h2>
      {d.friends.length ? <ul className="m-0 mt-4 list-none p-0">{d.friends.map((f) => <Friend key={f.id} f={f} />)}</ul> : <p className="mt-2" data-testid="friends-empty">No friends yet. Send your link to a friend who wants to study.</p>}</section>
    <Savings s={d.savings} /></div>;
}

/** /agency/friends: Bring a friend is a tab of the Student board. A student who cannot use the board (it is off, or they are under 18) sees it here. */
export function FriendsAddress() {
  const board = useBoardState();
  if (!board) return <div className="h-80 animate-pulse rounded-2xl bg-background-200" aria-busy="true" />;
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): where the page opens; no configurable value.
  return board.on && board.role === "student" ? <Navigate to="/agency/board?tab=friends" replace /> : <BringAFriendPage />;
}
