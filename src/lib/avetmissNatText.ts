/**
 * AVETMISS-NAT-TEXT (owner 2026-12-07): the NAT files as fixed-width text, the layout NCVER's AVETMISS Validation Software reads
 * (AVETMISS VET Provider Collection Specifications release 8.0, pp.21-39). Records come from avetmiss_report (files + extra).
 * Format rules (p.21): A fields left-justified and space-filled, N fields right-justified and zero-filled, dates DDMMYYYY, printable
 * ASCII only, no header record, every record ends with CR LF. A value longer than its field is cut to the field (reported back).
 * Decisions where the PDF is silent: a blank N field is written as spaces; NAT00010 positions 111-268 and NAT00030 115-130 (fields
 * release 8.0 no longer reads) carry the stored values in their former layout; files are named NAT000xx.txt.
 * AVETMISS-81-READINESS (owner 2026-12-09): NAT00060 starts with the Subject flag, NAT00100 ends with the Prior educational
 * achievement recognition identifier, NAT00120 runs to the Predominant delivery mode (fields an RTO reporting directly to NCVER
 * leaves blank are written as spaces). Written from the release 8.0 / 8.1 layouts as known when NCVER's site could not be reached:
 * check the record lengths against the PDF (NAT00060 124, NAT00100 14, NAT00120 158) and with the AVETMISS Validation Software.
 */
type Kind = "A" | "N" | "D";
type Field = [name: string, length: number, kind: Kind];
type Row = Record<string, unknown>;
export interface NatExtra { clients: Record<string, Row>; completed: Record<string, string> }

// rule-policy: technical avetmiss-nat-text 2026-12-07 owner (AVETMISS-NAT-TEXT): field order, lengths and types of AVETMISS release 8.0; no configurable value.
export const NAT_LAYOUTS: Record<string, Field[]> = {
  NAT00010: [["toid", 10, "A"], ["name", 100, "A"], ["org_type", 2, "A"], ["address1", 50, "A"], ["address2", 50, "A"], ["suburb", 50, "A"],
    ["postcode", 4, "A"], ["state", 2, "A"], ["contact_name", 60, "A"], ["phone", 20, "A"], ["fax", 20, "A"], ["email", 80, "A"]],
  NAT00020: [["toid", 10, "A"], ["location_id", 10, "A"], ["name", 100, "A"], ["postcode", 4, "A"], ["state", 2, "A"], ["suburb", 50, "A"], ["country", 4, "A"]],
  NAT00030: [["program_id", 10, "A"], ["name", 100, "A"], ["nominal_hours", 4, "N"], ["recognition", 2, "A"], ["level", 3, "A"], ["foe", 4, "A"],
    ["anzsco", 6, "A"], ["vet_flag", 1, "A"]],
  // rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value.
  NAT00060: [["subject_flag", 1, "A"], ["subject_id", 12, "A"], ["name", 100, "A"], ["foe", 6, "A"], ["vet_flag", 1, "A"], ["nominal_hours", 4, "N"]],
  NAT00080: [["client_id", 10, "A"], ["name_for_encryption", 60, "A"], ["school_level", 2, "A"], ["sex", 1, "A"], ["dob", 8, "D"], ["postcode", 4, "A"],
    ["indigenous", 1, "A"], ["home_language", 4, "A"], ["labour_force", 2, "A"], ["birth_country", 4, "A"], ["disability_flag", 1, "A"],
    ["prior_education_flag", 1, "A"], ["at_school_flag", 1, "A"], ["suburb", 50, "A"], ["usi", 10, "A"], ["state", 2, "A"], ["building", 50, "A"],
    ["flat", 30, "A"], ["street_no", 15, "A"], ["street_name", 70, "A"], ["survey", 1, "A"]],
  NAT00085: [["client_id", 10, "A"], ["title", 4, "A"], ["given", 40, "A"], ["family", 40, "A"], ["building", 50, "A"], ["flat", 30, "A"],
    ["street_no", 15, "A"], ["street_name", 70, "A"], ["postal_box", 22, "A"], ["suburb", 50, "A"], ["postcode", 4, "A"], ["state", 2, "A"],
    ["phone_home", 20, "A"], ["phone_work", 20, "A"], ["mobile", 20, "A"], ["email", 80, "A"], ["alt_email", 80, "A"]],
  NAT00090: [["client_id", 10, "A"], ["disability_type", 2, "A"]],
  NAT00100: [["client_id", 10, "A"], ["prior_education", 3, "A"], ["recognition", 1, "A"]],
  NAT00120: [["toid", 10, "A"], ["location_id", 10, "A"], ["client_id", 10, "A"], ["subject_id", 12, "A"], ["program_id", 10, "A"], ["start", 8, "D"],
    ["end", 8, "D"], ["delivery_mode", 3, "A"], ["outcome", 2, "A"], ["funding", 2, "A"], ["commencing", 1, "A"], ["training_contract", 10, "A"],
    ["client_id_apprenticeships", 10, "A"], ["study_reason", 2, "A"], ["vet_in_schools", 1, "A"], ["specific_funding", 10, "A"], ["school_type", 2, "A"],
    ["outcome_training_org", 3, "A"], ["funding_sta", 3, "A"], ["tuition_fee", 5, "N"], ["fee_exemption", 2, "A"], ["purchasing_contract", 12, "A"],
    ["purchasing_schedule", 3, "A"], ["hours_attended", 4, "N"], ["associated_course", 10, "A"], ["scheduled_hours", 4, "N"],
    ["predominant_delivery_mode", 1, "A"]],
  NAT00130: [["toid", 10, "A"], ["program_id", 10, "A"], ["client_id", 10, "A"], ["completed", 8, "D"], ["issued", 1, "A"]],
};
export const natRecordLength = (nat: string) => NAT_LAYOUTS[nat].reduce((n, [, len]) => n + len, 0);

