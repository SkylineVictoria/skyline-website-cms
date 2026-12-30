// attendance-files (STAFF-ATTENDANCE / SKYLINE-DESKTOP, owner 2026-12-24): the private files of attendance. "open": short links to screenshots, after the
// database has checked the caller and logged the view; "download": the current installer; "upload_start" / "upload_finish": an Admin adds a version;
// "purge" (service role only, from the system tick): deletes screenshots past the days set in Settings › Attendance. verify_jwt stays on.
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { isServiceCaller } from '../_shared/service-role.ts';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-tenant-domain', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const LINK_SECONDS = 60;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

Deno.serve(forTenant(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const url = Deno.env.get('SUPABASE_URL') ?? '', service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', auth = req.headers.get('Authorization') ?? '', site = req.headers.get('x-tenant-domain');
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', { global: { headers: { Authorization: auth, ...(site ? { 'x-tenant-domain': site } : {}) } }, auth: { persistSession: false, autoRefreshToken: false } });
  let b: Record<string, unknown> = {};
  try { b = JSON.parse((await req.text()).slice(0, 10_000)); } catch { return json({ error: 'Invalid request.' }, 400); }
  const refused = (e: { message: string }) => json({ error: e.message }, 403);
  try {
    if (b.action === 'purge') {
      if (!isServiceCaller(auth, service, url)) return json({ error: 'Worker access only.' }, 403);
      let deleted = 0;
      for (let round = 0; round < 20; round++) {
        const list = await admin.rpc('hr_att_purge'); if (list.error) throw list.error;
        const old = (list.data as { shots: { id: string; path: string }[] }).shots; if (!old.length) break;
        const gone = await admin.storage.from('staff-screenshots').remove(old.map((o) => o.path)); if (gone.error) throw gone.error;
        const done = await admin.rpc('hr_att_purge', { p_done: old.map((o) => o.id) }); if (done.error) throw done.error;
        deleted += old.length;
      }
      return json({ ok: true, deleted });
    }
    if (b.action === 'open') {
      const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 16) : [];
      const r = await caller.rpc('hr_att_shots_open', { p_ids: ids }); if (r.error) return refused(r.error);
      const files = r.data as { id: string; path: string }[], links = await admin.storage.from('staff-screenshots').createSignedUrls(files.map((f) => f.path), LINK_SECONDS); if (links.error) throw links.error;
      return json({ links: files.map((f, i) => ({ id: f.id, url: links.data[i]?.signedUrl ?? null })) });
    }
    if (b.action === 'download') {
      const r = await caller.rpc('hr_att_release_open'); if (r.error) return refused(r.error);
      const f = r.data as { path: string; filename: string }, link = await admin.storage.from('desktop-app').createSignedUrl(f.path, 120, { download: f.filename }); if (link.error) throw link.error;
      return json({ url: link.data.signedUrl });
    }
    if (b.action === 'upload_start') {
      const r = await caller.rpc('hr_att_release_start', { p_version: b.version, p_filename: b.filename, p_notes: b.notes ?? '', p_signature: b.signature ?? '' }); if (r.error) return refused(r.error);
      const f = r.data as { id: string; path: string }, up = await admin.storage.from('desktop-app').createSignedUploadUrl(f.path); if (up.error) throw up.error;
      return json({ id: f.id, path: f.path, token: up.data.token });
    }
    if (b.action === 'upload_finish') {
      const allowed = await caller.rpc('hr_att_config_get'); if (allowed.error) return refused(allowed.error);
      const path = String(b.path ?? ''); if (!/^windows\/[0-9a-f-]{36}\.exe$/.test(path)) return json({ error: 'Unknown file.' }, 400);
      const file = await admin.storage.from('desktop-app').download(path); if (file.error) return json({ error: 'The file did not arrive. Upload it again.' }, 409);
      const bytes = new Uint8Array(await file.data.arrayBuffer());
      if (bytes.length < 100_000 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) { await admin.storage.from('desktop-app').remove([path]); return json({ error: 'This is not a Windows installer.' }, 400); }
      const done = await admin.rpc('hr_att_release_finish', { p_id: b.id, p_bytes: bytes.length, p_sha: hex(await crypto.subtle.digest('SHA-256', bytes)), p_path: path }); if (done.error) return refused(done.error);
      return json({ ok: true });
    }
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) { console.error('attendance-files', b.action, (e as { message?: string })?.message); return json({ error: 'That did not work. Please try again.' }, 500); }
}));
