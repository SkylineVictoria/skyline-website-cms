// Demo organisations for the BRANCH only (never a migration, never the live project):
//   node scripts/multi-tenant/seed-demo.mjs --dry   everything in one transaction, rolled back
//   node scripts/multi-tenant/seed-demo.mjs         makes what is missing; run it as often as you like
// Two made-up RTOs with their own courses, staff, agents, students and applications, local web addresses for them and for SLIT, and test logins.
// No email is sent. The logins are written to skyline-multi-tenant-logins.txt in the user folder, outside every repository.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const REF = "aomupykvwxstqpzsumgl", SYSTEM_ID = "7721814161810208152", URL_ = `https://${REF}.supabase.co`;
const dry = process.argv.includes("--dry"), FILE = join(homedir(), "skyline-multi-tenant-logins.txt");
const cli = (args) => { try { return execFileSync("npx", ["supabase", ...args], { encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }); } catch (e) { return `${e.stdout ?? ""}${e.stderr ?? ""}`; } };
const dir = mkdtempSync(join(tmpdir(), "skyline-seed-"));
function sql(text, readOnly = false) {
  const file = join(dir, "seed.sql"); writeFileSync(file, text);
  const out = cli(["db", "query", `--remote=${REF}`, "--output-format", "json", readOnly ? "--read-only" : "--yes", "--file", `"${file}"`]);
  if (/"_tag":\s*"Error"/.test(out)) { console.error(out.replace(/\\+n/g, "\n").replace(/\\+"/g, '"').slice(0, 1800)); process.exit(1); }
  return out;
}
const prove = () => { if (!sql("select system_identifier::text s from pg_control_system()", true).includes(SYSTEM_ID)) { console.error("REFUSED: the target is not proven to be the BRANCH"); process.exit(9); } };
const q = (v) => v === null || v === undefined ? "null" : `'${String(typeof v === "object" ? JSON.stringify(v) : v).replace(/'/g, "''")}'`;
const uid = (name) => { const h = createHash("md5").update(`skyline-demo:${name}`).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const mail = (who) => `zz.demo.${who}@blackhole.postmarkapp.com`;
const picture = (letter, back, front) => "data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="64" viewBox="0 0 240 64"><rect width="64" height="64" rx="14" fill="${back}"/><circle cx="46" cy="18" r="8" fill="${front}"/><text x="28" y="45" font-family="Arial" font-size="34" font-weight="700" text-anchor="middle" fill="#fff">${letter[0]}</text><text x="76" y="41" font-family="Arial" font-size="26" font-weight="700" fill="${back}">${letter}</text></svg>`).toString("base64");

const unit = (code, name, type = "core") => ({ code, name, type });
const RTOS = [{
  key: "harbour", lat: -32.9267, lng: 151.7789, host: "harbour.localhost", name: "Harbour Skills Institute (demo)", short: "Harbour", prefix: "HBR", rto: "99901", cricos: "09991X", state: "NSW", timezone: "Australia/Sydney", suburb: "Newcastle", postcode: "2300",
  address: "12 Wharf Road, Newcastle NSW 2300", phone: "02 5550 1200", primary: "#0f766e", accent: "#f59e0b", fee: 1290000,
  courses: [
    { code: "SIT40521", name: "Certificate IV in Kitchen Management", level: "Certificate IV", foe: "1101", job: "351311", weeks: 78, units: [unit("SITXFSA005", "Use hygienic practices for food safety"), unit("SITHCCC027", "Prepare dishes using basic methods of cookery"), unit("SITHKOP013", "Plan cooking operations"), unit("SITXWHS007", "Implement and monitor work health and safety practices"), unit("SITXHRM008", "Roster staff"), unit("SITXFIN009", "Manage finances within a budget")] },
    { code: "CHC33021", name: "Certificate III in Individual Support", level: "Certificate III", foe: "0905", job: "423111", weeks: 52, units: [unit("CHCCCS031", "Provide individualised support"), unit("CHCCCS038", "Facilitate the empowerment of people receiving support"), unit("CHCCCS040", "Support independence and wellbeing"), unit("CHCCOM005", "Communicate and work in health or community services"), unit("CHCDIV001", "Work with diverse people"), unit("HLTWHS002", "Follow safe work practices for direct client care")] }],
  people: { admin: ["Harper", "Quinn"], trainer: ["Tao", "Rivers"], agent: ["Ines", "Marlow"], student: ["Noor", "Ellery"] }, agency: "Blue Gum Pathways (demo)", others: [["Kit", "Lindqvist"], ["Ari", "Boateng"]],
}, {
  key: "outback", lat: -30.7489, lng: 121.4660, host: "outback.localhost", name: "Outback Trades College (demo)", short: "Outback", prefix: "OBT", rto: "99902", cricos: "09992W", state: "WA", timezone: "Australia/Perth", suburb: "Kalgoorlie", postcode: "6430",
  address: "88 Hannan Street, Kalgoorlie WA 6430", phone: "08 5550 8800", primary: "#9a3412", accent: "#1d4ed8", fee: 1680000,
  courses: [
    { code: "MEM30319", name: "Certificate III in Engineering - Fabrication Trade", level: "Certificate III", foe: "0301", job: "322311", weeks: 104, units: [unit("MEM13015", "Work safely and effectively in manufacturing and engineering"), unit("MEM18001", "Use hand tools"), unit("MEM18002", "Use power tools/hand held operations"), unit("MEM12023", "Perform engineering measurements"), unit("MEM09002", "Interpret technical drawing"), unit("MEM05012", "Perform routine manual metal arc welding", "elective")] },
    { code: "CPC30220", name: "Certificate III in Carpentry", level: "Certificate III", foe: "0403", job: "331212", weeks: 104, units: [unit("CPCCWHS2001", "Apply WHS requirements, policies and procedures in the construction industry"), unit("CPCCCA2002", "Use carpentry tools and equipment"), unit("CPCCCA2011", "Handle carpentry materials"), unit("CPCCOM1015", "Carry out measurements and calculations"), unit("CPCCCA3003", "Install flooring systems"), unit("CPCCCA3004", "Construct and erect wall frames")] }],
  people: { admin: ["Wren", "Castellan"], trainer: ["Bodie", "Marsh"], agent: ["Sol", "Verhoeven"], student: ["Remy", "Okafor"] }, agency: "Red Earth Student Services (demo)", others: [["Jules", "Tanaka"], ["Sasha", "Petrov"]],
}];

prove();
// ---------- 1. sign-ins (Auth Admin API, confirmed, no email) ----------
const LOGINS = [
  { key: "slit.admin", who: "SLIT Admin (also Admin of Harbour: use the organisation switcher)", host: "slit.localhost", name: "ZZ Demo SLIT Admin" },
  { key: "platform", who: "Platform administrator (http://slit.localhost:3001/platform)", host: "slit.localhost", name: "ZZ Demo Platform" },
  ...RTOS.flatMap((r) => Object.entries(r.people).map(([role, [first, last]]) => ({ key: `${r.key}.${role}`, who: `${r.short} ${role}`, host: r.host, name: `${first} ${last}` }))),
];
const kept = {}; if (existsSync(FILE)) for (const m of readFileSync(FILE, "utf8").matchAll(/^(\S+@\S+)\s+(\S+)\s*$/gm)) kept[m[1]] = m[2];
if (dry) for (const l of LOGINS) l.id = uid(`login:${l.key}`);
else {
  const keys = JSON.parse(cli(["projects", "api-keys", "--project-ref", REF, "--output", "json"]).replace(/^[^[{]*/, "")), list = Array.isArray(keys) ? keys : keys.keys ?? [];
  const key = list.find((k) => k.name === "service_role")?.api_key;
  if (!key || JSON.parse(Buffer.from(key.split(".")[1], "base64url")).ref !== REF) { console.error("REFUSED: the key is not the BRANCH's"); process.exit(9); }
  const api = async (method, path, body) => { const r = await fetch(`${URL_}/auth/v1/admin/${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${method} ${path.split("?")[0]}: ${r.status} ${j.msg ?? ""}`); return j; };
  const known = Object.fromEntries((await api("GET", "users?per_page=1000")).users.map((u) => [u.email, u.id]));
  for (const l of LOGINS) {
    const email = mail(l.key), password = kept[email] ?? `Demo-${randomBytes(9).toString("base64url")}`;
    l.id = known[email] ?? (await api("POST", "users", { id: uid(`login:${l.key}`), email, password, email_confirm: true, user_metadata: { name: l.name } })).id;
    if (known[email] && !kept[email]) await api("PUT", `users/${l.id}`, { password });
    kept[email] = password;
  }
  writeFileSync(FILE, ["Skyline test logins: BRANCH only, made-up people. Start the website with: npm run dev", "", ...LOGINS.flatMap((l) => [`${l.who}: http://${l.host}:3001/login`, `${mail(l.key)}  ${kept[mail(l.key)]}`, ""])].join("\n"));
}
const login = (k) => LOGINS.find((l) => l.key === k);

// ---------- 2. the records ----------
const out = ["begin;", "set local statement_timeout = '110s';", "do $seed$ declare v_slit uuid; begin", "select id into v_slit from public.tenants where is_founding;"];
if (dry) for (const l of LOGINS) out.push(`insert into auth.users(id, email, aud, role, instance_id, email_confirmed_at) values (${q(l.id)}, ${q(mail(l.key))}, 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now()) on conflict do nothing;`);
const as = (id) => out.push(`perform set_config('app.tenant_id', ${id}, true);`);
as("v_slit::text");
out.push(`insert into public.tenant_domains(hostname, tenant_id, verified_at, verification_evidence) values ('slit.localhost', v_slit, now(), 'This computer (demo seed)'), ('localhost', v_slit, now(), 'This computer (demo seed)') on conflict (hostname) do nothing;`);
out.push(`insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values ('zz-demo-slit-admin', 'ZZ Demo SLIT Admin', ${q(mail("slit.admin"))}, 'Admin', 'Active', ${q(login("slit.admin").id)}, false) on conflict (id) do nothing;`, `update public.cms_users set rto_manager = true where id = 'zz-demo-slit-admin' and not rto_manager;`);
out.push(`insert into public.platform_admins(auth_user_id, active) values (${q(login("platform").id)}, true) on conflict do nothing;`);
for (const r of RTOS) {
  const id = uid(`rto:${r.key}`), k = (n) => uid(`${r.key}:${n}`), P = login("platform").id, who = (role) => ({ id: login(`${r.key}.${role}`).id, email: mail(`${r.key}.${role}`), first: r.people[role][0], last: r.people[role][1], name: r.people[role].join(" ") });
  const [admin, trainer, agent, student] = ["admin", "trainer", "agent", "student"].map(who);
  out.push(`perform set_config('app.tenant_id', '', true); perform set_config('request.jwt.claims', ${q({ sub: P, role: "authenticated", aal: "aal2" })}, true); perform set_config('request.headers', '{"x-tenant-domain":"slit.localhost"}', true);`);
  out.push(`declare j jsonb; begin j := public.platform_rto_create(${q({ id, name: r.name, shortName: r.short, legalName: `${r.name} Pty Ltd`, prefix: r.prefix, host: r.host, hostEvidence: "This computer (demo seed)", rto: r.rto, cricos: r.cricos, state: r.state, timezone: r.timezone, email: `info@${r.key}.example`, emailDomain: `${r.key}.example`, phone: r.phone, address: r.address, suburb: r.suburb, postcode: r.postcode, primary: r.primary, accent: r.accent, logo: picture(r.short, r.primary, r.accent), demo: true, trialLabel: "Demo" })}::jsonb); if not (j->>'ok')::boolean then raise exception 'seed: %', j; end if; end;`);
  out.push(`perform set_config('request.headers', '', true); perform set_config('request.jwt.claims', '', true);`); as(q(id));
  // staff
  out.push(`insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password) values (${q(`zz-demo-${r.key}-admin`)}, ${q(admin.name)}, ${q(admin.email)}, 'Admin', 'Active', ${q(admin.id)}, false) on conflict (id) do nothing;`);
  if (r.key === "harbour") out.push(`insert into public.tenant_memberships(tenant_id, auth_user_id, role, active) values (${q(id)}, ${q(login("slit.admin").id)}, 'tenant_admin', true) on conflict do nothing;`);
  for (const [n, p, auth] of [["trainer", trainer, trainer.id], ["admin", admin, admin.id]]) out.push(`insert into hr.staff_profiles(id, auth_user_id, first_name, last_name, email, status, address_suburb, address_state) values (${q(k(`staff:${n}`))}, ${q(auth)}, ${q(p.first)}, ${q(p.last)}, ${q(p.email)}, 'active', ${q(r.suburb)}, ${q(r.state)}) on conflict (id) do nothing;`,
    `insert into hr.employment(profile_id, job_title, department, employment_type, joining_date) values (${q(k(`staff:${n}`))}, ${q(n === "trainer" ? "Trainer and assessor" : "Operations manager")}, ${q(n === "trainer" ? "Training" : "Administration")}, 'full_time', current_date - 200) on conflict (profile_id) do nothing;`,
    `if not exists (select 1 from hr.staff_roles where profile_id = ${q(k(`staff:${n}`))}) then insert into hr.staff_roles(profile_id, role, granted_by, role_type) values (${q(k(`staff:${n}`))}, ${q(n)}, ${q(admin.id)}, ${q(n)}); end if;`);
  // student numbers with the organisation's own letters (the first demo students were made before 20261231200000)
  out.push(`perform set_config('skyline.allow_student_number_change', 'on', true); update public.enrollment_students set student_number = ${q(r.prefix)} || lpad(right(student_number, 7), 7, '0') where tenant_id = ${q(id)} and student_number like 'SK%'; perform set_config('skyline.allow_student_number_change', '', true);`);
  // the office on the map (a made-up spot in the town) and the pay periods, which no timer makes on the BRANCH
  out.push(`insert into hr.att_rules(scope, scope_id, starts_on, rules) select x.scope, x.scope_id, x.starts_on, x.rules || jsonb_build_object('lat', ${r.lat}, 'lng', ${r.lng}, 'radius', 150) from hr.att_rules x where x.scope = 'division' and x.tenant_id = ${q(id)} and not x.rules ? 'lat' and not exists (select 1 from hr.att_rules n where n.scope_id = x.scope_id and n.id > x.id);`,
    `perform hr.pay_periods_generate(s.id) from hr.pay_schedules s where s.tenant_id = ${q(id)} and not exists (select 1 from hr.pay_periods y where y.schedule_id = s.id);`);
  // places
  out.push(`insert into public.locations(id, name, address, kind, suburb, postcode, state_code, avetmiss_location_id) values (${q(k("location"))}, ${q(`${r.suburb} campus`)}, ${q(r.address)}, 'theory', ${q(r.suburb)}, ${q(r.postcode)}, ${q(r.state === "NSW" ? "01" : "05")}, ${q(`${r.prefix}01`)}) on conflict (id) do nothing;`,
    `insert into public.classrooms(id, name, capacity, location_id) values (${q(k("room1"))}, 'Room 1', 24, ${q(k("location"))}), (${q(k("room2"))}, 'Workshop', 16, ${q(k("location"))}) on conflict (id) do nothing;`);
  // courses
  r.courses.forEach((c, n) => {
    const cid = `course-demo-${c.code.toLowerCase()}-${r.key}`;
    out.push(`insert into public.cms_courses(id, slug, code, name, category, mode, duration, status, short_description, full_description, entry_requirements, fees, display_order, tga_qualification_level, tga_field_of_education_code, tga_anzsco_code) values (${q(cid)}, ${q(c.code.toLowerCase())}, ${q(c.code)}, ${q(c.name)}, ${q(c.level)}, 'Face to Face', ${q(`${c.weeks} weeks`)}, 'Published', ${q(`${c.name} at ${r.short}.`)}, ${q(`This demo course shows how ${r.short} presents ${c.name}.`)}, 'Be 18 or over. English at IELTS 5.5 or the same level.', ${q(`AUD ${(r.fee / 100).toLocaleString("en-AU")}`)}, ${n + 1}, ${q(c.level)}, ${q(c.foe)}, ${q(c.job)}) on conflict (id) do nothing;`);
    c.units.forEach((u, i) => out.push(`insert into public.cms_course_units(id, course_id, code, name, category, sort, unit_type, nominal_hours, slit_hours, theory_hours, practical_hours, assessment_hours, default_weeks, duration_weeks, field_of_education_code, vet_flag) values (${q(`unit-demo-${u.code.toLowerCase()}-${r.key}`)}, ${q(cid)}, ${q(u.code)}, ${q(u.name)}, ${q(u.type === "core" ? "Core" : "Elective")}, ${i + 1}, ${q(u.type)}, 40, 40, 16, 16, 8, 2, 2, ${q(`${c.foe}99`)}, true) on conflict (id) do nothing;`));
    out.push(`insert into public.course_location_links(course_id, location_id, use_for, is_main, source) values (${q(cid)}, ${q(k("location"))}, 'theory', true, 'manual') on conflict do nothing;`,
      `insert into public.course_default_rooms(course_id, room_id, is_main, source, use_for) values (${q(cid)}, ${q(k("room1"))}, true, 'manual', 'theory'), (${q(cid)}, ${q(k("room2"))}, false, 'manual', 'practical') on conflict do nothing;`,
      `if not exists (select 1 from public.course_fee_items where course_id = ${q(cid)}) then insert into public.course_fee_items(course_id, item_type, label, amount_cents, sort, included_in_total, refundable) values (${q(cid)}, 'tuition', 'Tuition fee', ${r.fee}, 1, true, true), (${q(cid)}, 'material', 'Material fee', 65000, 2, true, false), (${q(cid)}, 'application', 'Application fee', 25000, 3, true, false); end if;`,
      `insert into public.course_intakes(id, course_id, start_date, label) values (${q(k(`intake:${c.code}`))}, ${q(cid)}, (date_trunc('month', current_date) + interval '2 months')::date, ${q(`${c.code} next intake`)}) on conflict (id) do nothing;`);
  });
  // a course is open once it has its units, fees and an intake
  out.push(`update public.cms_courses set status = 'Published', featured = true where id in (${r.courses.map((c) => q(`course-demo-${c.code.toLowerCase()}-${r.key}`)).join(", ")}) and status <> 'Published';`);
  // the agency, its consultant, the students and their applications
  out.push(`insert into public.agencies(id, name, code, country, business_email, status) values (${q(k("agency"))}, ${q(r.agency)}, ${q(`${r.prefix}AG1`)}, 'Australia', ${q(`office@${r.key}-agency.example`)}, 'Active') on conflict (id) do nothing;`,
    `if not exists (select 1 from public.business_documents where business_id = ${q(k("agency"))}) then insert into public.business_documents(business_id, kind, file_name, storage_path) values (${q(k("agency"))}, 'agent_agreement', 'demo-agreement.pdf', ${q(`demo/${r.key}/agreement.pdf`)}); end if;`);
  for (const [n, p, role] of [["agent", agent, "agency_admin"], ["student", student, "student"]]) out.push(`insert into public.portal_profiles(id, auth_user_id, full_name, email) values (${q(k(`profile:${n}`))}, ${q(p.id)}, ${q(p.name)}, ${q(p.email)}) on conflict (id) do nothing;`,
    n === "agent" ? `insert into public.agency_memberships(id, user_id, agency_id, role, status) values (${q(k(`member:${n}`))}, ${q(k(`profile:${n}`))}, ${q(k("agency"))}, ${q(role)}, 'Active') on conflict (id) do nothing; if not exists (select 1 from public.agents where profile_id = ${q(k("profile:agent"))}) then insert into public.agents(business_id, profile_id, full_name, email, role, status) values (${q(k("agency"))}, ${q(k("profile:agent"))}, ${q(p.name)}, ${q(p.email)}, 'agency_admin', 'Active'); end if;` : "null;");
  [[student.first, student.last, student.email], ...r.others.map(([a, b]) => [a, b, mail(`${r.key}.${a.toLowerCase()}`)])].forEach(([first, last, email], n) => {
    const c = r.courses[n % 2], cid = `course-demo-${c.code.toLowerCase()}-${r.key}`;
    out.push(`insert into public.enrollment_students(id, agency_id, full_name, email, date_of_birth, status, residency_status, details) values (${q(k(`student:${n}`))}, ${q(k("agency"))}, ${q(`${first} ${last}`)}, ${q(email)}, '1999-04-1${n}', 'Active', 'international', ${q({ first_name: first, last_name: last, email, date_of_birth: `1999-04-1${n}`, residency_status: "international" })}) on conflict (id) do nothing;`,
      `if not exists (select 1 from public.enrollment_applications where id = ${q(k(`application:${n}`))}) then insert into public.enrollment_applications(id, agency_id, assigned_agent_id, student_id, status, student_name, student_email, data) values (${q(k(`application:${n}`))}, ${q(k("agency"))}, ${q(k("profile:agent"))}, ${q(k(`student:${n}`))}, 'draft', ${q(`${first} ${last}`)}, ${q(email)}, ${q({ values: { first_name: first, last_name: last, email, residency_status: "international" } })});`,
      `insert into public.enrollment_application_courses(application_id, course_id, course_code, course_title) values (${q(k(`application:${n}`))}, ${q(cid)}, ${q(c.code)}, ${q(c.name)}); end if;`);
  });
  out.push(`insert into public.agency_memberships(id, user_id, agency_id, role, status, student_id) values (${q(k("member:student"))}, ${q(k("profile:student"))}, ${q(k("agency"))}, 'student', 'Active', ${q(k("student:0"))}) on conflict (id) do nothing;`);
}
out.push("end $seed$;", dry ? "set constraints all immediate; rollback;" : "commit;", `select ${dry ? "'dry run fine'" : `(select string_agg(t.short_name || ': ' || (select count(*) from public.enrollment_students s where s.tenant_id = t.id) || ' students, ' || (select count(*) from public.cms_courses c where c.tenant_id = t.id) || ' courses', '; ') from public.tenants t)`} as result;`);
prove();
console.log(/"result":\s*"([^"]*)"/.exec(sql(out.join("\n")))?.[1] ?? "done"); if (!dry) console.log(`Logins: ${FILE}`);
rmSync(dir, { recursive: true, force: true });
