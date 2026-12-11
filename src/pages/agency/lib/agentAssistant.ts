// AGENCY-ASSISTANT (owner 2026-12-11: "add chatbot in agency so agents can do their task with bot"): the Agency Portal assistant
// understands a typed request (or a tapped suggestion) and runs the matching portal task with the agent's own access. No AI
// provider and no new server code: every answer comes from the portal's own reads (RLS / security definer RPCs).
// rule-policy: technical agency-assistant 2026-12-11 owner (AGENCY-ASSISTANT): the assistant's request words and tasks; no configurable value.

export type AssistantIntent =
  | { kind: "help" }
  | { kind: "todo" }
  | { kind: "drafts" }
  | { kind: "summary" }
  | { kind: "newApplication" }
  | { kind: "ticket" }
  | { kind: "student"; query: string }
  | { kind: "application"; query: string }
  | { kind: "go"; to: string; label: string };

/** The suggestions shown under the assistant's greeting and after each answer. */
export const ASSISTANT_SUGGESTIONS: ReadonlyArray<{ label: string; text: string }> = [
  { label: "What needs my action?", text: "What needs my action?" },
  { label: "My drafts", text: "Show my drafts" },
  { label: "Start a new application", text: "Start a new application" },
  { label: "Application status", text: "Application status" },
  { label: "Find a student", text: "Find student" },
  { label: "My summary", text: "Summary" },
  { label: "Raise a support ticket", text: "Raise a support ticket" },
];

const FILLER = new Set([
  "a", "an", "the", "of", "for", "to", "me", "my", "our", "is", "are", "where", "what", "whats", "what's", "show", "find", "search",
  "look", "lookup", "up", "check", "track", "status", "application", "applications", "app", "apps", "student", "students", "please",
  "pls", "plz", "can", "you", "u", "i", "want", "need", "see", "get", "give", "about", "on", "with", "in", "and", "details", "detail", "open",
]);

/** The words that are left once the request words are taken out: a name, an email, a reference. */
export function assistantQuery(text: string): string {
  return text.toLowerCase().replace(/[?!.,;:]+/g, " ").split(/\s+/).filter((w) => w && !FILLER.has(w)).join(" ").trim();
}

const has = (t: string, re: RegExp) => re.test(t);

/** What the agent asked for. Order matters: the most specific requests are matched first. */
export function parseAssistantIntent(input: string): AssistantIntent {
  const t = ` ${input.toLowerCase().replace(/\s+/g, " ").trim()} `;
  if (!t.trim() || has(t, /^\s*(help|\?|menu|hi|hello|hey|start|what can you do)\s*[?!.]*\s*$/) || has(t, /what can (you|u) do/)) return { kind: "help" };
  if (has(t, /\b(ticket|support|complain|complaint|help ?desk|contact skyline|ask skyline)\b/)) return { kind: "ticket" };
  if (has(t, /\b(new|start|create|add|begin|lodge|submit a new)\b.*\b(application|app|enrol(ment)?|enroll(ment)?)\b/) || has(t, /\bapply\b/)) return { kind: "newApplication" };
  if (has(t, /\b(action|attention|to ?do|todo|urgent|waiting on me|pending|follow ?up|next step|what should i do)\b/)) return { kind: "todo" };
  if (has(t, /\b(drafts?|unfinished|incomplete|not submitted)\b/)) return { kind: "drafts" };
  if (has(t, /\b(summary|dashboard|overview|how many|count|stats|statistics|totals?|numbers)\b/)) return { kind: "summary" };
  if (has(t, /\b(commission|commissions|payout|earning|earnings|agency hub|claim)\b/)) return { kind: "go", to: "/agency/commissions", label: "Commissions" };
  if (has(t, /\b(booking|bookings|book a|appointment|meeting)\b/)) return { kind: "go", to: "/agency/bookings", label: "Bookings" };
  if (has(t, /\b(document|documents|upload|file|files|passport|visa|transcript)\b/)) return { kind: "go", to: "/agency/documents", label: "Documents" };
  if (has(t, /\b(workspace|business profile|agreement)\b/)) return { kind: "go", to: "/agency/workspace", label: "Workspace" };
  if (has(t, /\bstudents?\b/)) return { kind: "student", query: assistantQuery(input) };
  return { kind: "application", query: assistantQuery(input) };
}
