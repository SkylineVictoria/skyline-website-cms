import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { DESIGNS, designOf, type DesignId } from "@/lib/careerDesigns";
import { careerPatch, designIdOf, type CareerMine } from "@/lib/careerProfile";
import DocThumb from "./DocThumb";

/** CAREER-GUIDED step 3, design page "Choose a template": every design with the student's own details; switch any time without retyping. */
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the design choice, its wording and display; no configurable value.
export default function DesignDrawer({ mine, letterId, onClose, onUsed }: { mine: CareerMine; letterId?: string; onClose: () => void; onUsed: () => void }) {
  const letter = mine.profile.letters?.find((l) => l.id === letterId);
  const [on, setOn] = useState<DesignId>(designOf(letter?.design ?? designIdOf(mine)).id);
  const [group, setGroup] = useState<"all" | "online" | "creative">("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const of = (g: "online" | "creative") => DESIGNS.filter((d) => d.group === g);
  const shown = group === "all" ? DESIGNS : of(group);
  const use = async () => {
    setBusy(true); setError("");
    try { await careerPatch((p) => (letter?.design ? { ...p, letters: (p.letters ?? []).map((l) => (l.id === letter.id ? { ...l, design: on } : l)) } : { ...p, design: on })); onUsed(); }
    catch (e) { setError(e instanceof Error ? e.message : "It could not be saved."); setBusy(false); }
  };
  return (
    <Drawer title={letter ? "Choose a letter design" : "Choose a design"} onClose={onClose} width="narrow" testId="career-designs">
      <div className="space-y-3 pt-4 text-foreground-900">
        <div className="flex flex-wrap gap-2">{([["all", `All ${DESIGNS.length}`], ["online", `Online jobs ${of("online").length}`], ["creative", `Creative ${of("creative").length}`]] as const).map(([id, text]) => (
          <button key={id} type="button" aria-pressed={group === id} onClick={() => setGroup(id)} data-testid={`career-group-${id}`} className={`min-h-[44px] rounded-full bg-white px-3.5 text-sm font-semibold ${group === id ? "border-2 border-primary-600" : "border border-background-400"}`}>{text}</button>))}</div>
        <p className="text-sm text-foreground-700">{{ all: "Each one uses your own details. Switch any time without retyping.", online: "One column. Best when you apply through a website.", creative: "More colour and layout. Best to email or hand over in person." }[group]}</p>
        <div className="grid grid-cols-2 justify-items-center gap-x-3 gap-y-5 sm:grid-cols-3">{shown.map((d) => (
          <button key={d.id} type="button" aria-pressed={on === d.id} onClick={() => setOn(d.id)} data-testid={`career-design-${d.id}`} className="space-y-2 text-left">
            {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
            <span className={`block rounded-md ${on === d.id ? "ring-[3px] ring-primary-600 ring-offset-2" : ""}`}><DocThumb mine={mine} design={d.id} letter={letter} width={158} label={d.label} /></span>
            <span className="flex items-center gap-1 text-[15px] font-semibold">{on === d.id ? <i className="ri-check-line text-primary-700" aria-hidden="true" /> : null}{d.label}</span>
          </button>))}</div>
        <div className="sticky -bottom-4 z-10 -mx-2 space-y-2 bg-background-50 px-2 pb-4 pt-2">
          {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
          <button type="button" disabled={busy} onClick={() => void use()} data-testid="career-design-use" className="min-h-[52px] w-full rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-50">Use {designOf(on).label}</button>
        </div>
      </div>
    </Drawer>
  );
}
