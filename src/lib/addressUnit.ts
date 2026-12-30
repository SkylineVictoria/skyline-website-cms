/** HR-SCREENS-FINISH (owner 2026-12-30): the address service writes a unit before the number without a comma ("Unit 801 200 Spencer St"); here it goes to its own line. */
export function withUnit<T extends { line: string; line2: string }>(pick: T): T {
  const m = pick.line2 ? null : /^((?:(?:unit|flat|apartment|apt|suite|shop|office|level|floor|villa|townhouse|studio|room)\s+[a-z]?\d+[a-z]?,?\s+)+)(\d+[a-z]?(?:-\d+[a-z]?)?\s+\S*[a-z].*)$/i.exec(pick.line);
  return m ? { ...pick, line2: m[1].trim().replace(/,$/, ""), line: m[2] } : pick;
}
