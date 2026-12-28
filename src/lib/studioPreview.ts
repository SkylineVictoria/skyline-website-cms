// STUDIO-ONE-ENGINE (owner 2026-12-28): the effect of a publication, asked from the server while the person edits.
import { useEffect, useRef, useState } from "react";
import { studioRel, type PublishPreview, type StudioContent } from "@/lib/studioApi";

/** The effect of publishing this content, asked from the server a moment after the last change. */
export function usePublishPreview(item: string, content: StudioContent | null | undefined, on: boolean, again: unknown): { preview: PublishPreview | null; error: string } {
  const [state, setState] = useState<{ preview: PublishPreview | null; error: string }>({ preview: null, error: "" });
  const key = on ? JSON.stringify(content ?? null) : "";
  const asked = useRef(0);
  useEffect(() => {
    if (!on) { setState({ preview: null, error: "" }); return; }
    const n = ++asked.current;
    const t = setTimeout(() => {
      void studioRel<PublishPreview>("preview", { item, content: JSON.parse(key) as unknown })
        .then((p) => { if (asked.current === n) setState({ preview: p, error: "" }); })
        .catch((e) => { if (asked.current === n) setState({ preview: null, error: e instanceof Error ? e.message : "What it changes could not be worked out." }); });
    }, 600);
    return () => clearTimeout(t);
  }, [item, key, on, again]);
  return state;
}
