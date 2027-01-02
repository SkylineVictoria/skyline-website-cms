import { useSearchParams } from "react-router-dom";
import type { SocialRole } from "./api";
import Carousel from "./Carousel";
import AskMe from "./AskMe";
import PostEditor from "./PostEditor";

const MAKE = [{ id: "ask", label: "Ask me", icon: "ri-magic-line" }, { id: "post", label: "Post", icon: "ri-image-line" }, { id: "short", label: "Short", icon: "ri-smartphone-line" }, { id: "carousel", label: "Carousel", icon: "ri-stack-line" }] as const;
/** Create: choose what to make. Each choice keeps its own unsaved words. */
export default function CreateTab({ role }: { role: SocialRole }) {
  const [params, setParams] = useSearchParams(), make = MAKE.find((m) => m.id === params.get("make"))?.id ?? (params.get("post") || params.get("day") ? "post" : "ask");
  return <div className="space-y-4"><div role="group" aria-label="What to make" className="inline-flex flex-wrap gap-1 rounded-2xl bg-white p-1">{MAKE.map((m) => <button key={m.id} type="button" aria-pressed={make === m.id} data-testid={`make-${m.id}`}
    onClick={() => { if (m.id !== make) setParams((q) => { const n = new URLSearchParams(q); n.set("make", m.id); n.delete("post"); return n; }, { replace: true }); }} className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 font-semibold sm:px-5 ${make === m.id ? "bg-[#23282D] text-white" : ""}`}><i className={m.icon} aria-hidden="true" />{m.label}</button>)}</div>
    {make === "ask" ? <AskMe /> : make === "carousel" ? <Carousel role={role} /> : <PostEditor key={make} kind={make} role={role} />}</div>;
}
