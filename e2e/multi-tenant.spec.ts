import { expect, test, type Page } from "@playwright/test";
import { E2E_PORT } from "./env";
import { PASSWORD, authLanding, choose, createAdmin, createAuthUser, latestLink, person, selectOf, signInAsAdmin, signInThroughTheForm, sql, words } from "./support";

/** MULTI-TENANT: the platform area and what an organisation sees of it. Every organisation here is made up and has its own *.localhost address. */
const at = (host: string, path = "/") => `http://${host}:${E2E_PORT}${path}`;
const signInAt = async (page: Page, host: string, email: string) => {
  await page.goto(at(host, "/login"));
  await page.getByRole("tab", { name: "Sign in" }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: /^sign in$/i }).last().click();
};

/** The made-up organisations go away again (lab only): the other tests look their records up without naming an organisation. */
const tidy = () => sql(`begin; set local session_replication_role = replica;
  create temp table zz_gone on commit drop as select id from public.tenants where not is_founding and name ~ '^ZZ (College|Second) ';
  do $tidy$ declare r record; begin
    for r in select a.attrelid::regclass t, a.attname c from pg_attribute a join pg_class c on c.oid = a.attrelid and c.relkind in ('r', 'p') and not c.relispartition
      where a.attname in ('tenant_id', 'rto_id') and not a.attisdropped and a.atttypid = 'uuid'::regtype and c.relnamespace::regnamespace::text in ('public', 'hr', 'tenancy', 'skyline_private') loop
      execute format('delete from %s where %I in (select id from zz_gone)', r.t, r.c);
    end loop; end $tidy$;
  delete from public.tenants where id in (select id from zz_gone); commit;`);
test.beforeAll(tidy); test.afterAll(tidy);

