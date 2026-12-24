import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { closeClip, openClip, openPhoto, type Film, type Scene } from "@/lib/socialVideo";
import type { Look } from "./api";
import { fileUrl, type Line } from "./model";

type Pic = Pick<Scene, "photo" | "clip">;
/** The photos and clips of the lines, opened once and closed when the screen is left. ready() waits for all of them. */
export function useFilm(lines: Line[] | null, look: Look): { film: Film | null; problem: string; ready: () => Promise<Film> } {
  const store = useRef(new Map<string, Promise<Pic>>()), [pics, setPics] = useState<Record<string, Pic>>({}), [problem, setProblem] = useState("");
  const open = useCallback((l: Line): Promise<Pic> => { const path = l.path; if (!path) return Promise.resolve({}); let p = store.current.get(path);
    if (!p) { p = fileUrl(path).then(async (u): Promise<Pic> => (l.kind === "video" ? { clip: await openClip(u) } : { photo: await openPhoto(u) })); store.current.set(path, p);
      p.then((v) => { if (store.current.get(path) === p) setPics((o) => ({ ...o, [path]: v })); else if (v.clip) closeClip(v.clip); }, (e) => { if (store.current.get(path) === p) { store.current.delete(path); setProblem(e instanceof Error ? e.message : "A file could not be opened."); } }); }
    return p; }, []);
  const files = JSON.stringify((lines ?? []).map((l) => [l.path ?? "", l.kind ?? ""]));
  useEffect(() => { setProblem(""); for (const [path, kind] of JSON.parse(files) as [string, Line["kind"]][]) if (path) void open({ text: "", path, kind }).catch(() => undefined); }, [files, open]);
  useEffect(() => { const s = store.current; return () => { const all = [...s.values()]; s.clear(); all.forEach((p) => void p.then((v) => { if (v.clip) closeClip(v.clip); }, () => undefined)); }; }, []);
  const film = useMemo<Film | null>(() => (lines ? { look, scenes: lines.map((l) => ({ text: l.text, ...(l.path ? pics[l.path] : {}) })) } : null), [lines, look, pics]);
  return { film, problem, ready: async () => ({ look, scenes: await Promise.all((lines ?? []).map(async (l) => ({ text: l.text, ...await open(l) }))) }) };
}
