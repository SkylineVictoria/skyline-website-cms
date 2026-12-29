/** The prepared wording of one policy: plain text only (no HTML, no markdown). {{organisation_name}} stands for the college. */
export interface PolicyDraft {
  /** One or two sentences: why the policy exists. */
  purpose: string;
  /** Who and what it applies to. */
  scope: string;
  /** Terms a reader may not know: [term, meaning]. 2 to 4. */
  definitions: Array<[string, string]>;
  /** The rules themselves, each one sentence that can be checked. 5 to 8. */
  statements: string[];
  /** The steps staff follow, in order, each naming who does it and by when. 4 to 7. */
  procedure: string[];
  /** [role, what they are responsible for]. 3 to 5. */
  responsibilities: Array<[string, string]>;
  /** The laws and standards it answers to, by name. 2 to 5. */
  legislation: string[];
  /** Other policies of the catalogue it works with, by their exact catalogue names. 1 to 4. */
  related: string[];
  /** The records kept as evidence, and for how long where that is known. 2 to 4. */
  records: string[];
}
