// SKYLINE-DESKTOP (owner 2026-12-24): what the desktop app records, how often, who sees it and how long it is kept; the words come from the database.
import type { NoticeLine } from "@/lib/attendance";

export default function NoticeText({ lines }: { lines: NoticeLine[] }) {
  return <dl className="space-y-3" data-testid="notice-text">{lines.map((l) => <div key={l.title}><dt className="text-sm font-semibold text-foreground-950">{l.title}</dt><dd className="mt-0.5 text-sm text-foreground-700">{l.text}</dd></div>)}</dl>;
}
