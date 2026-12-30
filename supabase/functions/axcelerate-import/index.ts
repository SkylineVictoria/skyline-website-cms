// axcelerate-import (AXCELERATE-IMPORT, owner 2026-11-28): imports aXcelerate data into Skyline. One way only: aXcelerate is read
// through axcelerateClient (GET, read-only allow-list); nothing is ever sent back.
// verify_jwt = true. Before anything else: the caller's token must belong to a holder of the "aXcelerate import" permission
// (axcelerate_import_allowed, checked with the caller's token); a refused caller is recorded as a security event (admins emailed).
// Actions:
//   start    {entities: ['trainers'|'classes'|'breaks'|'students'], mode: 'page'|'everything',
//             students?: {scope: 'one', contactId} | {scope: 'all', changedOnly}}             -> starts a run and works on it
//   search_students / search_agents {query}                                            -> up to 20 aXcelerate contacts (read only)
//   search_courses {query}                                                             -> up to 20 aXcelerate courses (read only)
//   catalogue {}                                                                       -> every aXcelerate course and delivery location (read only)
//   start ... courses: {courseId} (one course with its classes) | agents: {contactId} (one agent)
//   continue {runId}                                                                  -> works on a running run (the page calls it until done)
//   retry    {runId}                                                                  -> a new run for the same entities as a failed / cancelled one
//   survey   {}                                                                       -> record counts in aXcelerate (read only)
//   student_roster {}                                                                 -> the latest student list and each student's latest result (read only)
// Cancel, conflicts, errors, the skipped list and the permission list are database functions the page calls directly.
// The tokens are read here from Vault with the service role and never returned, logged or put in an answer.
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { axcelerateClient, axcelerateFields } from '../_shared/integrations/axcelerate.ts';
import { ALL_COURSES, IMPORT_ENTITIES, runImport, type Counts, type Cursor, type ImportEntity } from '../_shared/integrations/axcelerate-import.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-tenant-domain', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Each call works for at most this long, then saves its place (the page calls "continue"). */
const BUDGET_MS = 100_000;

