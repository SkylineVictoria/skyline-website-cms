// CLASS-RESCHEDULE-FROM-HERE (owner, 2026-12-03: "Mark delivered needs to change to Reschedule, same hours, only one time or permanent";
// chose "One time / from here on"; Regular batches too). One time: this class moves to another date and start time (same length, so the
// same hours), room and trainer (class_reschedule apply, the rules' reasons, the students told as the rules say). From here on: this class
// and every later one of the batch on the same weekday and times move to the chosen weekday, start, room and trainer
// (class_reschedule_from_here). The database checks rooms, trainers, students, holidays and unit dates before anything moves.
import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { toMin, useWeekAvailability, WEEK_DAYS } from "@/pages/admin/lib/weekClasses";
import { addTrainerToCourse, courseTrainerCandidates, resolveCourse, splitTrainers, useCourseTrainers, useTrainerHours } from "@/pages/admin/lib/courseTrainers";
import { courseRoomCandidates } from "@/pages/admin/lib/courseLocations";

interface Slot { date: string; start: string; end: string; rooms: string[]; trainers: string[] }
interface Session { id: string; date: string; start: string; end: string; roomId: string | null; trainerId: string | null; unitCode: string | null; unitEnds?: string | null }
const hhmm = (t: string) => t.slice(0, 5);
const plus = (t: string, min: number) => { const m = toMin(t) + min; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const isoDow = (d: string) => { const x = new Date(`${d}T00:00:00`).getDay(); return x === 0 ? 7 : x; };
const clock = (t: string) => { if (!t) return "—"; const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
// rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): start times offered every 30 minutes; the database checks the room's hours. No configurable value.
const CLASS_TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
const field = "mt-1 block w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";

export default function RescheduleClassDialog({ sessionId, onClose, onDone, startMode = "once" }: { sessionId: string; onClose: () => void; onDone: (msg: string) => void;
  // rule-policy: technical weekly-time 2026-12-10 owner (WEEKLY-TIME): which mode the dialog opens on; no configurable value.
  startMode?: "once" | "from_here" }) {
  const [s, setS] = useState<Session | null>(null);
  const [reasons, setReasons] = useState<{ key: string; label: string }[]>([]);
  const [mode, setMode] = useState<"once" | "from_here">(startMode);
  const [date, setDate] = useState("");
  const [weekday, setWeekday] = useState(1);
  const [start, setStart] = useState("");
  const [roomId, setRoomId] = useState("");
  const [trainerId, setTrainerId] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
    void supabase.rpc("class_reschedule", { p_action: "history", p_data: { sessionId } }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      const d = data as { session: Session; reasons: { key: string; label: string }[] | null };
      setS(d.session); setReasons(d.reasons ?? []); setReason(d.reasons?.[0]?.key ?? "");
      // RESCHEDULE-AUTO-PICK (owner, 2026-12-03: "when the admin picks a new date, the start is picked from availability, the room and
      // trainer too; no error shown"): a one-time move is from tomorrow on, inside the unit's dates.
      setDate(d.session.date > tomorrow ? d.session.date : tomorrow); setWeekday(isoDow(d.session.date)); setStart(hhmm(d.session.start));
      setRoomId(d.session.roomId ?? ""); setTrainerId(d.session.trainerId ?? "");
    });
    return () => { live = false; };
  }, [sessionId]);
  // COURSE-TRAINERS (owner, 2026-12-08): the class's course trainers listed first; every other trainer can still be picked.
  const [classBatch, setClassBatch] = useState<string | null>(null);
  const [classType, setClassType] = useState<string | null>(null);
  // BATCH-DRAWER (owner 2026-12-09): the class row through class_sessions_read (the browser has no SELECT on class_sessions).
  useEffect(() => { void supabase.rpc("class_sessions_read", { p_session: sessionId }).then(({ data: b }) => {
    const x = ((b ?? []) as { batch_id: string | null; session_type: string | null }[])[0] ?? null; setClassBatch(x?.batch_id ?? null); setClassType(x?.session_type ?? null); }); }, [sessionId]);
  const courseTrainers = useCourseTrainers(classBatch ? { batchId: classBatch } : undefined);
  // COURSE-LOCATIONS / AUTO-TRAINER (owner, 2026-12-08): rooms ordered by course_room_candidates and trainers split by
  // course_trainer_candidates for the picked date and time ("Free – this course" with hours, "Busy or over hours", "Other trainers").
  // rule-policy: technical auto-trainer 2026-12-08 owner (AUTO-TRAINER): picker order and warnings only; the database checks the move.
  const [courseId, setCourseId] = useState<string | null>(null);
  useEffect(() => { if (classBatch) void resolveCourse({ batchId: classBatch }).then(setCourseId); }, [classBatch]);

  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the same length, so the same hours; no configurable value.
  const minutes = s ? toMin(hhmm(s.end)) - toMin(hhmm(s.start)) : 0;
  const end = start ? plus(start, minutes) : "";
  const [cands, setCands] = useState<{ key: string; rooms: string[]; trainers: Set<string> } | null>(null);
  const candKey = mode === "once" && courseId && date && start ? `${courseId}|${date}|${start}|${end}|${classType ?? ""}` : "";
  useEffect(() => {
    if (!candKey || !courseId) return;
    let live = true;
    void Promise.all([courseRoomCandidates(courseId, classType ?? "theory", date, start, end).catch(() => null), courseTrainerCandidates(courseId, date, start, end).catch(() => null)])
      .then(([rc, tc]) => { if (live) setCands({ key: candKey, rooms: (rc ?? []).map((x) => x.roomId), trainers: new Set((tc ?? []).map((x) => x.staffId)) }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key holds the course, date, times and kind
  }, [candKey]);
  const cand = cands && cands.key === candKey ? cands : null;
  const trainerHours = useTrainerHours(courseTrainers.filter((t) => t.status !== "removed").map((t) => t.staffId), mode === "once" && date ? date : null);
  const wd = mode === "once" ? (date ? isoDow(date) : 1) : weekday;
  const day = mode === "once" ? date : s?.date ?? "";
  // the class's own place is not busy while it is moved
  const own = useMemo(() => (s ? [{ weekday: isoDow(s.date), start: hhmm(s.start), end: hhmm(s.end), roomId: s.roomId ?? "", trainerId: s.trainerId ?? "" }] : []), [s]);
  const av = useWeekAvailability([], day, day, [], own);
  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
  const allStarts = useMemo(() => CLASS_TIMES.filter((t) => toMin(t) + minutes <= 24 * 60), [minutes]);
  // rule-policy: technical reschedule-auto-pick 2026-12-03 owner (RESCHEDULE-AUTO-PICK): only free start times, rooms and trainers are offered and picked; the database checks again. No configurable value.
  const freeRooms = (st: string) => av.rooms.filter((r) => av.roomOpen(r.id, wd, toMin(st), toMin(st) + minutes));
  const freeTrainers = (st: string) => av.staff.filter((x) => av.trainerOpen(x.id, wd, toMin(st), toMin(st) + minutes));
  // FREE-ONLY-EVERYWHERE: a start is offered only when a room and a trainer are both free for the whole class (read fresh every render,
  // so a new date never shows the last date's free times); nothing is offered until Bookings are read.
  // FREE-DAYS-ONLY (owner, 2026-12-03: "the calendar only allows a slot to be seen when rooms and trainers are available, fix everywhere"):
  // no free calendar: only the days (one time) or weekdays (from here on) with a start where a room and a trainer are both free for the
  // whole class are offered, read over every date up to the unit's end (a weekday busy on any of those dates counts as busy: no guesses).
  // CLASS-RESCHEDULE-SLOTS (owner, 2026-12-03: "again it allowed me to click a date which doesn't have a slot"): the days, starts, rooms
  // and trainers come from the database (class_reschedule_slots), which runs the save's own checks (holidays, time off, seats, the
  // intake's other classes, rooms and trainers already booked that date), so a day is offered only when the save would accept it.
  // rule-policy: technical class-reschedule-slots 2026-12-03 owner (CLASS-RESCHEDULE-SLOTS): only the slots the save accepts are offered; no configurable value.
  const [slots, setSlots] = useState<Slot[] | null>(null);
  useEffect(() => {
    if (!s) return;
    let live = true;
    void supabase.rpc("class_reschedule_slots", { p_session: sessionId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setSlots([]); return; }
      setSlots(((data as { slots?: Slot[] } | null)?.slots ?? []));
    });
    return () => { live = false; };
  }, [s, sessionId]);
  const slotsLoaded = slots !== null;
  const freeDates = useMemo(() => [...new Set((slots ?? []).map((x) => x.date))].sort(), [slots]);
  const freeWd = WEEK_DAYS.map((_, i) => (slots ?? []).some((x) => isoDow(x.date) === i + 1));
  const [moreDates, setMoreDates] = useState(false);
  const freeKey = `${freeDates.join(",")}|${freeWd.join(",")}`;
  useEffect(() => {
    if (!slotsLoaded) return;
    if (date && !freeDates.includes(date)) { setDate(""); setStart(""); setRoomId(""); setTrainerId(""); }
    if (!freeWd[weekday - 1]) { const first = freeWd.findIndex(Boolean); if (first >= 0) { setWeekday(first + 1); setStart(""); setRoomId(""); setTrainerId(""); } }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the free slots are read
  }, [slotsLoaded, freeKey]);
  const slotAt = (st: string) => (slots ?? []).find((x) => x.date === date && x.start === st);
  // from here on: a start the database accepts on that weekday, still free from Bookings for every later week
  const wdStarts = new Set((slots ?? []).filter((x) => isoDow(x.date) === weekday).map((x) => x.start));
  const onceKey = slotsLoaded && mode === "once" && date && start && !slotAt(start) ? `${date}|${start}` : "";
  useEffect(() => { if (onceKey) { setStart(""); setRoomId(""); setTrainerId(""); } }, [onceKey]);
  const starts = mode === "once" ? (slots ?? []).filter((x) => x.date === date).map((x) => x.start)
    : av.loaded ? allStarts.filter((st) => wdStarts.has(st) && freeRooms(st).length > 0 && freeTrainers(st).length > 0) : [];
  // RESCHEDULE-CASCADE (owner, 2026-12-03: "change one drop-down at a time: the rest hide and come back with only what is available for
  // that combination"): the class opens as it is now; changing the day clears the start, room and trainer; the start clears the room and
  // trainer; the room clears the trainer. Each list holds only what is free for the choices before it.
  // rule-policy: technical reschedule-cascade 2026-12-03 owner (RESCHEDULE-CASCADE): one field at a time; the later fields hide and come back with only what is free; no configurable value.
  const pickDay = (fn: () => void) => { fn(); setStart(""); setRoomId(""); setTrainerId(""); setError(""); };
  const pickStart = (v: string) => { setStart(v); setRoomId(""); setTrainerId(""); setError(""); };
  // the batch's sessions in that week (the week view), the moved class shown at its new place
  const [weekRows, setWeekRows] = useState<{ id: string; date: string; start: string; end: string; roomId: string | null; trainerId: string | null }[]>([]);
  useEffect(() => {
    if (!s || !day) return;
    let live = true;
    const d = new Date(`${day}T00:00:00`); const dow = d.getDay() === 0 ? 7 : d.getDay();
    const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
    const mon = new Date(d); mon.setDate(d.getDate() - dow + 1); const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    void supabase.rpc("class_sessions_read", { p_session: sessionId }).then(async ({ data: b }) => {
      const batch = ((b ?? []) as { batch_id: string | null }[])[0]?.batch_id;
      if (!batch) return;
      // rule-policy: technical reschedule-cascade 2026-12-03 owner (RESCHEDULE-CASCADE): the batch's week shown with the moved class; no configurable value.
      const { data } = await supabase.rpc("class_sessions_read", { p_batch: batch, p_from: iso(mon), p_to: iso(sun) });
      if (live) setWeekRows(((data ?? []) as { id: string; session_date: string; start_time: string; end_time: string; room_id: string | null; trainer_id: string | null; status: string }[])
        .filter((x) => x.status !== "cancelled")
        .map((x) => ({ id: x.id, date: x.session_date, start: hhmm(x.start_time), end: hhmm(x.end_time), roomId: x.room_id, trainerId: x.trainer_id })));
    });
    return () => { live = false; };
  }, [s, day, sessionId]);
  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): rooms and trainers marked free from Bookings; the database checks again. No configurable value.
  const named = <T extends { id: string; name: string }>(ids: string[], all: T[], fallback: string) => ids.map((id) => all.find((x) => x.id === id) ?? { id, name: fallback });
  const roomList0 = !start ? [] : mode === "once" ? named(slotAt(start)?.rooms ?? [], av.rooms, "Room") : av.loaded ? freeRooms(start) : [];
  const trainerList0 = !start ? [] : mode === "once" ? named(slotAt(start)?.trainers ?? [], av.staff, "Trainer") : av.loaded ? freeTrainers(start) : [];
  // SLOT-STATES (owner, 2026-12-07): a room / trainer with only a pencilled (no students) class then is Shared: selectable, tagged, after the free ones.
  // rule-policy: technical slot-states 2026-12-07 owner (SLOT-STATES): Shared options tagged "may be taken", Free first; no configurable value.
  const shared = (kind: "room" | "trainer", id: string) => !!start && av.pencilled(kind, id, wd, toMin(start), toMin(start) + minutes);
  const sharedLabel = (kind: "room" | "trainer", id: string) => (shared(kind, id) ? " ✎ Shared · may be taken" : "");
  const roomList = [...roomList0].sort((a, b) => Number(shared("room", a.id)) - Number(shared("room", b.id)));
  const trainerList = [...trainerList0].sort((a, b) => Number(shared("trainer", a.id)) - Number(shared("trainer", b.id)));
  // Rooms with their location (for the course's rooms first), in course_room_candidates order when the date is known.
  const roomInfo = new Map(av.rooms.map((r) => [r.id, r]));
  const candRank = new Map((cand?.rooms ?? []).map((id, k) => [id, k]));
  const roomsShown = (roomId && !roomList.some((r) => r.id === roomId) ? [...av.rooms.filter((r) => r.id === roomId), ...roomList] : roomList)
    .map((r) => ({ ...r, locationId: roomInfo.get(r.id)?.locationId ?? null, kind: roomInfo.get(r.id)?.kind ?? null }))
    .sort((a, b) => (candRank.get(a.id) ?? 1e6) - (candRank.get(b.id) ?? 1e6));
  const trainersShown = trainerId && !trainerList.some((x) => x.id === trainerId) ? [...av.staff.filter((x) => x.id === trainerId), ...trainerList] : trainerList;
  const trainerBusy = trainerId ? splitTrainers(trainersShown.filter((x) => trainerList.some((y) => y.id === x.id)), courseTrainers, { all: av.staff, hours: trainerHours, classHours: minutes / 60, freeIds: cand?.trainers }).busy.find((t) => t.id === trainerId) : undefined;
  // RESCHEDULE-CARDS (owner, 2026-12-10: "make the view like this in reschedule", the batch week's trainer / room drawer): rooms and trainers
  // as cards, "free" in green, the class's own marked "on this class now"; the course's trainers that are not free then and the class's
  // current trainer / room stay listed in red with why, never hidden. When a start is picked, the class's own room and trainer are kept
  // when free, else the first free one is picked.
  // rule-policy: technical reschedule-cards 2026-12-10 owner (RESCHEDULE-CARDS): layout and the default pick only; the database checks the move. No configurable value.
  const confirmedIds = courseTrainers.filter((x) => x.status === "confirmed").map((x) => x.staffId);
  const freeTrainerIds = new Set(trainerList.map((x) => x.id));
  const freeRoomIds = new Set(roomList.map((x) => x.id));
  const nameOfStaff = (id: string) => av.staff.find((x) => x.id === id)?.name ?? courseTrainers.find((x) => x.staffId === id)?.name ?? "Trainer";
  type Card = { id: string; name: string; free: boolean; why: string; now: boolean; tag: string };
  const trainerCards: Card[] = !start ? [] : (() => {
    const ids = [...new Set([...(confirmedIds.length ? confirmedIds.filter((id) => freeTrainerIds.has(id) || av.staff.some((x) => x.id === id)) : trainerList.map((x) => x.id)), ...(s?.trainerId ? [s.trainerId] : [])])];
    return ids.map((id) => {
      const ct = courseTrainers.find((x) => x.staffId === id);
      const off = !!confirmedIds.length && !confirmedIds.includes(id);
      const left = ct?.staffStatus && ct.staffStatus !== "active";
      const free = freeTrainerIds.has(id) && !off;
      return { id, name: nameOfStaff(id), free, now: id === s?.trainerId, tag: shared("trainer", id) ? "shared · may be taken" : "",
        why: left ? "no longer active" : off ? "no longer on this course" : free ? "" : "busy then" };
    }).sort((a, b) => Number(b.free) - Number(a.free) || Number(b.now) - Number(a.now));
  })();
  const roomCards: Card[] = !start ? [] : (() => {
    const list = [...roomsShown.map((r) => ({ id: r.id, name: r.name })), ...(s?.roomId && !roomsShown.some((r) => r.id === s.roomId) ? [{ id: s.roomId, name: roomInfo.get(s.roomId)?.name ?? "Room" }] : [])];
    return list.map((r) => ({ id: r.id, name: r.name, free: freeRoomIds.has(r.id), now: r.id === s?.roomId, tag: shared("room", r.id) ? "shared · may be taken" : "", why: freeRoomIds.has(r.id) ? "" : "busy then" }))
      .sort((a, b) => Number(b.free) - Number(a.free));
  })();
  const pickKey = start ? `${mode}|${date}|${weekday}|${start}|${roomCards.filter((c) => c.free).map((c) => c.id).join(",")}|${trainerCards.filter((c) => c.free).map((c) => c.id).join(",")}` : "";
  useEffect(() => {
    if (!pickKey) return;
    const pick = (cards: Card[], cur: string, own: string | null | undefined) => (cards.some((c) => c.free && c.id === cur) ? cur : cards.find((c) => c.free && c.id === own)?.id ?? cards.find((c) => c.free)?.id ?? "");
    setRoomId((cur) => pick(roomCards, cur, s?.roomId));
    setTrainerId((cur) => pick(trainerCards, cur, s?.trainerId));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the start and the free rooms / trainers then
  }, [pickKey]);
  const cardList = (kind: "room" | "trainer", title: string, cards: Card[], value: string, onPick: (id: string) => void) => <fieldset className="space-y-1.5" data-testid={`reschedule-${kind}s`}>
    <legend className="mb-1 text-sm font-semibold text-foreground-900">{title}</legend>
    {cards.map((c) => <label key={c.id} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${!c.free ? "cursor-not-allowed border-red-200 bg-red-50 text-foreground-500"
      : value === c.id ? "border-emerald-500 bg-emerald-50" : "cursor-pointer border-background-200 hover:bg-background-50"}`} data-testid={`reschedule-${kind}`}>
      <input type="radio" name={`reschedule-${kind}`} className="mt-0.5" checked={value === c.id} disabled={!c.free} onChange={() => onPick(c.id)} />
      <span className="min-w-0 flex-1"><b className="text-foreground-900">{c.name}</b> <span className={c.free ? "text-emerald-800" : "text-red-800"}>{c.free ? "· free" : `· ${c.why}`}</span>
        {c.tag ? <span className="text-amber-800"> · {c.tag}</span> : null}</span>
      {c.now ? <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-sky-800">On this class now</span> : null}</label>)}
    {!cards.some((c) => c.free) ? <p className="text-sm text-red-800">{kind === "room" ? "No room" : "None of the course's trainers"} is free then: pick another time.</p> : null}
  </fieldset>;
  const reasonLabel = reasons.find((r) => r.key === reason)?.label ?? reason;
  const tooLate = mode === "once" && !!s?.unitEnds && !!date && date > s.unitEnds.slice(0, 10);
  const ready = !tooLate && !!s && !!start && !!roomId && !!trainerId && (mode === "once" ? !!date && !!reason : !!reasonLabel.trim());

  const save = async () => {
    if (!ready || !s) return;
    setBusy(true); setError("");
    // RESCHEDULE-APPROVAL (owner 2026-12-10): both go through class_reschedule_submit; an Admin's move applies, a trainer's waits for an Admin.
    const res = mode === "once"
      // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
      ? await supabase.rpc("class_reschedule_submit", { p_kind: "apply", p_data: { sessionId, reason, note: note.trim() || null,
          choice: { step: "another_day", date, start, end, roomId, trainerId } } })
      // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the chosen move sent; the database checks it. No configurable value.
      : await supabase.rpc("class_reschedule_submit", { p_kind: "from_here", p_data: { sessionId, weekday, start, roomId, trainerId,
          reason: reasonLabel, note: note.trim() || null } });
    setBusy(false);
    if (res.error) { setError(`It could not be moved there: ${res.error.message.replace(/\.$/, "")}. Pick another day or time.`); return; }
    // rule-policy: technical schedule-requests 2026-12-10 owner (RESCHEDULE-APPROVAL): a trainer's change waits for an Admin; no configurable value.
    if ((res.data as { requested?: boolean } | null)?.requested) { onDone(`Sent to an Admin for approval: ${mode === "once" ? `${fmt(date)} ${start}–${end}` : `${WEEK_DAYS[weekday - 1]}s ${start}–${end} from here`}. The class stays where it is until then.`); return; }
    if (mode === "once") onDone(`${s.unitCode ?? "Class"} moved from ${fmt(s.date)} ${hhmm(s.start)} to ${fmt(date)} ${start}–${end}.`);
    else {
      const r = res.data as { moved: number; skipped: number; first: string; last: string };
      // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
      onDone(`${r.moved} class${r.moved === 1 ? "" : "es"} moved to ${WEEK_DAYS[weekday - 1]}s ${start}–${end} (${fmt(r.first)} – ${fmt(r.last)})${r.skipped ? `; ${r.skipped} on a holiday or term break stayed as they were` : ""}.`);
    }
  };

  // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): reschedule one time or from here on, same hours; the database checks rooms, trainers, students and dates. No configurable value.
  // RESCHEDULE-CLEAN-VIEW (owner, 2026-12-03: "Reschedule session is clutter, give a proper view"): the class as it is now on top, then one
  // step at a time (how often, when, where and who, why), free start times as buttons grouped by morning / afternoon / evening, a
  // "Now -> New" summary once everything is picked, and the batch's week folded away.
  // rule-policy: technical reschedule-clean-view 2026-12-03 owner (RESCHEDULE-CLEAN-VIEW): layout and wording only; no configurable value.
  const [halfHours, setHalfHours] = useState(false);
  const roomName = (id: string | null) => av.rooms.find((x) => x.id === id)?.name ?? null;
  const staffName = (id: string | null) => av.staff.find((x) => x.id === id)?.name ?? null;
  const groups = [["Morning", 0, 12 * 60], ["Afternoon", 12 * 60, 17 * 60], ["Evening", 17 * 60, 24 * 60]] as const;
  const step = (n: number, label: string, done: boolean) => <p className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-foreground-600">
    <span className={`grid h-5 w-5 place-items-center rounded-full text-[11px] ${done ? "bg-green-600 text-white" : "bg-background-200 text-foreground-700"}`}>{done ? "✓" : n}</span>{label}</p>;
  const newWhen = mode === "once" ? (date ? fmt(date) : "") : `Every ${WEEK_DAYS[weekday - 1]} from ${fmt(s?.date ?? tomorrow)}`;
  return <Modal open title="Reschedule a class" width="max-w-xl" onClose={onClose}
    footer={<div className="flex items-center justify-end gap-2">
      <button type="button" onClick={onClose} disabled={busy} className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100">Cancel</button>
      <button type="button" onClick={() => void save()} disabled={busy || !ready} className="rounded-md bg-primary-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Moving…" : mode === "once" ? "Move this class" : "Move from here on"}</button>
    </div>}>
    {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
    {!s ? (error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="spinner" label="Loading the class" />) : <div className="space-y-4 text-sm" data-testid="reschedule-class">
      <div className="rounded-lg border border-background-200 bg-background-100/70 px-3 py-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Now</p>
        <p className="font-semibold text-foreground-950">{s.unitCode ?? "Class"} · {fmt(s.date)} · {clock(hhmm(s.start))}–{clock(hhmm(s.end))}</p>
        <p className="truncate text-xs text-foreground-600">{roomName(s.roomId) ?? "No room"} · {staffName(s.trainerId) ?? "No trainer"} · {minutes / 60} h</p>
      </div>

      <section>{step(1, "How often", true)}
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-background-100 p-1" role="radiogroup" aria-label="How often">
          {([["once", "One time", "Only this class"], ["from_here", "From here on", `Every later ${WEEK_DAYS[isoDow(s.date) - 1]} class`]] as const).map(([id, label, help]) =>
            <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)}
              className={`rounded-md px-2 py-1.5 text-center ${mode === id ? "bg-white font-semibold text-primary-800 shadow-sm" : "text-foreground-700 hover:bg-white/60"}`}>
              <span className="block text-sm">{label}</span><span className="block text-[11px] font-normal text-foreground-500">{help}</span></button>)}
        </div>
      </section>

      <section>{step(2, "When", !!start)}
        {mode === "once" ? <div className="text-xs font-semibold text-foreground-700" data-testid="reschedule-days">New date <span className="font-normal text-foreground-500">· only days with a free room and trainer{s.unitEnds ? `, up to ${fmt(s.unitEnds.slice(0, 10))} when the unit ends` : ""}</span>
          {!slotsLoaded ? <LoadingState variant="inline" label="Finding free days" className="mt-1" />
            // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): classes delivered once they end, only rescheduled, never cancelled; text only, no configurable value.
            : !freeDates.length ? <p className="mt-1 rounded-md bg-amber-50 p-2 font-normal text-amber-900">No day before the unit ends has a room and a trainer free for {minutes / 60} h. Use Can&rsquo;t run › Reschedule later, or free a room or trainer in their hours.</p>
            : <><div role="radiogroup" aria-label="New date" className="mt-1 grid grid-cols-3 gap-1 sm:grid-cols-5">{(moreDates ? freeDates : freeDates.slice(0, 15)).map((d) =>
              <button key={d} type="button" role="radio" aria-checked={date === d} onClick={() => pickDay(() => setDate(d))}
                className={`rounded-md border px-1 py-1.5 text-center font-semibold ${date === d ? "border-primary-500 bg-primary-600 text-white" : "border-background-300 text-foreground-800 hover:border-primary-300"}`}>
                {new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}</button>)}</div>
              {freeDates.length > 15 ? <button type="button" onClick={() => setMoreDates((v) => !v)} className="mt-1 font-semibold text-primary-700 hover:underline">{moreDates ? "Fewer days" : `More days (${freeDates.length - 15})`}</button> : null}</>}
          </div>
          : <div role="radiogroup" aria-label="Day of the week" className="grid grid-cols-7 gap-1">{WEEK_DAYS.map((d, i) =>
              <button key={d} type="button" role="radio" aria-checked={weekday === i + 1} disabled={!slotsLoaded || !freeWd[i]} title={freeWd[i] ? "" : "No room and trainer free that day"} onClick={() => pickDay(() => setWeekday(i + 1))}
                className={`rounded-md border py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:border-dashed disabled:bg-background-100 disabled:text-foreground-300 ${weekday === i + 1 && freeWd[i] ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700 hover:border-primary-300"}`}>{d}</button>)}</div>}
        {(mode === "once" ? !!date && !tooLate : true) ? <div className="mt-3 space-y-2" data-testid="reschedule-starts">
          <p className="text-xs font-semibold text-foreground-700">Start <span className="font-normal text-foreground-500">· free times only, {minutes / 60} h each</span></p>
          {(mode === "once" ? !slotsLoaded : !av.loaded || !slotsLoaded) ? <p className="text-xs text-foreground-500">Reading Bookings…</p>
            : !starts.length ? <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">No room and trainer are free for {minutes / 60} h that day: pick another day.</p>
            : <>{groups.map(([label, lo, hi]) => { const list = starts.filter((t) => toMin(t) >= lo && toMin(t) < hi && (halfHours || t.endsWith(":00") || t === start)); return list.length ? <div key={label} className="sm:grid sm:grid-cols-[5.5rem_1fr] sm:items-start">
              <span className="block pb-1 pt-0.5 text-[11px] text-foreground-500">{label}</span>
              <div className="flex flex-wrap gap-1">{list.map((t) => <button key={t} type="button" aria-pressed={start === t} onClick={() => pickStart(t)}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${start === t ? "border-primary-600 bg-primary-600 font-semibold text-white" : "border-background-300 text-foreground-800 hover:border-primary-400"}`}>{clock(t)}</button>)}</div>
            </div> : null; })}
            {starts.some((t) => !t.endsWith(":00")) ? <button type="button" onClick={() => setHalfHours((v) => !v)} className="text-xs font-semibold text-primary-700 hover:underline">{halfHours ? "Fewer times" : "More times (half hours)"}</button> : null}</>}
        </div> : null}
        {tooLate ? <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900">The unit ends {fmt(s.unitEnds!.slice(0, 10))}: pick a day up to then.</p> : null}
      </section>

      {start ? <section>{step(3, "Where and who", !!roomId && !!trainerId)}
        <div className="space-y-4">
          {cardList("trainer", "Trainer", trainerCards, trainerId, (id) => { setTrainerId(id); setError(""); void addTrainerToCourse(classBatch ? { batchId: classBatch } : undefined, id, courseTrainers); })}
          {cardList("room", "Room", roomCards, roomId, (id) => { setRoomId(id); setError(""); })}
          {trainerBusy ? <p className="text-[11px] text-amber-800" role="status"><i className="ri-alert-line mr-0.5" aria-hidden="true" />{trainerBusy.why === "over hours" ? "Over their weekly teaching hours that week." : "Busy then; the save checks it."}</p> : null}
        </div>
      </section> : null}

      {start && roomId && trainerId ? <section>{step(4, "Why", !!(mode === "once" ? reason : reasonLabel.trim()))}
        <select aria-label="Reason" className={field} value={reason} onChange={(e) => setReason(e.target.value)}>
          {reasons.length ? null : <option value="">—</option>}
          {reasons.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
        <textarea rows={2} maxLength={500} aria-label="Note (optional)" placeholder="Note (optional)" className={field} value={note} onChange={(e) => setNote(e.target.value)} />
      </section> : null}

      {start && roomId && trainerId ? <div className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2" data-testid="reschedule-summary">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-primary-700">Moves to</p>
        <p className="font-semibold text-foreground-950">{newWhen} · {clock(start)}–{clock(end)}</p>
        <p className="text-xs text-foreground-700">Trainer: {trainerId === s.trainerId ? <>{staffName(trainerId) ?? "—"} (stays)</> : <><span className="line-through">{s.trainerId ? nameOfStaff(s.trainerId) : "none"}</span> → <b>{staffName(trainerId) ?? "—"}</b></>}</p>
        <p className="text-xs text-foreground-700">Room: {roomId === s.roomId ? <>{roomName(roomId) ?? "—"} (stays)</> : <><span className="line-through">{roomName(s.roomId) ?? "none"}</span> → <b>{roomName(roomId) ?? "—"}</b></>} · same {minutes / 60} h</p>
      </div> : null}

      {mode === "once" && weekRows.length ? (() => {
        const rows = [...weekRows.filter((x) => x.id !== sessionId), ...(date && start ? [{ id: "new", date, start, end, roomId, trainerId }] : [])].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
        const total = rows.reduce((n, x) => n + (toMin(x.end) - toMin(x.start)) / 60, 0);
        // rule-policy: technical reschedule-cascade 2026-12-03 owner (RESCHEDULE-CASCADE): the batch's week shown with the moved class; no configurable value.
        return <details className="rounded-lg border border-background-200" data-testid="reschedule-week">
          <summary className="flex cursor-pointer justify-between px-3 py-2 text-xs font-semibold text-foreground-700"><span>That week of the batch</span><span>{total} h</span></summary>
          <ul className="divide-y divide-background-100 border-t border-background-200 text-xs">{rows.map((x) => <li key={x.id} className={`px-3 py-1.5 ${x.id === "new" ? "bg-primary-50" : ""}`}>
            <p className={x.id === "new" ? "font-semibold text-primary-900" : "font-semibold text-foreground-900"}>{new Date(`${x.date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })} · {clock(x.start)}–{clock(x.end)}{x.id === "new" ? " · moved here" : ""}</p>
            <p className="truncate text-foreground-600">{roomName(x.roomId) ?? "—"} · {staffName(x.trainerId) ?? "—"}</p></li>)}</ul>
        </details>;
      })() : null}

      {error ? <p role="status" className="rounded-md bg-amber-50 p-2 text-amber-900">{error}</p> : null}
      <p className="text-[11px] text-foreground-500">Rooms, trainers, students, holidays and the unit&rsquo;s dates are checked again when you save.</p>
    </div>}
  </Modal>;
}