test("PLATFORM: an organisation is set up, its first administrator signs in, a part goes off and on, it is suspended and comes back, and somebody at two organisations changes over", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const tag = Date.now().toString(36).slice(-5), name = `ZZ College ${tag}`, host = `zz-${tag}.localhost`, second = { name: `ZZ Second ${tag}`, host: `zz2-${tag}.localhost` };
  const boss = person("platform"), first = person("rto-admin");
  sql(`insert into public.platform_admins(auth_user_id, active) values ('${await createAuthUser(boss.email)}', true)`);

  // Somebody else is refused in the platform area.
  const outsider = await createAdmin("not-platform");
  { const context = await browser.newContext(), other = await context.newPage();
    await signInAt(other, "127.0.0.1", outsider.email); await other.waitForTimeout(1500);
    await other.goto(at("127.0.0.1", "/platform"));
    await expect(other.getByRole("heading", { name: "This area is for platform administrators" })).toBeVisible({ timeout: 30_000 }); await context.close(); }

  // 1. A new organisation in six steps; a wrong answer keeps the step open.
  await signInThroughTheForm(page, boss.email); await page.waitForTimeout(1500);
  await page.goto("/platform");
  await expect(page.getByRole("heading", { name: "Organisations", exact: true })).toBeVisible({ timeout: 30_000 });
  const make = async (rto: { name: string; host: string }, letters: string, admin: string) => {
    await page.getByRole("button", { name: "New organisation" }).click();
    const drawer = page.getByTestId("new-rto"), next = drawer.getByRole("button", { name: "Next" });
    await next.click();
    await expect(drawer.getByRole("alert").first()).toBeVisible();  // nothing filled in yet
    await drawer.locator("#rto-name").fill(rto.name); await drawer.locator("#rto-shortName").fill(rto.name.replace("College ", "").replace("Second ", "S")); await drawer.locator("#rto-rto").fill(String(40000 + Math.floor(Math.random() * 9999)));
    await next.click();
    await choose(drawer.locator("#rto-state"), "WA"); await drawer.locator("#rto-email").fill(`office@${tag}.invalid`);
    await expect(selectOf(drawer.locator("#rto-timezone"))).toHaveValue("Australia/Perth");
    await next.click();
    await drawer.locator("#rto-host").fill("127.0.0.1"); await drawer.locator("#rto-hostEvidence").fill("Lab"); await drawer.locator("#rto-prefix").fill(letters);
    await next.click();
    await expect(drawer.getByRole("alert").first()).toBeVisible();  // another organisation's address is refused
    await drawer.locator("#rto-host").fill(rto.host); await next.click();
    await expect(drawer.getByRole("heading", { name: "Look" })).toBeVisible(); await next.click();
    await expect(drawer.getByRole("heading", { name: "Parts" })).toBeVisible(); await next.click();
    await drawer.locator("#rto-adminName").fill("Zed Admin"); await drawer.locator("#rto-adminEmail").fill(admin);
    await drawer.getByRole("button", { name: "Create organisation" }).click();
    await expect(drawer.getByText(`${rto.name} is ready`)).toBeVisible({ timeout: 60_000 });
    const words = await drawer.getByRole("status").innerText();
    await drawer.getByRole("button", { name: "Open it" }).click();
    return words;
  };
  const letters = `Z${tag.replace(/[^a-z]/g, "").toUpperCase()}XQ`.slice(0, 6);
  const words = await make({ name, host }, letters, first.email);
  expect(sql(`select status || '|' || number_prefix from public.tenants where name = '${name}'`)).toBe(`active|${letters}`);

  // 2. The first administrator chooses a password and works in an empty organisation of their own.
  const office = await (await browser.newContext()).newPage();
  const link = words.match(/https?:\/\/\S+\/auth\/v1\/verify\S*/)?.[0] ?? await latestLink(first.email);
  // the lab's sign-in service only knows its own address and drops the page; the hosted one lists each organisation's address (CUTOVER_AND_ROLLBACK.md)
  await office.goto(at(host, `/admin/set-password${new URL(await authLanding(link, at(host, ""))).hash}`));
  await expect(office.getByRole("heading", { name: /^Set (a new|your) password$/ })).toBeVisible({ timeout: 30_000 });
  await office.locator('input[type="password"]').nth(0).fill(PASSWORD); await office.locator('input[type="password"]').nth(1).fill(PASSWORD);
  await office.locator('form button[type="submit"]').click();
  await expect(office).toHaveURL(new RegExp(`${host}:${E2E_PORT}/admin$`), { timeout: 30_000 });  // straight in with the new password
  await office.goto(at(host, "/admin/students"));
  await expect(office.getByRole("main")).not.toContainText(/\bSLIT\b|Skyline Institute/);
  await expect(office.getByTestId("student-row")).toHaveCount(0);
  await office.goto(at(host, "/admin/communication"));
  await expect(office.getByRole("heading", { name: "Communication hub is switched off" })).toHaveCount(0);
  // They have no way into the platform area, nor into another organisation.
  await office.goto(at(host, "/platform"));
  await expect(office.getByRole("heading", { name: "This area is for platform administrators" })).toBeVisible({ timeout: 30_000 });

  // 3. A part switched off closes for them; switched on, it is back.
  const drawer = page.getByTestId("rto-drawer"), part = drawer.getByRole("switch", { name: "Communication hub" });
  await drawer.getByRole("tab", { name: "Parts" }).or(drawer.getByRole("button", { name: "Parts" })).first().click();
  await part.click(); await expect(drawer.getByText("Communication hub is off.")).toBeVisible({ timeout: 30_000 });
  await office.goto(at(host, "/admin/communication"));
  await expect(office.getByRole("heading", { name: "Communication hub is switched off" })).toBeVisible({ timeout: 30_000 });
  await part.click(); await expect(drawer.getByText("Communication hub is on.")).toBeVisible({ timeout: 30_000 });
  await office.goto(at(host, "/admin/communication"));
  await expect(office.getByRole("main").first()).toBeVisible({ timeout: 30_000 });
  await expect(office.getByRole("heading", { name: "Communication hub is switched off" })).toHaveCount(0);

  // 4. Suspended: closed for everybody at once, nothing deleted; switched on again, it is as it was.
  await drawer.getByRole("tab", { name: "Details" }).or(drawer.getByRole("button", { name: "Details" })).first().click();
  await expect(drawer.getByRole("button", { name: "Suspend" })).toBeDisabled();  // a reason first
  await drawer.locator("#rto-why").fill("Lab check"); await drawer.getByRole("button", { name: "Suspend" }).click();
  await expect(drawer.getByText("Suspended.")).toBeVisible({ timeout: 30_000 });
  await office.goto(at(host, "/admin/students"));
  await expect(office.getByRole("navigation")).toHaveCount(0, { timeout: 30_000 });
  await expect(office.locator("body")).not.toContainText(/\bSLIT\b|Skyline Institute/);
  await drawer.locator("#rto-why").fill("Lab check over"); await drawer.getByRole("button", { name: "Switch on" }).click();
  await expect(drawer.getByText("Switched on again.")).toBeVisible({ timeout: 30_000 });
  await signInAt(office, host, first.email).catch(() => undefined);
  await office.goto(at(host, "/admin/students"));
  await expect(office.getByRole("navigation").first()).toBeVisible({ timeout: 30_000 });
  await drawer.getByRole("tab", { name: "Audit log" }).or(drawer.getByRole("button", { name: "Audit log" })).first().click();
  for (const said of ["Organisation created", "Suspended", "Switched on again", "Part switched off", "Part switched on"]) await expect(drawer.getByText(said, { exact: true }).first()).toBeVisible();

  // 5. The same person looks after a second organisation: one sign-in, and the menu opens the other one without a password.
  await page.goto("/platform");
  const joined = await make(second, `${letters.slice(0, 4)}B`, first.email);
  expect(joined).toContain("already signs in to Skyline");
  await office.goto(at(host, "/admin"));
  await office.getByRole("button", { name: /Zed Admin/ }).first().click();
  await office.getByTestId("organisation-switcher").getByRole("button", { name: second.name }).click();
  await expect(office).toHaveURL(new RegExp(`${second.host}:${E2E_PORT}/admin`), { timeout: 60_000 });
  await expect(office.getByRole("navigation").first()).toBeVisible({ timeout: 30_000 });
});

test("SLOW-START: while the CMS is still loading, the screen already says this organisation's name and never another's", async ({ page }) => {
  const admin = await createAdmin("slow-start"), own = words("SLIT");
  await signInAsAdmin(page, admin.email);
  let release = () => {}; const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/rest/v1/rpc/cms_admin_snapshot*", async (route) => { await held; await route.continue(); });
  await page.goto("/admin/settings/attendance");
  await expect(page.locator(".admin-nav-name").first()).toBeVisible({ timeout: 60_000 });
  if (own !== "SLIT") {
    await expect(page.locator(".admin-nav-name").first()).toContainText(own);
    expect(await page.locator("body").innerText()).not.toMatch(/skyline|slit/i);
  } else await expect(page.locator(".admin-nav-name").first()).toContainText("Skyline");
  release();
  await expect(page.getByTestId("attendance-settings")).toBeVisible({ timeout: 60_000 });
});