Deno.serve(forTenant(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const started = Date.now();
  try {
    const url = Deno.env.get('SUPABASE_URL') ?? '', anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '', service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const authorization = req.headers.get('Authorization') ?? '';
    if (!authorization.startsWith('Bearer ')) return json({ error: 'Sign in required.' }, 401);
    const caller = createClient(url, anon, { global: { headers: { Authorization: authorization, ...(req.headers.get('x-tenant-domain') ? { 'x-tenant-domain': req.headers.get('x-tenant-domain')! } : {}) } }, auth: { persistSession: false } });
    const { data: who, error: whoError } = await caller.auth.getUser();
    if (whoError || !who.user) return json({ error: 'Sign in required.' }, 401);
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null;
    const raw = await req.text();
    if (raw.length > 8000) return json({ error: 'Request too large.' }, 413);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw || '{}'); } catch { return json({ error: 'Invalid JSON.' }, 400); }
    const action = String(body.action ?? '');

    // The connection of this organisation (or the one named, if it is an aXcelerate connection).
    let q = admin.from('integration_connections').select('id,tenant_id,status').eq('connector_id', 'axcelerate');
    q = typeof body.connectionId === 'string' && uuid.test(body.connectionId) ? q.eq('id', body.connectionId) : q;
    const { data: conn, error: connError } = await q.order('created_at').limit(1).maybeSingle();
    if (connError) return json({ error: 'The aXcelerate connection could not be read.' }, 500);

    // Permission first, on the server: hiding a button is not enough.
    const allowed = await caller.rpc('axcelerate_import_allowed');
    if (allowed.error || allowed.data !== true) {
      if (conn) await admin.rpc('axcelerate_security_event', { p_connection: conn.id, p_user: who.user.id, p_method: 'IMPORT', p_path: `axcelerate-import:${action}`.slice(0, 200), p_reason: 'no_permission', p_ip: ip });
      return json({ error: 'The aXcelerate import permission is required.' }, 403);
    }
    if (!conn) return json({ error: 'Add the aXcelerate connection first (External Integrations).' }, 409);
    if (conn.status === 'disabled') return json({ error: 'The aXcelerate connection is switched off.' }, 409);
    const cred = await admin.rpc('integration_credential_read', { p_connection: conn.id, p_kind: 'api_key' });
    const fields = axcelerateFields(cred.data as string | null);
    if (cred.error || !fields) return json({ error: 'Save the aXcelerate subdomain and tokens first (External Integrations › aXcelerate).' }, 409);
    const client = axcelerateClient(fields, {
      onCall: async (path, status) => { await admin.from('axcelerate_api_calls').insert({ connection_id: conn.id, user_id: who.user.id, method: 'GET', path, http_status: status }); },
    });

    // CRICOS (owner 2026-11-28): each imported course's CRICOS code from the CRICOS register on data.gov.au (read only), by the
    // provider code in Settings, so a registered course's classes are CoE. One read of the provider's courses per call.
    const { data: settings } = await admin.from('cms_settings').select('cricos').limit(1).maybeSingle();
    const provider = String((settings as { cricos?: unknown } | null)?.cricos ?? '').trim().toUpperCase();
    let register: Promise<Map<string, string>> | null = null;
    const cricos = /^[0-9]{5}[A-Z]$/.test(provider) ? async (nationalCode: string) => {
      register ??= (async () => {
        const filters = encodeURIComponent(JSON.stringify({ 'CRICOS Provider Code': provider }));
        const res = await fetch(`https://data.gov.au/data/api/3/action/datastore_search?resource_id=48cacf69-2082-415e-9595-f17d0c3a4af0&limit=1000&filters=${filters}`,
          { redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`data.gov.au answered HTTP ${res.status}`);
        const body = await res.json() as { success?: boolean; result?: { records?: Record<string, unknown>[] } };
        if (!body.success || !Array.isArray(body.result?.records)) throw new Error('unexpected answer');
        const map = new Map<string, string>();
        for (const row of body.result!.records!) {
          const vet = String(row['VET National Code'] ?? '').trim().toUpperCase(), code = String(row['CRICOS Course Code'] ?? '').trim().toUpperCase();
          if (vet && /^[0-9]{6}[A-Z]$/.test(code) && String(row.Expired ?? '').trim().toLowerCase() !== 'yes') map.set(vet, code);
        }
        return map;
      })();
      register.catch(() => { register = null; });
      return (await register).get(nationalCode.trim().toUpperCase()) ?? null;
    } : undefined;

    if (action === 'survey') {
      const counted = async (path: string, params: Record<string, unknown>) => {
        try { return (await client.getAll(path, params, { maxRows: 50000 })).length; } catch { return null; }
      };
      const courses = await client.getAll('/courses', ALL_COURSES).catch(() => [] as Record<string, unknown>[]);
      const custom = await client.get('/customFields', {}).catch(() => null);
      const survey = {
        at: new Date().toISOString(),
        courses: courses.length,
        workshops: await counted('/courses', { type: 'w', public: 'false', current: 'false' }),
        deliveryLocations: await counted('/course/deliveryLocations', {}),
        customFields: custom && custom.status < 300 && Array.isArray(custom.data)
          ? (custom.data as Record<string, unknown>[]).map((f) => ({ label: f.LABEL ?? f.VARIABLENAME, variable: f.VARIABLENAME, type: f.TYPE, linkTo: f.LINKTO })) : null,
      };
      await admin.rpc('axcelerate_audit', { p_connection: conn.id, p_actor: who.user.id, p_action: 'axcelerate_survey', p_detail: { courses: survey.courses }, p_ip: ip });
      return json({ ok: true, survey });
    }

    if (action === 'search_courses') {
      // A course in aXcelerate by code or name (the courses page's "Import one course"). Read only.
      const query = typeof body.query === 'string' ? body.query.trim().toLowerCase().slice(0, 100) : '';
      if (query.length < 2) return json({ error: 'Type at least 2 letters.' }, 400);
      const rows = await client.getAll('/courses', ALL_COURSES).catch(() => null);
      if (!rows) return json({ error: 'aXcelerate could not be read. Check the connection.' }, 502);
      const str = (r: Record<string, unknown>, k: string) => (r[k] === null || r[k] === undefined ? '' : String(r[k]).trim());
      const results = rows.map((r) => ({ courseId: str(r, 'ID'), code: str(r, 'CODE'), name: str(r, 'NAME') }))
        .filter((r) => r.courseId && `${r.code} ${r.name}`.toLowerCase().includes(query)).slice(0, 20);
      return json({ ok: true, results });
    }

    if (action === 'catalogue') {
      // AXCELERATE-SETUP-STEPS: every aXcelerate course (code, name) and delivery location (id, name), so the Import centre shows
      // "X of Y in" and every course with its own import. Read only.
      const rows = await client.getAll('/courses', ALL_COURSES).catch(() => null);
      if (!rows) return json({ error: 'aXcelerate could not be read. Check the connection.' }, 502);
      const str = (r: Record<string, unknown>, k: string) => (r[k] === null || r[k] === undefined ? '' : String(r[k]).trim());
      // The campus id as the import links it (ID, else CONTACTID).
      const locations = await client.getAll('/course/deliveryLocations', {})
        .then((r) => r.map((l) => ({ id: str(l, 'ID') || str(l, 'CONTACTID'), name: str(l, 'NAME') })).filter((l) => l.id)).catch(() => null);
      const courses = rows.map((r) => ({ courseId: str(r, 'ID'), code: str(r, 'CODE'), name: str(r, 'NAME') })).filter((r) => r.courseId);
      return json({ ok: true, courses, locations });
    }

    if (action === 'search_students' || action === 'search_agents') {
      // AXCELERATE-STUDENTS: find one student in aXcelerate by name, email or mobile (at least 3 letters). Read only.
      const query = typeof body.query === 'string' ? body.query.trim().slice(0, 100) : '';
      if (query.length < 3) return json({ error: 'Type at least 3 letters.' }, 400);
      const a = await client.get('/contacts/search', { search: query, displayLength: 50 });
      if (a.status < 200 || a.status >= 300) return json({ error: a.status === 401 || a.status === 403 ? 'aXcelerate refused the tokens. Check the connection.' : `aXcelerate answered HTTP ${a.status}.` }, 502);
      const rows = Array.isArray(a.data) ? a.data as Record<string, unknown>[] : [];
      const str = (r: Record<string, unknown>, k: string) => (r[k] === null || r[k] === undefined ? '' : String(r[k]).trim());
      // The search must match what was typed (name, email or mobile; every word), whatever aXcelerate's own matching did.
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const digits = query.replace(/\D/g, '');
      const results = rows.map((r) => ({
        contactId: str(r, 'CONTACTID'), name: `${str(r, 'GIVENNAME')} ${str(r, 'SURNAME')}`.trim(), email: str(r, 'EMAILADDRESS'),
        mobile: str(r, 'MOBILEPHONE') || str(r, 'PHONE'), dob: str(r, 'DOB').slice(0, 10),
      })).filter((r) => r.contactId && (
        words.every((w) => `${r.name} ${r.email}`.toLowerCase().includes(w)) || (digits.length >= 3 && r.mobile.replace(/\D/g, '').includes(digits))
      )).slice(0, 20);
      const linked = results.length && action === 'search_students' ? await admin.rpc('axcelerate_students_linked', { p_connection: conn.id, p_ids: results.map((r) => r.contactId) }) : { data: {} };
      const map = (linked.data ?? {}) as Record<string, string>;
      return json({ ok: true, results: results.map((r) => ({ ...r, studentId: map[r.contactId] ?? null })) });
    }

    if (action === 'student_roster') {
      // AXCELERATE-STUDENT-ROSTER: the latest student list ("Load students") and each student's latest check or import result since then.
      // Read only (Skyline's own runs).
      const { data: list } = await admin.from('axcelerate_import_runs').select('id,started_at,roster:cursor->roster').eq('connection_id', conn.id)
      // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): student list, check 5 or 10 at a time, import OK ones; wording and read-only listing, no configurable value.
        .eq('status', 'done').eq('cursor->>listOnly', 'true').order('started_at', { ascending: false }).limit(1).maybeSingle();
      const since = (list?.started_at as string | undefined) ?? new Date(Date.now() - 30 * 86_400_000).toISOString();
      // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): the student list and the latest 400 student runs since it; read only, no configurable value.
      const { data: runs } = await admin.from('axcelerate_import_runs').select('started_at,results:cursor->results').eq('connection_id', conn.id)
        .contains('entities', ['students']).gte('started_at', since).order('started_at', { ascending: false }).limit(400);
      const latest: Record<string, unknown> = {};
      for (const r of runs ?? []) for (const x of (Array.isArray(r.results) ? r.results : []) as { contactId?: string }[]) {
        if (x?.contactId && !(x.contactId in latest)) latest[x.contactId] = { ...x, at: r.started_at };
      }
      return json({ ok: true, listedAt: list?.started_at ?? null, roster: Array.isArray(list?.roster) ? list!.roster : [], results: Object.values(latest) });
    }

    let runId: string | null = null;
    let entities: ImportEntity[] = [];
    let cursor: Cursor = {};
    let counts: Counts = {};
    if (action === 'start' || action === 'retry') {
      let retryOf: string | null = null;
      let retryStudents: Cursor | null = null;
      let mode = body.mode === 'everything' ? 'everything' : 'page';
      if (action === 'retry') {
        if (typeof body.runId !== 'string' || !uuid.test(body.runId)) return json({ error: 'Choose the import to retry.' }, 400);
        const { data: old } = await admin.from('axcelerate_import_runs').select('id,entities,mode,status,connection_id,cursor').eq('id', body.runId).maybeSingle();
        if (!old || old.connection_id !== conn.id || !['failed', 'cancelled', 'done'].includes(old.status)) return json({ error: 'This import cannot be retried.' }, 409);
        entities = (old.entities as string[]).filter((e): e is ImportEntity => (IMPORT_ENTITIES as readonly string[]).includes(e));
        mode = old.mode === 'everything' ? 'everything' : 'page';
        retryOf = old.id;
        const oc = (old.cursor ?? {}) as Cursor;
        retryStudents = oc.scope === 'one' ? { scope: 'one', contactId: oc.contactId } : oc.scope === 'list' ? { scope: 'list', contactIds: oc.contactIds ?? [] }
          : { scope: 'all', since: oc.since ?? null, notes: [] };
        if (oc.check) retryStudents.check = true;
        if (oc.checkImport) retryStudents.checkImport = true;
        if (oc.listOnly) retryStudents.listOnly = true;
      } else {
        const asked = Array.isArray(body.entities) ? body.entities.map(String) : [];
        entities = mode === 'everything' ? [...IMPORT_ENTITIES] : asked.filter((e): e is ImportEntity => (IMPORT_ENTITIES as readonly string[]).includes(e));
      }
      // AXCELERATE-PRECHECK: "Check before import" reads students only and writes nothing.
      const checkOnly = action === 'start' && body.check === true;
      const checkImport = action === 'start' && body.checkImport === true;
      // AXCELERATE-STUDENT-ROSTER: "Load students" lists the enrolled students (name, status, class) and nothing else.
      const listOnly = action === 'start' && body.listOnly === true;
      if (checkOnly || checkImport || listOnly) entities = ['students'];
      if (!entities.length) return json({ error: 'Choose what to import.' }, 400);
      // One course (with its classes) or one agent, from the courses / agents pages.
      const oneCourse = (body.courses as { courseId?: unknown } | undefined)?.courseId;
      const oneAgent = (body.agents as { contactId?: unknown } | undefined)?.contactId;
      if (oneCourse !== undefined && !/^[0-9]{1,12}$/.test(String(oneCourse))) return json({ error: 'Choose the course to import.' }, 400);
      if (oneAgent !== undefined && !/^[0-9]{1,12}$/.test(String(oneAgent))) return json({ error: 'Choose the agent to import.' }, 400);
      if (entities.includes('students')) {
        // AXCELERATE-STUDENTS: one student, or all; "changed since the last import" reads only enrolments changed since then.
        const st = (action === 'retry' ? null : body.students) as { scope?: string; contactId?: unknown; contactIds?: unknown; changedOnly?: unknown } | null;
        if (retryStudents) {
          cursor = retryStudents;
        } else if (st?.scope === 'one') {
          const contactId = String(st.contactId ?? '');
          if (!/^[0-9]{1,12}$/.test(contactId)) return json({ error: 'Choose the student to import.' }, 400);
          cursor = { scope: 'one', contactId };
        } else if (st?.scope === 'list') {
          // The students a check found Ready (AXCELERATE-PRECHECK): only those are imported.
          const ids = Array.isArray(st.contactIds) ? [...new Set(st.contactIds.map(String))] : [];
          // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): at most 500 students per list import (the run keeps 500 results); no configurable value.
          if (!ids.length || ids.length > 500 || ids.some((x) => !/^[0-9]{1,12}$/.test(x))) return json({ error: 'Choose up to 500 students to import.' }, 400);
          cursor = { scope: 'list', contactIds: ids };
        } else {
          cursor = { scope: 'all', since: null, notes: [] };
          if (st?.changedOnly === true) {
            const { data: last } = await admin.from('axcelerate_import_runs').select('started_at').eq('connection_id', conn.id).eq('status', 'done')
              // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): check-before-import outcomes (ready / blocked / skipped) and aXcelerate answer handling; no configurable value.
              .contains('entities', ['students']).eq('cursor->>scope', 'all').is('cursor->check', null).is('cursor->checkImport', null).is('cursor->listOnly', null).order('started_at', { ascending: false }).limit(1).maybeSingle();
            if (last?.started_at) cursor.since = last.started_at as string;
            else cursor.notes!.push('No earlier import of all students: every enrolled student was imported.');
          }
        }
      }
      if (listOnly) cursor = { scope: 'all', since: null, notes: [], listOnly: true };
      else if (checkOnly) cursor.check = true;
      else if (checkImport) cursor.checkImport = true;
      if (oneCourse !== undefined) cursor.onlyCourse = String(oneCourse);
      if (oneAgent !== undefined) cursor.agentId = String(oneAgent);
      const r = await admin.rpc('axcelerate_run_start', { p_connection: conn.id, p_actor: who.user.id, p_mode: mode, p_entities: entities, p_retry_of: retryOf, p_ip: ip });
      if (r.error) return json({ error: r.error.message ?? 'The import could not start.' }, 409);
      runId = r.data as string;
    } else if (action === 'continue') {
      if (typeof body.runId !== 'string' || !uuid.test(body.runId)) return json({ error: 'Choose the import.' }, 400);
      // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): a stopped run ends before any more students are read; no configurable value.
      const { data: run } = await admin.from('axcelerate_import_runs').select('id,entities,status,cursor,counts,connection_id,cancel_requested').eq('id', body.runId).maybeSingle();
      if (!run || run.connection_id !== conn.id) return json({ error: 'Import not found.' }, 404);
      if (run.status !== 'running') return json({ ok: true, run });
      // A stopped run (Stop it) ends here, before any more students are read, checked or imported.
      if (run.cancel_requested) {
      // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): a stopped run ends before any more students are read; no configurable value.
        const stopped = await admin.rpc('axcelerate_run_save', { p_run: run.id, p_cursor: null, p_counts: null, p_status: null, p_error: null });
        return json({ ok: true, run: stopped.data });
      }
      runId = run.id; entities = run.entities as ImportEntity[]; cursor = (run.cursor ?? {}) as Cursor; counts = (run.counts ?? {}) as Counts;
    } else {
      return json({ error: 'Unknown action.' }, 400);
    }

    const save = async (cur: Cursor, cnt: Counts) => {
      const r = await admin.rpc('axcelerate_run_save', { p_run: runId, p_cursor: cur, p_counts: cnt, p_status: null, p_error: null });
      return !r.error && (r.data as { status?: string } | null)?.status === 'running';
    };
    let status: 'running' | 'done' | 'failed' | 'cancelled' = 'running';
    let lastError: string | null = null;
    try {
      // AXCELERATE-DOCUMENTS: a student's portfolio files go to the private bucket (staff read them through its policy).
      // KEEP-REPLACED-FILES (2026-12-24): a file imported again never overwrites the earlier copy: that copy is moved aside first
      // (same folder, "-replaced-<time>" added) and listed as kept with its student.
      const docs = admin.storage.from('axcelerate-documents');
      const store = async (path: string, bytes: Uint8Array, mime: string) => {
        const first = await docs.upload(path, bytes, { contentType: mime, upsert: false });
        if (!first.error) return true;
        const aside = `${path}-replaced-${new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)}`;
        if ((await docs.copy(path, aside)).error) return false;
        await admin.rpc('kept_file_add', { p_bucket: 'axcelerate-documents', p_path: aside, p_source: 'axcelerate_import', p_ref: path.split('/')[0], p_reason: 'imported again' });
        return !(await docs.upload(path, bytes, { contentType: mime, upsert: true })).error;
      };
      const result = await runImport({ client, rpc: (n, a) => admin.rpc(n, a), cricos, store, connection: conn.id, run: runId!, actor: who.user.id, entities, cursor, counts, deadline: started + BUDGET_MS, save });
      cursor = result.cursor; counts = result.counts;
      status = result.cancelled ? 'cancelled' : result.done ? 'done' : 'running';
    } catch (e) {
      status = 'failed';
      lastError = e instanceof Error ? e.message.slice(0, 500) : 'The import stopped.';
    }
    const final = await admin.rpc('axcelerate_run_save', { p_run: runId, p_cursor: cursor, p_counts: counts, p_status: status === 'running' ? null : status, p_error: lastError });
    return json({ ok: status !== 'failed', run: final.data, error: lastError ?? undefined });
  } catch {
    return json({ error: 'The aXcelerate import could not be completed. Try again.' }, 500);
  }
}));