/** Printable ASCII only: accents dropped (é -> e), anything else that is not printable becomes a space. */
const ascii = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7E]/g, " ");
const date = (v: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
  return m ? `${m[3]}${m[2]}${m[1]}` : "";
};

// AVETMISS-CONTACT-CHECKS (owner 2026-12-22, "check avetmiss validation"): NCVER's AVS rejects a telephone number with anything but digits
// (rule 4633) and an email without "@" (rule 4635). Telephone numbers go out as digits only, +61 written the Australian way (0...);
// Skyline also flags an email whose domain does not end in a real top-level domain (e.g. ".com1") and a mobile that is not 04 + 8 digits.
export function natPhone(v: unknown): string {
  const d = String(v ?? "").replace(/\D/g, "");
  return /^61[1-9]\d{8}$/.test(d) ? `0${d.slice(2)}` : d;
}
export const PHONE_FIELDS: Record<string, string[]> = { NAT00010: ["phone", "fax"], NAT00085: ["phone_home", "phone_work", "mobile"] };
const EMAIL_FIELDS: Record<string, string[]> = { NAT00010: ["email"], NAT00085: ["email", "alt_email"] };
const EMAIL_OK = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/;

export interface NatContactProblem { nat: string; key: string; problem: string }
/** Email and telephone values NCVER's validation (or a real reader) would reject, from the values the NAT files carry. */
export function natContactProblems(files: Record<string, Row[]>, extra: NatExtra): NatContactProblem[] {
  const out: NatContactProblem[] = [];
  for (const nat of Object.keys(PHONE_FIELDS)) {
    for (const raw of files[nat] ?? []) {
      const row = prepared(nat, raw, extra);
      const key = String(row.client_id ?? row.toid ?? "");
      for (const f of EMAIL_FIELDS[nat]) {
        const e = String(row[f] ?? "").trim();
        if (e && !EMAIL_OK.test(e)) out.push({ nat, key, problem: `${f === "email" ? "Email" : "Alternative email"} "${e}" is not a valid email address` });
      }
      for (const f of PHONE_FIELDS[nat]) {
        const p = natPhone(row[f]);
        if (!p) continue;
        if (p.length < 8 || p.length > 15) out.push({ nat, key, problem: `${f.replace("_", " ")} "${String(row[f])}" is not a valid telephone number` });
        else if (f === "mobile" && p.startsWith("04") && p.length !== 10) out.push({ nat, key, problem: `mobile "${String(row[f])}" is not an Australian mobile (04 and 8 digits)` });
      }
    }
  }
  return out;
}

/** The record values of one NAT file with the extra fields and the fixed values release 8.0 needs. */
function prepared(nat: string, row: Row, extra: NatExtra): Row {
  const c = extra.clients[String(row.client_id ?? "")] ?? {};
  switch (nat) {
    case "NAT00080": {
      const family = String(c.family ?? "").trim(), given = String(c.given ?? "").trim();
      // Name for encryption: family name, a comma and a space, then the given names.
      return { ...row, ...c, name_for_encryption: family && given ? `${family}, ${given}` : family || given || row.name };
    }
    case "NAT00085": return { ...row, ...c, email: c.email ?? row.email, mobile: c.mobile ?? row.phone };
    // rule-policy: technical avetmiss-nat-text 2026-12-07 owner (AVETMISS-NAT-TEXT): not a school-based or apprenticeship enrolment; VET in schools N; no configurable value.
    case "NAT00120": return { ...row, vet_in_schools: "N" };
    case "NAT00130": return { ...row, completed: row.completed ?? extra.completed[`${row.client_id}|${row.program_id}`] ?? null };
    default: return row;
  }
}

export interface NatText { name: string; text: string; records: number; cut: string[] }

/** One NAT file as fixed-width text; `cut` lists every value that was longer than its field. */
export function natText(nat: string, rows: Row[], extra: NatExtra): NatText {
  const layout = NAT_LAYOUTS[nat];
  const cut: string[] = [];
  const lines = rows.map((raw) => {
    const row = prepared(nat, raw, extra);
    return layout.map(([name, len, kind]) => {
      const v = PHONE_FIELDS[nat]?.includes(name) ? natPhone(row[name]) : row[name];
      if (v === null || v === undefined || v === "") return " ".repeat(len);
      if (kind === "D") return (date(v) || " ".repeat(8)).padEnd(len);
      if (kind === "N") {
        const n = String(Math.round(Number(v)));
        if (!/^\d+$/.test(n)) return " ".repeat(len);
        if (n.length > len) cut.push(`${nat} ${String(row.client_id ?? row.subject_id ?? row.program_id ?? "")} ${name}`.trim());
        return n.slice(-len).padStart(len, "0");
      }
      const s = ascii(String(v));
      if (s.length > len) cut.push(`${nat} ${String(row.client_id ?? row.subject_id ?? row.program_id ?? row.location_id ?? "")} ${name}`.trim());
      return s.slice(0, len).padEnd(len);
    }).join("");
  });
  return { name: `${nat}.txt`, text: lines.map((l) => `${l}\r\n`).join(""), records: rows.length, cut };
}
