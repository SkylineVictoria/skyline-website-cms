import { expect, test } from "@playwright/test";
import { createAdmin, signedInClient, signInThroughTheForm, sql } from "./support";

// All fixtures are in the isolated local Supabase lab. The only AI response is a
// deterministic browser interception; no real provider, account or budget is used.
test("Articles: review AI draft, schedule, cancel, publish and reuse in Social", async ({ page }) => {
  test.setTimeout(180_000);
  sql("update public.cms_site_texts set value = '' where key = 'cookie.text'; update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', 'false'::jsonb) where v.state = 'published' and v.rule_id = (select id from public.business_rules where identifier = 'website.blog_timer_enabled' and scope_key = '')");
  sql("insert into public.cms_settings(id, name, short_name, phone, email, admissions_email, address, rto, cricos) values (1, 'ZZ Test College', 'ZZ', '03 0000 0000', 'zz@blackhole.postmarkapp.com', 'zza@blackhole.postmarkapp.com', '1 Test Street, Melbourne VIC 3000', '00000', '00000X') on conflict (id) do nothing");
  const admin = await createAdmin("article-social");
  const client = await signedInClient(admin.email);
  const switched = await client.rpc("social_switch", { p_on: true });
  expect(switched.error, switched.error?.message).toBeNull();
  expect(switched.data.on).toBe(true);
  const slug = "zz-ai-blog-" + Date.now();
  const title = "ZZ AI article " + slug;
  const draft = {
    title, slug, seoTitle: "ZZ reviewed SEO title", seoDescription: "A synthetic summary for vocational study.",
    keywords: ["study"], intro: "Prepare a plan for your studies.", sections: [{ heading: "Study tips", paragraphs: ["Choose a quiet study space."] }],
    links: [], topics: ["Study planner"], captions: ["Plan your week", "Keep notes", "Review your lessons", "Organise your study space", "Read our study tips"],
  };
  await page.route("**/functions/v1/social-maker*", async route => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": route.request().headers()["access-control-request-headers"] || "authorization, apikey, content-type, x-client-info" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const request = route.request().postDataJSON();
    expect(request.action).toBe("blog");
    return route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify({ draft, links: [] }) });
  });
  await signInThroughTheForm(page, admin.email);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto("/admin/website?tab=articles");
  await page.getByTestId("article-new").click();
  const studio = page.getByTestId("blog-studio");
  await studio.getByLabel("Article brief").fill("Study tips");
  const generated = page.waitForResponse(r => r.url().includes("/functions/v1/social-maker") && r.request().method() === "POST");
  await studio.getByRole("button", { name: "Generate article & SEO" }).click();
  expect((await generated).status()).toBe(200);
  await expect(studio.getByRole("button", { name: "Use as editable draft" }), await studio.innerText()).toBeVisible();
  await studio.getByRole("button", { name: "Use as editable draft" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(title);
  await expect(page.getByTestId("article-body")).toHaveValue(/## Study tips/);
  await expect(page.getByLabel("SEO title", { exact: true })).toHaveValue(draft.seoTitle);
  await studio.getByRole("button", { name: "Preview article" }).click();
  await expect(studio.getByRole("heading", { name: title })).toBeVisible();
  await page.getByTestId("article-save").click();
  await expect(page.getByTestId("article-" + slug)).toContainText("Draft");
  await page.getByTestId("article-edit-" + slug).click();
  const schedule = studio.getByRole("button", { name: "Approve & schedule" });
  await studio.locator('input[type="date"]').fill(new Date(Date.now() + 3 * 86400000).toISOString().slice(0,10));
  await expect(schedule).toBeDisabled();
  await studio.getByRole("checkbox").check();
  await schedule.click();
  await expect(studio.getByRole("status").filter({ hasText: "Enable Blog scheduled publishing" })).toBeVisible();
  sql("update public.business_rule_versions v set definition = jsonb_set(v.definition, '{value}', 'true'::jsonb) where v.state = 'published' and v.rule_id = (select id from public.business_rules where identifier = 'website.blog_timer_enabled' and scope_key = '')");
  await schedule.click();
  await expect(studio.getByText("Publication scheduled.")).toBeVisible();
  await expect(studio.getByRole("button", { name: "Cancel schedule" })).toBeVisible();
  await studio.getByRole("button", { name: "Cancel schedule" }).click();
  await expect(studio.getByText("Schedule cancelled.")).toBeVisible();
  await page.goto("/admin/website?tab=articles");
  await page.getByTestId("article-publish-" + slug).click();
  await expect(page.getByTestId("article-" + slug)).toContainText("Published");
  await page.goto("/news/" + slug);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page).toHaveTitle(/ZZ reviewed SEO title/);
  await page.goto("/admin/website?tab=articles");
  await page.getByTestId("article-edit-" + slug).click();
  await studio.getByRole("button", { name: "Load analytics" }).click();
  await expect(studio.getByText(/recorded page loads/)).toBeVisible();
  await studio.getByRole("button", { name: "Generate five social captions" }).click();
  await expect(studio.getByLabel("Caption 5")).toHaveValue(draft.captions[4]);
  const creating = page.waitForResponse(r => r.url().includes("/rest/v1/rpc/cms_blog_social") && r.request().method() === "POST");
  await studio.getByRole("button", { name: "Create five drafts in Social" }).click();
  const created = await creating;
  expect(created.status(), await created.text()).toBe(200);
  await expect(studio.getByText(/5 drafts created/)).toBeVisible();
  await studio.getByRole("button", { name: "Generate five social captions" }).click();
  await studio.getByRole("button", { name: "Create five drafts in Social" }).click();
  await expect(studio.getByText(/Social drafts already exist/)).toBeVisible();
  await studio.getByRole("link", { name: "Open Social Planner" }).click();
  await expect(page.getByTestId("planner").getByText(title + " — 1", { exact: true })).toBeVisible();
  await expect(page.getByTestId("planner").getByText(title + " — 5", { exact: true })).toBeVisible();
  expect(sql("select count(*) from public.social_posts where title like '" + title + " — %' and status='draft'")).toBe("5");
});
