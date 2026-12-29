// FORM-SIGNATURE (owner 2026-12-29): the statements of a form's declaration, one per line, as the person reads them above their signature.
// Shared by Document Studio's previews and the workspace, so both show the same lines.
// rule-policy: technical form-wording-shown 2026-12-29 owner (FORM-WORDING-SHOWN): the workspace shows a form as Document Studio previews it: wording, questions, policies, then the declaration and signature (fixed rule FORM-WORDING-SHOWN); display only.
export const declarationText = (t: string) => t.split(/\n+|\s+-\s+/).map((l) => l.replace(/^(##\s*|-\s*)/, "").trim()).filter((l) => l && !/^declaration$/i.test(l)).join("\n");
