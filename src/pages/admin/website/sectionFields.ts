// WEBSITE-CMS-1 (owner 2027-01-02): what an Admin can fill in for each kind of website section (the CMS editor's own field list).
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): the CMS editor's field list per section kind; the database checks what is saved; no configurable value.
export type FieldType = "text" | "long" | "image" | "target" | "toggle" | "number" | "list";
export interface SectionField { key: string; label: string; type: FieldType; hint?: string; fields?: SectionField[]; item?: string }

const button = (n: 1 | 2): SectionField[] => [
  { key: `button${n}_label`, label: `Button ${n} label`, type: "text" },
  { key: `button${n}_target`, label: `Button ${n} opens`, type: "target" },
];
const link: SectionField[] = [{ key: "link_label", label: "Link label", type: "text" }, { key: "link_target", label: "Link opens", type: "target" }];
const heading: SectionField = { key: "heading", label: "Heading", type: "text" };

export const SECTION_FIELDS: Record<string, SectionField[]> = {
  hero: [
    { key: "eyebrow", label: "Small line above", type: "text" }, { key: "headline", label: "Headline", type: "text" }, { key: "intro", label: "Introduction", type: "long" },
    { key: "search", label: "Show the course search box", type: "toggle" }, ...button(1), ...button(2),
    { key: "image", label: "Picture", type: "image" }, { key: "image_alt", label: "What the picture shows (for people who cannot see it)", type: "text" },
  ],
  intake: [{ key: "link_target", label: "The link opens", type: "target", hint: "The date and the course names come from the course start dates. With no start date on record the band does not show." }],
  course_list: [heading, { key: "intro", label: "Line under the heading", type: "long" }, ...link,
    // rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
    { key: "limit", label: "How many courses to show (blank = all)", type: "number" }],
  steps: [heading, { key: "intro", label: "Line under the heading", type: "long" },
    { key: "steps", label: "Steps", type: "list", item: "step", fields: [{ key: "title", label: "Title", type: "text" }, { key: "text", label: "Text", type: "long" }, ...link] }],
  cards: [heading, { key: "cards", label: "Cards", type: "list", item: "card", fields: [{ key: "title", label: "Title", type: "text" }, { key: "text", label: "Text", type: "long" }, ...link] }],
  picture_text: [heading, { key: "body", label: "Text (a blank line starts a new paragraph)", type: "long" }, { key: "image", label: "Picture", type: "image" },
    { key: "image_alt", label: "What the picture shows (for people who cannot see it)", type: "text" }, ...link],
  text: [heading, { key: "body", label: "Text (a blank line starts a new paragraph)", type: "long" }, ...link],
  partners: [heading, { key: "intro", label: "Line under the heading", type: "long" },
    { key: "partners", label: "Partners", type: "list", item: "partner", fields: [{ key: "name", label: "Partner name", type: "text" }, { key: "image", label: "Logo", type: "image" }] },
    ...button(1)],
  questions: [heading, { key: "questions", label: "Questions", type: "list", item: "question", fields: [{ key: "question", label: "Question", type: "text" }, { key: "answer", label: "Answer", type: "long" }] }],
  cta: [heading, { key: "text", label: "Line under the heading", type: "long" }, ...button(1), ...button(2)],
  page_head: [{ key: "heading", label: "Title (blank = the page's own title)", type: "text" }, { key: "intro", label: "Line under the title", type: "long" }],
  page_body: [],
  course_catalogue: [],
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  policies: [heading, { key: "intro", label: "Line under the heading", type: "long", hint: "The list comes from Compliance, Policies: only a current, approved policy shows." }],
  documents: [{ ...heading, hint: "The documents come from Website, Documents and Policies." }],
  jobs: [{ ...heading, hint: "The positions come from Staff, Job posts." }],
  booking: [heading, { key: "intro", label: "Line under the heading", type: "long", hint: "The calendar is the booking link saved in Website Settings. Without one this section does not show." }],
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  articles: [heading, ...link, { key: "limit", label: "How many articles to show (blank = all)", type: "number" }, { key: "filters", label: "Show the topic filters", type: "toggle" }],
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  events: [heading, ...link, { key: "limit", label: "How many events to show (blank = all)", type: "number" }, { key: "show_empty", label: "Say so when no event is coming up", type: "toggle" }],
  links: [heading, { key: "links", label: "Links", type: "list", item: "link", fields: [{ key: "label", label: "Label", type: "text" }, { key: "url", label: "Web address (starts with https://)", type: "text" }] }],
  agents_list: [heading, { key: "intro", label: "Line under the heading", type: "long", hint: "Lists every agency whose signed agreement is in force. Nothing is typed here." }],
  contact: [{ ...heading, hint: "The address, phone, emails and map come from Website Settings." }, ...button(1), ...button(2)],
};

export const COLOUR_LABELS: [string, string][] = [
  ["page_bg", "Page background"], ["soft_bg", "Soft background"], ["text", "Text"], ["muted_text", "Muted text"], ["button", "Button"], ["button_text", "Button text"],
  ["link", "Link"], ["accent", "Accent"], ["badge_bg", "Badge background"], ["border", "Border"], ["dark_bg", "Dark band"], ["dark_text", "Dark band text"],
];
export const colourLabel = (key: string) => COLOUR_LABELS.find(([k]) => k === key)?.[1] ?? key;
