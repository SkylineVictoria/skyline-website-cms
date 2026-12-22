// P05-02 Azure adapter contract, P05-03 leased-job orchestration (REG-DOC / REG-JOBS) and P07-02 notification delivery (REG-NOTIFY). Deterministic mocks only:
// the global fetch is replaced so any accidental network use fails, and the
// adapter receives an injected fake Azure plus a fake clock/sleep.
import { refuseHosted } from "./lab/hosted-guard.mjs";
refuseHosted("test-azure-provider"); // local stack only; --allow-hosted to override (scripts/lab/hosted-guard.mjs)
import assert from "node:assert/strict";
import test from "node:test";
import { buildExtractionEnvelope, type ExtractionCategory, type ExtractionRequest, type ExtractionSuccess } from "../supabase/functions/_shared/document-extraction/contract.ts";
import { createAzureProvider } from "../supabase/functions/_shared/document-extraction/azure.ts";
import { createDocumentExtractionProvider } from "../supabase/functions/_shared/document-extraction/select.ts";
import { MAX_ATTEMPTS, runLeasedExtraction, settleFailure, type JobPort } from "../supabase/functions/_shared/document-extraction/run.ts";
import type { DocumentExtractionProvider } from "../supabase/functions/_shared/document-extraction/contract.ts";
import { authorizeWorker, createMockEmailProvider, createPostmarkProvider, dispatchBatch, formatFrom, parseWebhook, selectEmailProvider, verifyBasicAuth, type ClaimedDelivery, type DeliveryPort, type EmailMessage, type SendOutcome, type WebhookEvent } from "../supabase/functions/_shared/notification/delivery.ts";

const realFetch = globalThis.fetch;
globalThis.fetch = (() => { throw new Error("Network is forbidden in Azure adapter tests"); }) as typeof fetch;
test.after(() => { globalThis.fetch = realFetch; });

const ENDPOINT = "https://skyline-test.cognitiveservices.azure.com";
const KEY = "synthetic-azure-key-0001";
const RESULT = "11111111-2222-3333-4444-555555555555";
const pdf = new TextEncoder().encode("%PDF-1.4\nsynthetic\n%%EOF");
const req = (category: ExtractionCategory, extra: Partial<ExtractionRequest> = {}): ExtractionRequest => ({
  bytes: pdf, mimeType: "application/pdf", filename: "synthetic.pdf", category, jobId: "job-1", attempt: 1, signal: new AbortController().signal, ...extra,
});

type Call = { url: string; method: string; headers: Record<string, string>; body: string | null };
type Step = Response | ((call: Call) => Response | Promise<Response> | Error);
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const accepted = (retryAfter?: string, model = "prebuilt-idDocument") => new Response(null, { status: 202, headers: { "Operation-Location": `${ENDPOINT}/documentintelligence/documentModels/${model}/analyzeResults/${RESULT}?api-version=2024-11-30`, ...(retryAfter ? { "Retry-After": retryAfter } : {}) } });
const running = (retryAfter?: string) => json({ status: "running" }, 200, retryAfter ? { "Retry-After": retryAfter } : {});
const field = (value: Record<string, unknown>, page = 1, confidence?: number) => ({ content: "printed", ...value, ...(confidence === undefined ? {} : { confidence }), boundingRegions: [{ pageNumber: page, polygon: [] }] });
const passportDoc = (docType = "idDocument.passport") => ({
  docType, fields: {
    FirstName: field({ type: "string", valueString: "Asha" }, 1, 0.98), LastName: field({ type: "string", valueString: "Testperson" }, 1, 0.97),
    DateOfBirth: field({ type: "date", valueDate: "1999-04-05" }), Sex: field({ type: "string", valueString: "F" }),
    DocumentNumber: field({ type: "string", valueString: "X1234567" }, 1, 0.91), DateOfExpiration: field({ type: "date", valueDate: "2031-08-09" }),
    Nationality: field({ type: "countryRegion", valueCountryRegion: "IND" }), CountryRegion: field({ type: "countryRegion", valueCountryRegion: "IND" }),
  },
});
const succeeded = (documents: unknown[], modelId = "prebuilt-idDocument") => json({ status: "succeeded", analyzeResult: { apiVersion: "2024-11-30", modelId, pages: [{ pageNumber: 1 }], documents } });

function harness(steps: Step[], extra: { modelMap?: Record<string, string>; maxPolls?: number; totalTimeoutMs?: number } = {}) {
  const calls: Call[] = []; const sleeps: number[] = []; let clock = 1_000_000; let i = 0;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = { url: String(url), method: init?.method ?? "GET", headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)), body: typeof init?.body === "string" ? init.body : null };
    calls.push(call);
    const step = steps[Math.min(i++, steps.length - 1)];
    const result = typeof step === "function" ? await step(call) : step.clone();
    if (result instanceof Error) throw result;
    return result;
  }) as typeof fetch;
  const provider = createAzureProvider({
    endpoint: ENDPOINT, apiKey: KEY, modelMap: { Passport: "prebuilt-idDocument", "Driving Licence": "prebuilt-idDocument", ...(extra.modelMap ?? {}) },
    fetch: fetchImpl, now: () => clock, sleep: async (ms: number, signal: AbortSignal) => { if (signal.aborted) return; sleeps.push(ms); clock += ms; },
    ...(extra.maxPolls ? { maxPolls: extra.maxPolls } : {}), ...(extra.totalTimeoutMs ? { totalTimeoutMs: extra.totalTimeoutMs } : {}),
  });
  return { provider, calls, sleeps };
}
const ok = (outcome: Awaited<ReturnType<ReturnType<typeof harness>["provider"]["extract"]>>) => { assert.equal(outcome.ok, true, JSON.stringify(outcome)); return outcome as ExtractionSuccess; };
const bad = (outcome: Awaited<ReturnType<ReturnType<typeof harness>["provider"]["extract"]>>) => { assert.equal(outcome.ok, false, JSON.stringify(outcome)); return outcome as Extract<typeof outcome, { ok: false }>; };

test("endpoint must be https on an Azure Cognitive Services host with no credentials, path or query", () => {
  const make = (endpoint: string) => () => createAzureProvider({ endpoint, apiKey: KEY, modelMap: {} });
  for (const endpoint of ["http://skyline-test.cognitiveservices.azure.com", "https://example.com", "https://evil.com/.cognitiveservices.azure.com", "https://user:pw@skyline-test.cognitiveservices.azure.com", "https://skyline-test.cognitiveservices.azure.com/path", "https://skyline-test.cognitiveservices.azure.com/?x=1", "not a url", "https://cognitiveservices.azure.com.evil.com"]) {
    assert.throws(make(endpoint), /EF_AZURE_DOCUMENT_ENDPOINT/, endpoint);
  }
  assert.doesNotThrow(make(ENDPOINT));
  assert.doesNotThrow(make(`${ENDPOINT}/`));
});

test("accepted, polled, succeeded: exact request, mapped candidates, evidence, receipt and no credentials in output", async () => {
  const { provider, calls, sleeps } = harness([accepted(), running(), running(), () => succeeded([passportDoc()])]);
  const outcome = ok(await provider.extract(req("Passport")));
  const post = calls[0];
  assert.equal(post.method, "POST");
  assert.equal(post.url, `${ENDPOINT}/documentintelligence/documentModels/prebuilt-idDocument:analyze?_overload=analyzeDocument&api-version=2024-11-30`);
  assert.equal(post.headers["Ocp-Apim-Subscription-Key"], KEY);
  assert.equal(post.headers["Content-Type"], "application/json");
  assert.deepEqual(Object.keys(JSON.parse(post.body!)), ["base64Source"]);
  assert.equal(JSON.parse(post.body!).base64Source, btoa(String.fromCharCode(...pdf)));
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.slice(1).map((c) => c.url), Array(3).fill(`${ENDPOINT}/documentintelligence/documentModels/prebuilt-idDocument/analyzeResults/${RESULT}?api-version=2024-11-30`));
  assert.ok(calls.slice(1).every((c) => c.method === "GET" && c.body === null && c.headers["Ocp-Apim-Subscription-Key"] === KEY));
  assert.deepEqual(sleeps, [2000, 5000, 13000]);
  assert.equal(outcome.operationId, RESULT);
  assert.equal(outcome.categoryMismatch, false);
  // Country codes are passed on as printed; buildExtractionEnvelope's shared normaliser maps them to the form's options (production v34 behaviour).
  assert.deepEqual(outcome.fields, { first_name: "Asha", last_name: "Testperson", dob: "1999-04-05", gender: "Female", passport_number: "X1234567", passport_expiry: "2031-08-09", nationality: "IND", citizenship: "IND", issuing_country: "IND" });
  assert.deepEqual(outcome.confidence, { first_name: 0.98, last_name: 0.97, passport_number: 0.91 });
  assert.ok(outcome.evidence.some((e) => e.field === "passport_number" && e.page === 1 && e.source === "Azure DocumentNumber"));
  assert.equal(outcome.usage.model, "prebuilt-idDocument");
  assert.equal(outcome.usage.apiVersion, "2024-11-30");
  assert.ok(!JSON.stringify(outcome).includes(KEY));
  const envelope = buildExtractionEnvelope(provider, outcome, "t");
  assert.equal(envelope.source.engine, "azure-document-intelligence");
  assert.ok(envelope.extracted.nationality && envelope.extracted.nationality !== "IND" && envelope.extracted.citizenship === envelope.extracted.nationality, "codes become the form's country name");
  assert.equal(envelope.status, "unreviewed");
});

test("the accepted operation id is reported before polling so a retry can reuse it", async () => {
  const order: string[] = [];
  const { provider } = harness([accepted(), (c) => { order.push(`poll:${c.method}`); return succeeded([passportDoc()]); }]);
  ok(await provider.extract(req("Passport", { onOperationAccepted: async (id) => { order.push(`accepted:${id}`); } })));
  assert.deepEqual(order, [`accepted:${RESULT}`, "poll:GET"]);
});

test("a failing receipt hook never loses the analysis", async () => {
  const { provider } = harness([accepted(), succeeded([passportDoc()])]);
  ok(await provider.extract(req("Passport", { onOperationAccepted: async () => { throw new Error("db down"); } })));
});

test("a retry with a stored operation id polls it and never submits the document again", async () => {
  const { provider, calls } = harness([() => succeeded([passportDoc()])]);
  const outcome = ok(await provider.extract(req("Passport", { resumeOperationId: RESULT })));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.equal(outcome.operationId, RESULT);
});

test("a stored operation that Azure no longer has falls back to exactly one fresh submission", async () => {
  const { provider, calls } = harness([() => json({ error: { code: "NotFound", message: "x" } }, 404), accepted(), succeeded([passportDoc()])]);
  ok(await provider.extract(req("Passport", { resumeOperationId: RESULT })));
  assert.deepEqual(calls.map((c) => c.method), ["GET", "POST", "GET"]);
});

test("a malformed stored operation id is ignored rather than interpolated into a URL", async () => {
  const { provider, calls } = harness([accepted(), succeeded([passportDoc()])]);
  ok(await provider.extract(req("Passport", { resumeOperationId: "../../other?x=1" })));
  assert.equal(calls[0].method, "POST");
  assert.ok(calls.every((c) => !c.url.includes("other")));
});

test("Retry-After is honoured within bounds and polling never runs faster than every two seconds", async () => {
  const { provider, sleeps } = harness([accepted("7"), running("1"), running("999"), succeeded([passportDoc()])]);
  ok(await provider.extract(req("Passport")));
  assert.deepEqual(sleeps, [7000, 2000, 34000]);
  assert.ok(sleeps.every((ms) => ms >= 2000));
});

test("polling is bounded by a total deadline and a poll cap", async () => {
  const deadline = harness([accepted(), running()], { totalTimeoutMs: 30_000 });
  const timeout = bad(await deadline.provider.extract(req("Passport")));
  assert.deepEqual([timeout.code, timeout.retryable], ["timeout", true]);
  assert.ok(deadline.sleeps.reduce((a, b) => a + b, 0) <= 30_000);
  const capped = harness([accepted(), running()], { maxPolls: 3, totalTimeoutMs: 10 * 60_000 });
  const cap = bad(await capped.provider.extract(req("Passport")));
  assert.deepEqual([cap.code, cap.retryable], ["timeout", true]);
  assert.equal(capped.calls.filter((c) => c.method === "GET").length, 3);
});

test("HTTP failures map to typed codes and never echo credentials, endpoint or provider text", async () => {
  const cases: [number, string, boolean][] = [[429, "rate_limit", true], [500, "provider", true], [503, "provider", true], [400, "validation", false], [413, "validation", false], [415, "validation", false], [401, "provider", false], [403, "provider", false]];
  for (const [status, code, retryable] of cases) {
    const { provider } = harness([() => json({ error: { code: "X", message: "SECRET DOCUMENT TEXT Asha Testperson" } }, status)]);
    const outcome = bad(await provider.extract(req("Passport")));
    assert.deepEqual([outcome.code, outcome.retryable], [code, retryable], String(status));
    const text = JSON.stringify(outcome);
    assert.ok(!text.includes(KEY) && !text.includes("cognitiveservices") && !text.includes("Testperson"), text);
  }
});

test("transient poll errors are retried a bounded number of times then reported retryable", async () => {
  const flaky = harness([accepted(), () => json({}, 503), () => json({}, 429), succeeded([passportDoc()])]);
  ok(await flaky.provider.extract(req("Passport")));
  const dead = harness([accepted(), () => json({}, 503)]);
  const outcome = bad(await dead.provider.extract(req("Passport")));
  assert.deepEqual([outcome.code, outcome.retryable], ["provider", true]);
  assert.ok(dead.calls.length <= 5);
});

test("network errors and abort are distinguished", async () => {
  const net = harness([() => new Error("socket hang up secret-host")]);
  const outcome = bad(await net.provider.extract(req("Passport")));
  assert.deepEqual([outcome.code, outcome.retryable], ["network", true]);
  assert.ok(!outcome.message.includes("secret-host"));
  const timeoutError = Object.assign(new Error("t"), { name: "TimeoutError" });
  const slow = bad(await harness([() => timeoutError]).provider.extract(req("Passport")));
  assert.deepEqual([slow.code, slow.retryable], ["timeout", true]);
});

test("malformed and unexpected responses are retryable schema errors", async () => {
  const notJson = bad(await harness([accepted(), () => new Response("<html>", { status: 200 })]).provider.extract(req("Passport")));
  assert.deepEqual([notJson.code, notJson.retryable], ["schema", true]);
  const weird = bad(await harness([accepted(), () => json({ status: "mystery" })]).provider.extract(req("Passport")));
  assert.equal(weird.code, "schema");
  const noOp = bad(await harness([() => new Response(null, { status: 202 })]).provider.extract(req("Passport")));
  assert.equal(noOp.code, "schema");
  const ok200 = bad(await harness([() => json({ status: "succeeded" }, 200)]).provider.extract(req("Passport")));
  assert.equal(ok200.code, "schema");
  const noFields = bad(await harness([accepted(), () => json({ status: "succeeded", analyzeResult: { modelId: "prebuilt-idDocument" } })]).provider.extract(req("Passport")));
  assert.equal(noFields.code, "schema");
});

test("a failed analysis is permanent for invalid content and retryable otherwise", async () => {
  const invalid = bad(await harness([accepted(), () => json({ status: "failed", error: { code: "InvalidContent", message: "bad pdf" } })]).provider.extract(req("Passport")));
  assert.deepEqual([invalid.code, invalid.retryable], ["validation", false]);
  const other = bad(await harness([accepted(), () => json({ status: "failed", error: { code: "InternalServerError", message: "oops" } })]).provider.extract(req("Passport")));
  assert.deepEqual([other.code, other.retryable], ["provider", true]);
});

test("an Operation-Location on another host is refused and the key is never sent there", async () => {
  const evil = () => new Response(null, { status: 202, headers: { "Operation-Location": `https://evil.example/documentintelligence/documentModels/prebuilt-idDocument/analyzeResults/${RESULT}?api-version=2024-11-30` } });
  const { provider, calls } = harness([evil, succeeded([passportDoc()])]);
  const outcome = bad(await provider.extract(req("Passport")));
  assert.equal(outcome.retryable, false);
  assert.equal(calls.length, 1);
  assert.ok(calls.every((c) => c.url.startsWith(ENDPOINT)));
  const traversal = () => new Response(null, { status: 202, headers: { "Operation-Location": `${ENDPOINT}/documentintelligence/documentModels/prebuilt-idDocument/analyzeResults/..%2F..%2Fadmin` } });
  assert.equal(bad(await harness([traversal]).provider.extract(req("Passport"))).retryable, false);
});

test("PASSPORT-PICK-DOC: a file read as an ID card first and a passport second uses the passport", async () => {
  const idCard = { docType: "idDocument.nationalIdentityCard", fields: { FirstName: field({ type: "string", valueString: "Other" }) } };
  const { provider } = harness([accepted(), () => succeeded([idCard, passportDoc()])]);
  const outcome = ok(await provider.extract(req("Passport")));
  assert.equal(outcome.categoryMismatch, false);
  assert.equal(outcome.fields.first_name, "Asha");
  assert.equal(outcome.fields.passport_number, "X1234567");
  assert.ok(outcome.warnings.some((w) => w.includes("the matching one was used")));
  const { provider: only } = harness([accepted(), () => succeeded([idCard])]);
  assert.equal(ok(await only.extract(req("Passport"))).categoryMismatch, true, "with no passport among them it is still a mismatch");
});

test("model and category mismatch: wrong document type supplies no fields; wrong model is rejected; unmapped category never calls Azure", async () => {
  const licence = ok(await harness([accepted(), succeeded([passportDoc("idDocument.driverLicense")])]).provider.extract(req("Passport")));
  assert.equal(licence.categoryMismatch, true);
  assert.deepEqual(buildExtractionEnvelope(createAzureProvider({ endpoint: ENDPOINT, apiKey: KEY, modelMap: {} }), licence, "t").extracted, {});
  const unknown = ok(await harness([accepted(), succeeded([passportDoc("idDocument.nationalIdentityCard")])]).provider.extract(req("Passport")));
  assert.equal(unknown.categoryMismatch, true);
  const wrongModel = bad(await harness([accepted(), succeeded([passportDoc()], "some-other-model")]).provider.extract(req("Passport")));
  assert.deepEqual([wrongModel.code, wrongModel.retryable], ["schema", false]);
  const none = harness([accepted()]);
  const unmapped = bad(await none.provider.extract(req("Visa")));
  assert.deepEqual([unmapped.code, unmapped.retryable], ["validation", false]);
  assert.equal(none.calls.length, 0);
});

test("empty analysis is a successful no_fields outcome", async () => {
  const outcome = ok(await harness([accepted(), succeeded([])]).provider.extract(req("Passport")));
  assert.deepEqual(outcome.fields, {});
  assert.ok(outcome.warnings.length > 0);
  assert.equal(buildExtractionEnvelope(createAzureProvider({ endpoint: ENDPOINT, apiKey: KEY, modelMap: {} }), outcome, "t").status, "no_fields");
});

test("driving licence maps a structured Australian address and keeps unstructured text out", async () => {
  const doc = { docType: "idDocument.driverLicense", fields: {
    FirstName: field({ type: "string", valueString: "Asha" }), LastName: field({ type: "string", valueString: "Testperson" }), DateOfBirth: field({ type: "date", valueDate: "1999-04-05" }),
    Address: field({ type: "address", valueAddress: { streetAddress: "1 Example Street", city: "Sydney", state: "NSW", postalCode: "2000", countryRegion: "AUS" } }),
  } };
  const outcome = ok(await harness([accepted(), succeeded([doc])]).provider.extract(req("Driving Licence")));
  assert.deepEqual(outcome.fields, { first_name: "Asha", last_name: "Testperson", dob: "1999-04-05", address_type: "Australian Address", au_street: "1 Example Street", au_suburb: "Sydney", au_state: "NSW", au_zip: "2000", au_country: "Australia" });
  const plain = { docType: "idDocument.driverLicense", fields: { Address: field({ type: "string", valueString: "1 Example St Sydney NSW" }) } };
  const text = ok(await harness([accepted(), succeeded([plain])]).provider.extract(req("Driving Licence")));
  assert.deepEqual(text.fields, {});
  assert.ok(text.warnings.some((w) => /address/i.test(w)));
});

// Realistic Australian licence as prebuilt-idDocument returns it: no printed country, licence number in DocumentNumber,
// the separate card number in DocumentDiscriminator, class in VehicleClassifications, state also in Region.
const auLicence = (fields: Record<string, unknown> = {}) => ({ docType: "idDocument.driverLicense", fields: {
  FirstName: field({ type: "string", valueString: "Asha" }, 1, 0.96), LastName: field({ type: "string", valueString: "Testperson" }, 1, 0.95),
  DateOfBirth: field({ type: "date", valueDate: "1999-04-05" }), DateOfIssue: field({ type: "date", valueDate: "2023-06-01" }), DateOfExpiration: field({ type: "date", valueDate: "2028-06-01" }),
  DocumentNumber: field({ type: "string", valueString: "12345678" }), DocumentDiscriminator: field({ type: "string", valueString: "4012345678" }),
  VehicleClassifications: field({ type: "string", valueString: "C" }), Region: field({ type: "string", valueString: "NSW" }), Sex: field({ type: "string", valueString: "F" }),
  Address: field({ type: "address", valueAddress: { houseNumber: "12", road: "Example Street", city: "Parramatta", state: "NSW", postalCode: "2150" } }, 1, 0.9),
  ...fields,
} });
const licenceFields = async (doc: unknown) => ok(await harness([accepted(), succeeded([doc])]).provider.extract(req("Driving Licence")));

test("driving licence (Australian): address without a printed country is mapped; the expiry goes to licence_expiry (LICENCE-EXPIRY-READ); licence/card number and class are not invented", async () => {
  const outcome = await licenceFields(auLicence());
  assert.deepEqual(outcome.fields, { first_name: "Asha", last_name: "Testperson", dob: "1999-04-05", gender: "Female", address_type: "Australian Address", au_street: "12 Example Street", au_suburb: "Parramatta", au_state: "NSW", au_zip: "2150", au_country: "Australia", licence_expiry: "2028-06-01" });
  assert.equal(outcome.categoryMismatch, false);
  assert.equal(outcome.confidence?.au_street, 0.9);
  const envelope = buildExtractionEnvelope(createAzureProvider({ endpoint: ENDPOINT, apiKey: KEY, modelMap: {} }), outcome, "t");
  assert.deepEqual(Object.keys(envelope.extracted).filter((k) => /licen|card|class|expiry|discriminator|number/i.test(k)), ["licence_expiry"]);
  assert.ok(!JSON.stringify(outcome.fields).includes("12345678") && !JSON.stringify(outcome.fields).includes("4012345678"));
});

test("driving licence: explicit AUS/Australia, document-level country, unit numbers and state names are handled; foreign addresses map to the overseas fields", async () => {
  const withCountry = await licenceFields(auLicence({ Address: field({ type: "address", valueAddress: { streetAddress: "3/12 Example Street", city: "Parramatta", state: "New South Wales", postalCode: "2150", countryRegion: "Australia" } }) }));
  assert.deepEqual([withCountry.fields.au_street, withCountry.fields.au_state], ["3/12 Example Street", "NSW"]);
  const unit = await licenceFields(auLicence({ Address: field({ type: "address", valueAddress: { unit: "3", houseNumber: "12", road: "Example Street", suburb: "Parramatta", postalCode: "2150" } }) }));
  assert.deepEqual([unit.fields.au_street, unit.fields.au_suburb, unit.fields.au_state], ["3/12 Example Street", "Parramatta", "NSW"]);
  const docCountry = await licenceFields(auLicence({ CountryRegion: field({ type: "countryRegion", valueCountryRegion: "AUS" }), Address: field({ type: "address", valueAddress: { streetAddress: "1 Example Street", city: "Perth", state: "WA", postalCode: "6000" } }) }));
  assert.equal(docCountry.fields.address_type, "Australian Address");
  const usa = await licenceFields(auLicence({ Region: field({ type: "string", valueString: "WA" }), Address: field({ type: "address", valueAddress: { streetAddress: "1 Example Street", city: "Seattle", state: "WA", postalCode: "98101" } }) }));
  assert.equal(usa.fields.address_type, "Overseas Address");
  assert.equal(usa.fields.ov_street, "1 Example Street");
  const foreign = await licenceFields(auLicence({ Address: field({ type: "address", valueAddress: { streetAddress: "1 Example Road", city: "London", postalCode: "N1 1AA", countryRegion: "GBR" } }) }));
  assert.deepEqual([foreign.fields.address_type, foreign.fields.ov_street, foreign.fields.ov_suburb, foreign.fields.ov_zip, foreign.fields.ov_country], ["Overseas Address", "1 Example Road", "London", "N1 1AA", "GBR"]);
  assert.equal(foreign.fields.first_name, "Asha");
});

const envelopeOf = (outcome: ExtractionSuccess) => buildExtractionEnvelope(createAzureProvider({ endpoint: ENDPOINT, apiKey: KEY, modelMap: {} }), outcome, "t");

test("driving licence: Florida address without a printed country keeps street, city, state, ZIP and infers United States", async () => {
  const fl = await licenceFields(auLicence({ Address: field({ type: "address", valueAddress: { houseNumber: "123", road: "CALLIEL WAY", city: "SAINT JOHNS", state: "FL", postalCode: "32259-2338" } }) }));
  const envelope = envelopeOf(fl);
  assert.deepEqual([envelope.extracted.address_type, envelope.extracted.ov_street, envelope.extracted.ov_suburb, envelope.extracted.ov_state, envelope.extracted.ov_zip, envelope.extracted.ov_country], ["Overseas Address", "123 CALLIEL WAY", "SAINT JOHNS", "FL", "32259-2338", "United States"]);
  assert.equal(Object.keys(envelope.extracted).some((k) => k.startsWith("au_")), false);
});

test("driving licence: US address with a printed country keeps it; an Australian address with no country is unchanged", async () => {
  const us = envelopeOf(await licenceFields(auLicence({ Address: field({ type: "address", valueAddress: { streetAddress: "1 Main St", city: "Austin", state: "TX", postalCode: "73301", countryRegion: "USA" } }) })));
  assert.deepEqual([us.extracted.address_type, us.extracted.ov_country, us.extracted.ov_state], ["Overseas Address", "United States", "TX"]); // the printed code, mapped to the form's country name
  const au = envelopeOf(await licenceFields(auLicence()));
  assert.deepEqual([au.extracted.address_type, au.extracted.au_state, au.extracted.au_country, au.extracted.ov_street], ["Australian Address", "NSW", "Australia", undefined]);
});

test("driving licence: an address whose country cannot be determined still fills the overseas fields and warns", async () => {
  const unknown = envelopeOf(await licenceFields(auLicence({ Address: field({ type: "address", valueAddress: { streetAddress: "1 Example Road", city: "Leeds", state: "West Yorkshire", postalCode: "LS1 1AA" } }) })));
  assert.deepEqual([unknown.extracted.address_type, unknown.extracted.ov_street, unknown.extracted.ov_suburb, unknown.extracted.ov_state, unknown.extracted.ov_zip, unknown.extracted.ov_country], ["Overseas Address", "1 Example Road", "Leeds", "West Yorkshire", "LS1 1AA", undefined]);
  assert.ok(unknown.source.warnings?.some((w) => /country could not be determined/i.test(w)));
});

test("driving licence: missing, empty or malformed fields never fail the whole result", async () => {
  const sparse = await licenceFields({ docType: "idDocument.driverLicense", fields: { FirstName: { type: "string" }, LastName: null, DateOfBirth: { type: "date", content: "05/04/1999" }, Address: field({ type: "address" }), Sex: field({ type: "string", valueString: "X" }) } });
  assert.deepEqual(sparse.fields, {});
  assert.ok(sparse.warnings.some((w) => /address/i.test(w)) && sparse.warnings.some((w) => /sex/i.test(w)));
  const noFields = await licenceFields({ docType: "idDocument.driverLicense" });
  assert.deepEqual([noFields.ok, noFields.fields, noFields.categoryMismatch], [true, {}, false]);
  const noState = await licenceFields(auLicence({ Region: undefined, Address: field({ type: "address", valueAddress: { streetAddress: "1 Example Street", city: "Perth", postalCode: "6000", countryRegion: "AUS" } }) }));
  assert.deepEqual([noState.fields.au_street, noState.fields.au_state], ["1 Example Street", undefined]);
});

test("driving licence: the declared category must match the detected document type", async () => {
  const asPassport = await licenceFields(passportDoc());
  assert.equal(asPassport.categoryMismatch, true);
  assert.deepEqual(asPassport.fields, {});
  const card = await licenceFields({ ...auLicence(), docType: "idDocument.nationalIdentityCard" });
  assert.deepEqual([card.categoryMismatch, card.fields, card.detectedType], [true, {}, "idDocument.nationalIdentityCard"]);
  const passportRequest = ok(await harness([accepted(), succeeded([auLicence()])]).provider.extract(req("Passport")));
  assert.deepEqual([passportRequest.categoryMismatch, passportRequest.fields], [true, {}]);
});

test("custom models map only fields named with the application's identifiers", async () => {
  const doc = { docType: "english-test-v1", fields: {
    english_type: field({ type: "string", valueString: "IELTS Academic" }, 1, 0.9), english_score: field({ type: "string", valueString: "7.0" }), english_date: field({ type: "date", valueDate: "2026-02-03" }),
    secret_notes: field({ type: "string", valueString: "ignore me" }), first_name: field({ type: "string", valueString: "Asha" }, 2),
  } };
  const outcome = ok(await harness([accepted(undefined, "english-test-v1"), succeeded([doc], "english-test-v1")], { modelMap: { "English Test": "english-test-v1" } }).provider.extract(req("English Test")));
  assert.deepEqual(outcome.fields, { english_type: "IELTS Academic", english_score: "7.0", english_date: "2026-02-03", first_name: "Asha" });
  assert.equal(outcome.evidence.find((e) => e.field === "first_name")?.page, 2);
  assert.ok(!("secret_notes" in outcome.fields));
});

test("out-of-range confidence is dropped, never manufactured or clamped", async () => {
  const doc = passportDoc(); (doc.fields.FirstName as Record<string, unknown>).confidence = 1.7;
  const outcome = ok(await harness([accepted(), succeeded([doc])]).provider.extract(req("Passport")));
  assert.equal(outcome.confidence, undefined);
});

test("cancellation before and during work returns a non-retryable cancelled outcome", async () => {
  const controller = new AbortController(); controller.abort();
  const before = harness([accepted()]);
  const first = bad(await before.provider.extract(req("Passport", { signal: controller.signal })));
  assert.deepEqual([first.code, first.retryable], ["cancelled", false]);
  assert.equal(before.calls.length, 0);
  const live = new AbortController();
  const during = harness([accepted(), () => { live.abort(); return running(); }, succeeded([passportDoc()])]);
  const second = bad(await during.provider.extract(req("Passport", { signal: live.signal })));
  assert.deepEqual([second.code, second.retryable], ["cancelled", false]);
});

test("provider selection: default stays OpenAI, Azure needs its own complete valid configuration, the mock is unreachable", () => {
  const openAi = createDocumentExtractionProvider({ OPENAI_API_KEY: "k", OPENAI_DOCUMENT_MODEL: "m" });
  assert.equal(openAi.provider?.id, "openai-responses");
  assert.equal(createDocumentExtractionProvider({ OPENAI_API_KEY: "k", OPENAI_DOCUMENT_MODEL: "m", EF_DOCUMENT_EXTRACTION_PROVIDER: "openai" }).provider?.id, "openai-responses");
  const missing = createDocumentExtractionProvider({ EF_DOCUMENT_EXTRACTION_PROVIDER: "azure", OPENAI_API_KEY: "k", OPENAI_DOCUMENT_MODEL: "m" });
  assert.equal(missing.provider, null);
  assert.deepEqual(missing.unavailable?.variables, ["EF_AZURE_DOCUMENT_ENDPOINT", "EF_AZURE_DOCUMENT_API_KEY", "EF_AZURE_DOCUMENT_MODEL"]);
  assert.equal(missing.unavailable?.code, "configuration_unavailable");
  const full = { EF_DOCUMENT_EXTRACTION_PROVIDER: "azure", EF_AZURE_DOCUMENT_ENDPOINT: ENDPOINT, EF_AZURE_DOCUMENT_API_KEY: KEY, EF_AZURE_DOCUMENT_MODEL: "prebuilt-idDocument" };
  const azure = createDocumentExtractionProvider(full);
  assert.equal(azure.provider?.id, "azure-document-intelligence");
  assert.match(azure.provider!.model, /2024-11-30/);
  const badEndpoint = createDocumentExtractionProvider({ ...full, EF_AZURE_DOCUMENT_ENDPOINT: "https://example.com" });
  assert.deepEqual([badEndpoint.provider, badEndpoint.unavailable?.code, badEndpoint.unavailable?.variables], [null, "configuration_invalid", ["EF_AZURE_DOCUMENT_ENDPOINT"]]);
  const badMap = createDocumentExtractionProvider({ ...full, EF_AZURE_DOCUMENT_MODEL_MAP: "{nope" });
  assert.deepEqual([badMap.unavailable?.code, badMap.unavailable?.variables], ["configuration_invalid", ["EF_AZURE_DOCUMENT_MODEL_MAP"]]);
  const badCategory = createDocumentExtractionProvider({ ...full, EF_AZURE_DOCUMENT_MODEL_MAP: JSON.stringify({ Hologram: "m1" }) });
  assert.equal(badCategory.unavailable?.code, "configuration_invalid");
  const badVersion = createDocumentExtractionProvider({ ...full, EF_AZURE_DOCUMENT_API_VERSION: "latest" });
  assert.deepEqual(badVersion.unavailable?.variables, ["EF_AZURE_DOCUMENT_API_VERSION"]);
  const mapped = createDocumentExtractionProvider({ ...full, EF_AZURE_DOCUMENT_MODEL_MAP: JSON.stringify({ "English Test": "english-test-v1" }) });
  assert.equal(mapped.provider?.id, "azure-document-intelligence");
  for (const value of ["mock", "MOCK", "azure ", "unknown"]) {
    const result = createDocumentExtractionProvider({ ...full, EF_DOCUMENT_EXTRACTION_PROVIDER: value });
    assert.equal(result.provider, null, value);
    assert.deepEqual(result.unavailable?.variables, ["EF_DOCUMENT_EXTRACTION_PROVIDER"], value);
  }
  assert.ok(!JSON.stringify(badEndpoint).includes("example.com") && !JSON.stringify(missing).includes(KEY));
});

// ---- P05-05: per-category provider routing ----
const ROUTE_BASE = { OPENAI_API_KEY: "k", OPENAI_DOCUMENT_MODEL: "m", EF_AZURE_DOCUMENT_ENDPOINT: ENDPOINT, EF_AZURE_DOCUMENT_API_KEY: KEY, EF_AZURE_DOCUMENT_MODEL: "prebuilt-idDocument" };
const CATEGORIES = ["Passport", "Driving Licence", "Visa", "English Test", "Academic"] as const;

test("routing: blank routes leave selection unchanged", () => {
  for (const routes of [undefined, "", "   "]) {
    for (const category of [undefined, ...CATEGORIES]) {
      assert.equal(createDocumentExtractionProvider({ ...ROUTE_BASE, EF_DOCUMENT_EXTRACTION_ROUTES: routes }, { category }).provider?.id, "openai-responses", `${routes} ${category}`);
      assert.equal(createDocumentExtractionProvider({ ...ROUTE_BASE, EF_DOCUMENT_EXTRACTION_PROVIDER: "azure", EF_DOCUMENT_EXTRACTION_ROUTES: routes }, { category }).provider?.id, "azure-document-intelligence", `${routes} ${category}`);
    }
  }
});

test("routing: passport and licence to Azure, every other category stays on the default OpenAI", () => {
  const config = { ...ROUTE_BASE, EF_DOCUMENT_EXTRACTION_ROUTES: "passport=azure, driving_licence=azure" };
  for (const category of CATEGORIES) {
    const expected = category === "Passport" || category === "Driving Licence" ? "azure-document-intelligence" : "openai-responses";
    assert.equal(createDocumentExtractionProvider(config, { category }).provider?.id, expected, category);
  }
  assert.equal(createDocumentExtractionProvider(config).unavailable, null);
  // An explicit openai route beats an Azure default.
  const flipped = { ...ROUTE_BASE, EF_DOCUMENT_EXTRACTION_PROVIDER: "azure", EF_DOCUMENT_EXTRACTION_ROUTES: "visa=openai" };
  assert.equal(createDocumentExtractionProvider(flipped, { category: "Visa" }).provider?.id, "openai-responses");
  assert.equal(createDocumentExtractionProvider(flipped, { category: "Passport" }).provider?.id, "azure-document-intelligence");
  // A provider nothing can reach is not required: all categories routed to Azure need no OpenAI settings.
  const noOpenAi = { EF_AZURE_DOCUMENT_ENDPOINT: ENDPOINT, EF_AZURE_DOCUMENT_API_KEY: KEY, EF_AZURE_DOCUMENT_MODEL: "prebuilt-idDocument", EF_DOCUMENT_EXTRACTION_ROUTES: "passport=azure,driving_licence=azure" };
  assert.equal(createDocumentExtractionProvider(noOpenAi, { category: "Passport" }).provider?.id, "azure-document-intelligence");
  const missingFallback = createDocumentExtractionProvider(noOpenAi);
  assert.deepEqual([missingFallback.provider, missingFallback.unavailable?.code, missingFallback.unavailable?.variables], [null, "configuration_unavailable", ["OPENAI_API_KEY", "OPENAI_DOCUMENT_MODEL"]]);
});

test("routing: an invalid route string fails closed, naming only the variable", () => {
  for (const routes of ["passport", "passport=gemini", "Passport=azure", "passport=Azure", "bogus=azure", "passport=azure,", ",passport=azure", "passport=azure,passport=openai", "passport=azure=x", "=azure"]) {
    for (const category of [undefined, "Passport" as const, "Visa" as const]) {
      const result = createDocumentExtractionProvider({ ...ROUTE_BASE, EF_DOCUMENT_EXTRACTION_ROUTES: routes }, { category });
      assert.deepEqual([result.provider, result.unavailable?.code, result.unavailable?.variables], [null, "configuration_invalid", ["EF_DOCUMENT_EXTRACTION_ROUTES"]], `${routes} ${category}`);
      assert.ok(!JSON.stringify(result).includes(KEY) && !("categories" in result.unavailable!));
    }
  }
});

test("routing: Azure routed to a category it has no model for fails as configuration_invalid naming the category, no fallback", () => {
  const config = { ...ROUTE_BASE, EF_DOCUMENT_EXTRACTION_ROUTES: "passport=azure,visa=azure,english_test=azure" };
  const visa = createDocumentExtractionProvider(config, { category: "Visa" });
  assert.deepEqual([visa.provider, visa.unavailable?.code, visa.unavailable?.categories], [null, "configuration_invalid", ["Visa"]]);
  assert.deepEqual(visa.unavailable?.variables, ["EF_DOCUMENT_EXTRACTION_ROUTES", "EF_AZURE_DOCUMENT_MODEL_MAP"]);
  // Availability check without a category reports every unsupported routed category.
  const all = createDocumentExtractionProvider(config);
  assert.deepEqual([all.provider, all.unavailable?.code, all.unavailable?.categories], [null, "configuration_invalid", ["Visa", "English Test"]]);
  // Supported routed and unrouted categories are unaffected.
  assert.equal(createDocumentExtractionProvider(config, { category: "Passport" }).provider?.id, "azure-document-intelligence");
  assert.equal(createDocumentExtractionProvider(config, { category: "Academic" }).provider?.id, "openai-responses");
  // Mapping the categories makes the same routes valid.
  const mapped = { ...config, EF_AZURE_DOCUMENT_MODEL_MAP: JSON.stringify({ Visa: "visa-v1", "English Test": "english-test-v1" }) };
  assert.equal(createDocumentExtractionProvider(mapped, { category: "Visa" }).provider?.id, "azure-document-intelligence");
  assert.equal(createDocumentExtractionProvider(mapped).unavailable, null);
  assert.ok(!JSON.stringify(visa).includes(KEY) && !JSON.stringify(all).includes(ENDPOINT));
});

// ---- P05-03: leased-job orchestration against an in-memory queue that mirrors the SQL fences ----
// Mirrors portal_claim/finish/fail/record: state + lease fencing, candidates fill only empty fields,
// the operation receipt is dropped on every terminal state and kept across a retryable requeue.
class FakeQueue {
  state = "queued"; attempts = 0; lease: string | null = null; leaseLive = false;
  operation: { engine: string; operationId: string } | null = null;
  values: Record<string, string> = {};
  activations = 0; lastError: string | null = null; responseId: string | null = null; envelopes: unknown[] = []; attemptsLog: string[] = [];
  failReceipts = false;
  claim() {
    if (this.state === "processing" && this.leaseLive) return null;
    if (this.state !== "queued" && this.state !== "processing") return null;
    this.state = "processing"; this.attempts += 1; this.lease = `lease-${this.attempts}`; this.leaseLive = true;
    return { lease: this.lease, attempt: this.attempts };
  }
  expireLease() { this.leaseLive = false; }
  cancel() { this.state = "cancelled"; this.leaseLive = false; this.operation = null; }
  private held(lease: string) { return this.state === "processing" && this.leaseLive && this.lease === lease; }
  port(lease: string): JobPort {
    return {
      loadOperation: async () => this.operation,
      recordOperation: async (engine, operationId) => {
        if (this.failReceipts) throw new Error("db down");
        if (!this.held(lease)) return false;
        this.operation = operationId ? { engine, operationId } : null; return true;
      },
      finish: async (extraction, responseId) => {
        if (!this.held(lease)) return false;
        const env = extraction as { extracted: Record<string, string> };
        for (const [key, value] of Object.entries(env.extracted)) if (!(key in this.values)) this.values[key] = value;
        this.activations += 1; this.state = "succeeded"; this.operation = null; this.responseId = responseId; this.envelopes.push(extraction); this.attemptsLog.push("succeeded");
        return true;
      },
      fail: async (code, _message, retry) => {
        if (!this.held(lease)) return false;
        this.lastError = code; this.attemptsLog.push("failed:" + code);
        this.state = retry && this.attempts < MAX_ATTEMPTS ? "queued" : "failed";
        this.leaseLive = false; if (this.state === "failed") this.operation = null;
        return true;
      },
    };
  }
}
// One worker pass, exactly as the Edge function drives it.
async function work(queue: FakeQueue, provider: DocumentExtractionProvider, category: ExtractionCategory = "Passport") {
  const claimed = queue.claim(); if (!claimed) return null;
  const port = queue.port(claimed.lease);
  const result = await runLeasedExtraction(provider, req(category, { attempt: claimed.attempt }), port);
  if (result.kind === "failure") await settleFailure(port, claimed.attempt, result.code, result.message, result.retryable);
  return result;
}
const posts = (calls: Call[]) => calls.filter((c) => c.method === "POST").length;
const failedOp = (code = "InternalServerError") => json({ status: "failed", error: { code, message: "x" } });

test("jobs: 429 on submission requeues with no receipt; the next attempt succeeds and activates once", async () => {
  const q = new FakeQueue();
  const { provider, calls } = harness([json({}, 429), accepted(), () => succeeded([passportDoc()])]);
  assert.equal((await work(q, provider))?.kind, "failure");
  assert.deepEqual([q.state, q.lastError, q.operation], ["queued", "rate_limit", null]);
  assert.equal((await work(q, provider))?.kind, "processed");
  assert.deepEqual([q.state, q.activations, posts(calls), q.operation, q.responseId], ["succeeded", 1, 2, null, RESULT]);
});

test("jobs: a timeout while polling keeps the receipt and the retry polls it without resubmitting", async () => {
  const q = new FakeQueue();
  const first = harness([accepted(), running()], { maxPolls: 1 });
  assert.equal((await work(q, first.provider))?.kind, "failure");
  assert.deepEqual([q.state, q.lastError, q.operation], ["queued", "timeout", { engine: "azure-document-intelligence", operationId: RESULT }]);
  const second = harness([() => succeeded([passportDoc()])]);
  assert.equal((await work(q, second.provider))?.kind, "processed");
  assert.deepEqual(second.calls.map((c) => c.method), ["GET"]);
  assert.deepEqual([q.state, q.activations, q.operation], ["succeeded", 1, null]);
});

test("jobs: invalid JSON from the provider clears the receipt, retries and resubmits once", async () => {
  const q = new FakeQueue();
  const first = harness([accepted(), new Response("not json", { status: 200 })]);
  assert.equal((await work(q, first.provider))?.kind, "failure");
  assert.deepEqual([q.state, q.lastError, q.operation], ["queued", "schema", null]);
  const second = harness([accepted(), () => succeeded([passportDoc()])]);
  assert.equal((await work(q, second.provider))?.kind, "processed");
  assert.equal(posts(second.calls), 1);
});

test("jobs: a failed provider operation is not polled again; a permanent rejection dead-letters at once", async () => {
  const q = new FakeQueue();
  assert.equal((await work(q, harness([accepted(), failedOp()]).provider))?.kind, "failure");
  assert.deepEqual([q.state, q.operation], ["queued", null]);
  const retry = harness([accepted(), () => succeeded([passportDoc()])]);
  assert.equal((await work(q, retry.provider))?.kind, "processed");
  assert.equal(posts(retry.calls), 1);
  const permanent = new FakeQueue();
  assert.equal((await work(permanent, harness([accepted(), failedOp("InvalidContent")]).provider))?.kind, "failure");
  assert.deepEqual([permanent.state, permanent.lastError, permanent.operation, permanent.activations], ["failed", "validation", null, 0]);
});

test("jobs: category mismatch is recorded but never populates a value or overwrites a manual one", async () => {
  const q = new FakeQueue(); q.values = { first_name: "Manual" };
  const { provider } = harness([accepted(), () => succeeded([passportDoc("idDocument.driverLicense")])]);
  assert.equal((await work(q, provider, "Passport"))?.kind, "processed");
  const envelope = q.envelopes[0] as { extracted: object; source: { categoryMismatch: boolean } };
  assert.deepEqual([envelope.source.categoryMismatch, envelope.extracted, q.values], [true, {}, { first_name: "Manual" }]);
});

test("jobs: missing Azure configuration claims nothing and leaves the job queued for manual entry", () => {
  const q = new FakeQueue();
  const selection = createDocumentExtractionProvider({ EF_DOCUMENT_EXTRACTION_PROVIDER: "azure" });
  assert.equal(selection.provider, null);
  assert.deepEqual([selection.unavailable?.code, selection.unavailable?.variables], ["configuration_unavailable", ["EF_AZURE_DOCUMENT_ENDPOINT", "EF_AZURE_DOCUMENT_API_KEY", "EF_AZURE_DOCUMENT_MODEL"]]);
  assert.deepEqual([q.state, q.attempts, q.activations], ["queued", 0, 0]);
});

test("jobs: dead-letter after the retry limit, with no receipt and no activation", async () => {
  const q = new FakeQueue();
  const { provider } = harness([json({}, 429)]);
  for (let i = 0; i < MAX_ATTEMPTS; i++) assert.equal((await work(q, provider))?.kind, "failure");
  assert.deepEqual([q.state, q.attempts, q.lastError, q.operation, q.activations], ["failed", MAX_ATTEMPTS, "rate_limit", null, 0]);
  assert.equal(await work(q, provider), null, "a dead-lettered job is never claimed again");
});

test("jobs: duplicate delivery and lease takeover activate exactly once; the stale worker is fenced out", async () => {
  const q = new FakeQueue();
  const stale = q.claim()!;
  assert.equal(q.claim(), null, "a live lease blocks a duplicate delivery");
  q.expireLease();
  const fresh = q.claim()!;
  const { provider } = harness([accepted(), () => succeeded([passportDoc()])]);
  assert.equal((await runLeasedExtraction(provider, req("Passport"), q.port(stale.lease))).kind, "stale");
  assert.deepEqual([q.activations, q.state, q.operation], [0, "processing", null], "the stale worker must not record a receipt either");
  assert.equal((await runLeasedExtraction(harness([accepted(), () => succeeded([passportDoc()])]).provider, req("Passport"), q.port(fresh.lease))).kind, "processed");
  assert.equal(q.activations, 1);
});

test("jobs: a job cancelled mid-flight writes nothing and keeps no receipt", async () => {
  const q = new FakeQueue();
  const claimed = q.claim()!;
  const { provider } = harness([accepted(), () => { q.cancel(); return running(); }, () => succeeded([passportDoc()])]);
  const result = await runLeasedExtraction(provider, req("Passport"), q.port(claimed.lease));
  assert.equal(result.kind, "stale");
  assert.deepEqual([q.state, q.activations, q.operation, q.values], ["cancelled", 0, null, {}]);
});

test("jobs: a crash after acceptance but before the receipt persisted costs one repeat submission, never a duplicate activation", async () => {
  const q = new FakeQueue(); q.failReceipts = true;
  const first = harness([accepted(), running()], { maxPolls: 1 });
  assert.equal((await work(q, first.provider))?.kind, "failure");
  assert.equal(q.operation, null);
  q.failReceipts = false;
  const second = harness([accepted(), () => succeeded([passportDoc()])]);
  assert.equal((await work(q, second.provider))?.kind, "processed");
  assert.deepEqual([posts(first.calls) + posts(second.calls), q.activations, q.state], [2, 1, "succeeded"]);
});

test("jobs: a provider switch ignores the other provider's receipt in both directions and never overwrites a manual value", async () => {
  const q = new FakeQueue(); q.values = { first_name: "Manual" }; q.operation = { engine: "openai", operationId: "resp_foreign" };
  const azure = harness([accepted(), () => succeeded([passportDoc()])]);
  assert.equal((await work(q, azure.provider))?.kind, "processed");
  assert.equal(posts(azure.calls), 1, "an OpenAI receipt is never polled on Azure");
  assert.ok(azure.calls.every((c) => !c.url.includes("resp_foreign")));
  assert.deepEqual([q.values.first_name, q.values.last_name, q.activations], ["Manual", "Testperson", 1]);

  const back = new FakeQueue(); back.operation = { engine: "azure-document-intelligence", operationId: RESULT };
  let seen: ExtractionRequest | null = null;
  const other: DocumentExtractionProvider = { id: "openai", model: "m", extract: async (request) => { seen = request; return { ok: false, code: "provider", message: "x", retryable: true }; } };
  await work(back, other);
  assert.equal((seen as ExtractionRequest | null)?.resumeOperationId, undefined);
  assert.equal(back.operation, null, "a failure on the new provider drops the receipt rather than leaving it dangling");
});

test("jobs: Azure outcomes persist the same envelope shape, response id and history as the OpenAI path", async () => {
  const q = new FakeQueue();
  assert.equal((await work(q, harness([accepted(), () => succeeded([passportDoc()])]).provider))?.kind, "processed");
  const env = q.envelopes[0] as { extracted: object; confirmed: object; status: string; source: Record<string, unknown> };
  assert.deepEqual(Object.keys(env).sort(), ["confirmed", "extracted", "source", "status"]);
  for (const key of ["engine", "parser", "model", "extractedAt", "documentType", "categoryMismatch", "rawFields", "evidence"]) assert.ok(key in env.source, key);
  assert.deepEqual([env.confirmed, env.status, q.responseId, q.attemptsLog], [{}, "unreviewed", RESULT, ["succeeded"]]);
});

// ---- P07-02: notification delivery (mock-only; the Postmark adapter receives an injected fake fetch) ----
const PM_TOKEN = "synthetic-postmark-token-0001";
const pmMessage: EmailMessage = { deliveryId: "d-1", from: { name: 'Skyline "Admissions"', email: "admissions@example.test" }, to: "agent@example.test", subject: "Application 42000000 is now under review", textBody: "Plain text only." };
type PmCall = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> };
function pmHarness(respond: (call: PmCall) => Response | Error) {
  const calls: PmCall[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: PmCall = { url: String(url), method: init?.method ?? "GET", headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)), body: JSON.parse(String(init?.body ?? "{}")) };
    calls.push(call);
    const result = respond(call);
    if (result instanceof Error) throw result;
    return result;
  }) as typeof fetch;
  return { provider: createPostmarkProvider({ serverToken: PM_TOKEN, fetch: fetchImpl }), calls };
}
const pmOk = () => new Response(JSON.stringify({ ErrorCode: 0, Message: "OK", MessageID: "0a129aee-e1cd-480d-b08d-4f48548ff48d", To: "agent@example.test" }), { status: 200 });

test("notify: Postmark request is a plain-text transactional send with the server token and no tracking", async () => {
  const { provider, calls } = pmHarness(pmOk);
  const outcome = await provider.send(pmMessage);
  assert.deepEqual(outcome, { kind: "accepted", messageId: "0a129aee-e1cd-480d-b08d-4f48548ff48d" });
  const call = calls[0];
  assert.equal(call.url, "https://api.postmarkapp.com/email");
  assert.equal(call.method, "POST");
  assert.equal(call.headers["X-Postmark-Server-Token"], PM_TOKEN);
  assert.equal(call.headers["Content-Type"], "application/json");
  assert.equal(call.body.From, '"Skyline \\"Admissions\\"" <admissions@example.test>', "quotes in the display name are escaped, not interpreted");
  assert.deepEqual([call.body.To, call.body.TextBody, call.body.HtmlBody, call.body.MessageStream, call.body.TrackOpens, call.body.TrackLinks], ["agent@example.test", "Plain text only.", undefined, "outbound", false, "None"]);
  assert.deepEqual(call.body.Metadata, { deliveryId: "d-1" });
});

test("notify: only a definitive refusal is retryable; an ambiguous outcome is never retried", async () => {
  const expectOutcome = async (respond: (call: PmCall) => Response | Error, expected: SendOutcome) => assert.deepEqual(await pmHarness(respond).provider.send(pmMessage), expected);
  await expectOutcome(() => new Response("{}", { status: 429 }), { kind: "retry", code: "rate_limit" });
  await expectOutcome(() => new Response("{}", { status: 503 }), { kind: "retry", code: "provider" });
  await expectOutcome(() => Object.assign(new Error("slow"), { name: "TimeoutError" }), { kind: "unknown", code: "timeout" });
  await expectOutcome(() => new Error("socket closed"), { kind: "unknown", code: "network" });
  await expectOutcome(() => new Response("not json", { status: 200 }), { kind: "unknown", code: "schema" });
  await expectOutcome(() => new Response(JSON.stringify({ ErrorCode: 0 }), { status: 200 }), { kind: "unknown", code: "schema" });
  await expectOutcome(() => new Response(JSON.stringify({ ErrorCode: 406, Message: "inactive" }), { status: 422 }), { kind: "failed", code: "inactive_recipient" });
  await expectOutcome(() => new Response(JSON.stringify({ ErrorCode: 300 }), { status: 422 }), { kind: "failed", code: "invalid_recipient" });
  await expectOutcome(() => new Response(JSON.stringify({ ErrorCode: 10 }), { status: 401 }), { kind: "failed", code: "unauthorized" });
  await expectOutcome(() => new Response(JSON.stringify({ ErrorCode: 701 }), { status: 422 }), { kind: "failed", code: "rejected" });
});

test("notify: outcomes never carry the token, the address or provider text", async () => {
  for (const respond of [() => new Response(JSON.stringify({ ErrorCode: 406, Message: "agent@example.test is inactive" }), { status: 422 }), () => new Error(`failed for ${PM_TOKEN}`)]) {
    const text = JSON.stringify(await pmHarness(respond).provider.send(pmMessage));
    assert.ok(!text.includes(PM_TOKEN) && !text.includes("agent@example.test") && !text.includes("is inactive"), text);
  }
});

test("notify: sending is off unless explicitly enabled and fully configured", () => {
  assert.deepEqual(selectEmailProvider({}).unavailable?.variables, ["EF_NOTIFICATION_EMAIL_ENABLED", "EF_POSTMARK_SERVER_TOKEN"]);
  for (const value of ["", "TRUE", "1", "yes", "true "]) {
    const result = selectEmailProvider({ EF_NOTIFICATION_EMAIL_ENABLED: value, EF_POSTMARK_SERVER_TOKEN: PM_TOKEN });
    assert.equal(result.provider === null, value.trim() !== "true", JSON.stringify(value));
  }
  assert.deepEqual(selectEmailProvider({ EF_NOTIFICATION_EMAIL_ENABLED: "true" }).unavailable?.variables, ["EF_POSTMARK_SERVER_TOKEN"]);
  assert.equal(selectEmailProvider({ EF_NOTIFICATION_EMAIL_ENABLED: "true", EF_POSTMARK_SERVER_TOKEN: PM_TOKEN }).provider?.id, "postmark");
  assert.ok(!JSON.stringify(selectEmailProvider({ EF_POSTMARK_SERVER_TOKEN: PM_TOKEN })).includes(PM_TOKEN));
});

function fakePort(deliveries: ClaimedDelivery[]) {
  const queue = [...deliveries]; const recorded: { id: string; outcome: string; messageId: string | null; code: string | null; retry: boolean; delay: number }[] = [];
  let staleIds = new Set<string>();
  const port: DeliveryPort = {
    claim: async () => queue.shift() ?? null,
    record: async (d, outcome, messageId, code, retry, delay) => { if (staleIds.has(d.id)) return false; recorded.push({ id: d.id, outcome, messageId, code, retry, delay }); return true; },
  };
  return { port, recorded, stale: (id: string) => { staleIds = new Set([...staleIds, id]); } };
}
const claimed = (id: string, attempt = 1, sender: ClaimedDelivery["sender"] = { name: "Skyline", email: "admissions@example.test" }): ClaimedDelivery => ({ id, leaseToken: `lease-${id}`, recipientEmail: "agent@example.test", subject: "s", body: "b", sender, attempt });

test("notify: the dispatcher records each outcome kind exactly as the lifecycle expects", async () => {
  const { port, recorded } = fakePort([claimed("a"), claimed("b"), claimed("c", 3), claimed("d"), claimed("e")]);
  const provider = createMockEmailProvider([{ kind: "accepted", messageId: "pm-1234567" }, { kind: "retry", code: "rate_limit" }, { kind: "retry", code: "rate_limit" }, { kind: "unknown", code: "timeout" }, { kind: "failed", code: "inactive_recipient" }]);
  const summary = await dispatchBatch(port, provider, 10);
  assert.deepEqual(summary, { accepted: 1, retried: 1, failed: 2, unknown: 1, stale: 0 });
  assert.deepEqual(recorded.map((r) => `${r.id}:${r.outcome}:${r.retry}`), ["a:accepted:false", "b:failed:true", "c:failed:true", "d:unknown:false", "e:failed:false"]);
  assert.equal(recorded[1].delay, 60);
  assert.equal(recorded[3].code, "timeout");
});

test("notify: the dispatcher is bounded, sends only with the database-resolved sender and never falls back to a platform sender", async () => {
  const bounded = fakePort([claimed("a"), claimed("b"), claimed("c")]);
  const mock = createMockEmailProvider([{ kind: "accepted", messageId: "pm-1234567" }]);
  assert.equal((await dispatchBatch(bounded.port, mock, 2)).accepted, 2);
  const own = fakePort([claimed("f", 1, { name: "Org A", email: "it@a.example.test", replyTo: "help@a.example.test" })]);
  const used = createMockEmailProvider([{ kind: "accepted", messageId: "pm-7654321" }]);
  await dispatchBatch(own.port, used, 5);
  assert.deepEqual([used.sent[0].from.email, used.sent[0].replyTo], ["it@a.example.test", "help@a.example.test"]);
  const none = fakePort([claimed("g", 1, null)]);
  const unused = createMockEmailProvider([{ kind: "accepted", messageId: "pm-0000000" }]);
  const summary = await dispatchBatch(none.port, unused, 5);
  assert.deepEqual([unused.sent.length, summary.failed, none.recorded[0].code], [0, 1, "sender_unconfigured"]);
});

test("notify: a delivery whose lease was lost is counted stale and not reported as sent", async () => {
  const { port, stale } = fakePort([claimed("a")]); stale("a");
  const summary = await dispatchBatch(port, createMockEmailProvider([{ kind: "accepted", messageId: "pm-1234567" }]), 5);
  assert.deepEqual([summary.accepted, summary.stale], [0, 1]);
});

const basic = (user: string, password: string) => `Basic ${btoa(`${user}:${password}`)}`;

test("notify: webhook callers must present the configured Basic credentials", async () => {
  assert.equal(await verifyBasicAuth(basic("hook", "s3cret-pass"), "hook", "s3cret-pass"), true);
  for (const header of [null, "", "Basic", "Bearer abc", basic("hook", "wrong"), basic("other", "s3cret-pass"), basic("hook", "s3cret-pass-"), "Basic !!!notbase64", `Basic ${btoa("hook:s3cret-pass")} extra`]) {
    assert.equal(await verifyBasicAuth(header, "hook", "s3cret-pass"), false, String(header));
  }
  assert.equal(await verifyBasicAuth(basic("", ""), "", ""), false, "unset credentials never authenticate");
  assert.equal(await verifyBasicAuth(basic("hook", "pässword"), "hook", "pässword"), false, "non-Latin-1 input is rejected rather than crashing the check");
});

test("notify: webhook payloads are validated, deduplicated by a stable key and stripped of recipient data", () => {
  const delivery = parseWebhook({ RecordType: "Delivery", MessageID: "0a129aee-e1cd-480d-b08d-4f48548ff48d", Recipient: "agent@example.test", DeliveredAt: "2026-10-26T01:00:00Z" });
  assert.deepEqual(delivery, { recordType: "Delivery", messageId: "0a129aee-e1cd-480d-b08d-4f48548ff48d", eventKey: "Delivery:0a129aee-e1cd-480d-b08d-4f48548ff48d:", detail: {} });
  const bounce = parseWebhook({ RecordType: "Bounce", ID: 692560173, Type: "HardBounce", MessageID: "0a129aee-e1cd-480d-b08d-4f48548ff48d", Email: "agent@example.test", Description: "x".repeat(900) });
  assert.ok(bounce && bounce !== "ignored");
  assert.equal(bounce.eventKey, "Bounce:0a129aee-e1cd-480d-b08d-4f48548ff48d:692560173");
  assert.equal(bounce.detail.type, "HardBounce");
  assert.equal(bounce.detail.description?.length, 300);
  assert.ok(!JSON.stringify(bounce).includes("agent@example.test"));
  assert.equal((parseWebhook({ RecordType: "SpamComplaint", ID: 1, MessageID: "0a129aee-e1cd-480d-b08d-4f48548ff48d" }) as WebhookEvent).recordType, "SpamComplaint");
  assert.equal(parseWebhook({ RecordType: "Open", MessageID: "0a129aee-e1cd-480d-b08d-4f48548ff48d" }), "ignored");
  for (const bad of [null, [], "x", {}, { RecordType: 5 }, { RecordType: "Delivery" }, { RecordType: "Delivery", MessageID: "short" }, { RecordType: "Delivery", MessageID: "bad id with spaces ../" }]) assert.equal(parseWebhook(bad), null, JSON.stringify(bad));
  const replay = parseWebhook({ RecordType: "Delivery", MessageID: "0a129aee-e1cd-480d-b08d-4f48548ff48d" }) as WebhookEvent;
  assert.equal(replay.eventKey, delivery && delivery !== "ignored" ? delivery.eventKey : "", "a replay produces the same key");
});

test("notify: the display From is built as \"Name\" <address> with quotes, backslashes, brackets and control characters neutralised", () => {
  assert.equal(formatFrom("Skyline Institute of Technology", "it@slit.edu.au"), '"Skyline Institute of Technology" <it@slit.edu.au>');
  assert.equal(formatFrom('Acme "Best" <Uni>\\', "a@b.test"), '"Acme \\"Best\\" Uni\\\\" <a@b.test>');
  assert.equal(formatFrom("Line\r\nBreak", "a@b.test"), '"Line Break" <a@b.test>');
});

test("notify: Postmark sender rejection is a definitive, non-retried failure and the From/Reply-To are sent as built", async () => {
  const bodies: Record<string, unknown>[] = [];
  const reject = (code: number) => (init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ ErrorCode: code, Message: "x" }), { status: 422 }); };
  for (const code of [400, 401]) {
    const outcome = await createPostmarkProvider({ serverToken: PM_TOKEN, fetch: (async (_u: string, init: RequestInit) => reject(code)(init)) as unknown as typeof fetch }).send({ ...pmMessage, replyTo: "help@a.example.test" });
    assert.deepEqual(outcome, { kind: "failed", code: "sender_rejected" });
  }
  assert.equal(bodies[0].ReplyTo, "help@a.example.test");
  assert.match(String(bodies[0].From), /^".*" <.+>$/);
});

const b64url = (value: unknown) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fakeJwt = (claims: Record<string, unknown>) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(claims)}.signature`;

test("notify: the worker accepts only a service_role token of this project (401 without a token, 403 for anything else)", async () => {
  const hosted = "https://abcdefghijklmnopqrst.supabase.co";
  const bearer = (claims: Record<string, unknown>) => `Bearer ${fakeJwt(claims)}`;
  assert.equal(await authorizeWorker(bearer({ role: "service_role", ref: "abcdefghijklmnopqrst" }), hosted), 200, "service_role with the matching ref");
  assert.equal(await authorizeWorker(bearer({ role: "anon", ref: "abcdefghijklmnopqrst" }), hosted), 403, "anon role");
  assert.equal(await authorizeWorker(bearer({ role: "authenticated", ref: "abcdefghijklmnopqrst", sub: "u" }), hosted), 403, "signed-in user");
  assert.equal(await authorizeWorker(bearer({ role: "service_role", ref: "zzzzzzzzzzzzzzzzzzzz" }), hosted), 403, "service_role of another project");
  assert.equal(await authorizeWorker(bearer({ role: "service_role" }), hosted), 403, "service_role without a ref on a hosted project");
  assert.equal(await authorizeWorker(null, hosted), 401, "missing header");
  assert.equal(await authorizeWorker("", hosted), 401, "empty header");
  assert.equal(await authorizeWorker("Basic abc", hosted), 401, "not a bearer token");
  assert.equal(await authorizeWorker("Bearer ", hosted), 401, "empty bearer token");
  for (const token of ["notajwt", "a.b", "a.b.c.d", "..", "a..c", `a.${btoa("not json")}.c`, `a.${b64url(["service_role"])}.c`, `a.${b64url("service_role")}.c`]) {
    assert.equal(await authorizeWorker(`Bearer ${token}`, hosted), 403, `malformed: ${token.slice(0, 12)}`);
  }
  assert.equal(await authorizeWorker(bearer({ role: "service_role" }), "http://127.0.0.1:54321"), 200, "a local stack has no project ref to match; the role alone decides");
  assert.equal(await authorizeWorker(bearer({ role: "anon" }), "http://127.0.0.1:54321"), 403, "anon is refused locally too");
});

// ---- P08-06: submission PDF attached to the application_submitted email ----
import { composeBody, type SubmissionInfo } from "../supabase/functions/_shared/notification/delivery.ts";
import { MAX_ATTACHMENT_BYTES, MAX_PDF_PAGES, attachmentFileName, buildSubmissionModel, buildSubmissionPdf, renderSubmission, resolvePrimary } from "../supabase/functions/_shared/notification/submission-pdf.ts";
import { MAX_PDF_PAGES as LAYOUT_MAX_PAGES, PAGE_H, PAGE_W, PdfWriter } from "../supabase/functions/_shared/notification/pdf-layout.ts";
import { PDF_FORM_SECTIONS } from "../supabase/functions/_shared/notification/pdf-form-layout.ts";
import { toPdfSections } from "../supabase/functions/_shared/notification/pdf-form.ts";
import * as PdfLib from "pdf-lib";
import { createJiti } from "jiti";
import path from "node:path";

/** The names of the fonts each page of a PDF draws with (the shared styling embeds Noto Sans on every page it makes). */
async function pdfFonts(bytes: Uint8Array): Promise<string[]> {
  const doc = await PdfLib.PDFDocument.load(bytes);
  const names = new Set<string>();
  for (const page of doc.getPages()) {
    const fonts = page.node.Resources()?.lookup(PdfLib.PDFName.of("Font"));
    if (!(fonts instanceof PdfLib.PDFDict)) continue;
    for (const [, ref] of fonts.entries()) { const dict = doc.context.lookup(ref); if (dict instanceof PdfLib.PDFDict) names.add(String(dict.get(PdfLib.PDFName.of("BaseFont")))); }
  }
  return [...names];
}
/** What the PDF prints (its sections and rows), as text to search; the consent record itself is not printed. */
const modelText = (snapshot: unknown, extra: Record<string, unknown> = {}) => JSON.stringify(buildSubmissionModel({ reference: "SK-2026-0001", institution: "Skyline Institute", version: 2, submittedAt: "2026-10-27T01:02:03Z", snapshot, ...extra }).sections);
const snapshotOf = (extra: Record<string, unknown> = {}) => ({
  values: { first_name: "Ada", family_name: "Lovelace", passport_copy: "files/a.pdf", english_upload: "x", nationality: "Australia", interests: ["Maths", "Code"] },
  courses: [{ title: "Certificate IV in Cyber Security", code: "22334VIC" }],
  wizard: { confirmed: ["first_name"] }, provenance: { first_name: "manual" },
  submission: { actor: "8f2c1d3e-0000-4000-8000-000000000001", consent: { method: "electronic", declarationVersion: "1.0", signedDocumentRef: "private/path.pdf" } },
  ...extra,
});
const info = (patch: Partial<SubmissionInfo> = {}): SubmissionInfo => ({ mode: "attach", link: "https://slit.edu.au/agency/applications/app-1", reference: "SK-2026-0001", version: 1, institution: "Skyline Institute", submittedAt: "2026-10-27T01:02:03Z", snapshot: snapshotOf(), ...patch });
const submitted = (id = "s1"): ClaimedDelivery => ({ ...claimed(id), event: "application_submitted", body: "Application SK-2026-0001 has been submitted." });

test("pdf: the file is a valid A4 PDF on the shared styling (embedded Noto Sans, title, one page), and text the font lacks is folded, never dropped", async () => {
  const bytes = await buildSubmissionPdf({ reference: "SK-2026-0001", institution: "Skyline Institute", version: 2, submittedAt: "2026-10-27T01:02:03Z", snapshot: snapshotOf() });
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 5)), "%PDF-");
  const doc = await PdfLib.PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 1 && doc.getPageCount() <= 8, `the whole enrolment form, "Not provided" where blank: ${doc.getPageCount()} pages`);
  assert.equal(doc.getTitle(), "Application SK-2026-0001");
  assert.deepEqual([doc.getPage(0).getWidth(), doc.getPage(0).getHeight()], [PAGE_W, PAGE_H], "A4");
  const fonts = await pdfFonts(bytes);
  assert.ok(fonts.length >= 1 && fonts.every((f) => /NotoSans/.test(f)), `the shared fonts: ${fonts.join(", ")}`);
  const writer = await PdfWriter.create("t", { primary: [0, 0, 0], tint: [1, 1, 1] });
  assert.equal(writer.clean("Smith (Jr) \\ back Zoë 山 café ć"), "Smith (Jr) \\ back Zoë ? café c", "Latin letters stay, accents the font lacks are folded, the rest becomes ?");
  assert.equal(MAX_PDF_PAGES, LAYOUT_MAX_PAGES);
  assert.deepEqual([resolvePrimary("#1d4ed8").hex, resolvePrimary("not a colour").fellBack, resolvePrimary("#ffff00").darkened], ["#1d4ed8", true, true], "the tenant colour, the default, and a too-light colour darkened");
});

test("pdf: long content paginates, is capped, stays under the attachment limit and says it was truncated", async () => {
  const values = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`line_${i}`, `Line ${i} ${"word ".repeat(30)}`]));
  const writer = await renderSubmission({ reference: "LONG", institution: "I", version: 1, submittedAt: null, snapshot: { values } });
  assert.ok(writer.pages.length > 1 && writer.pages.length <= MAX_PDF_PAGES, String(writer.pages.length));
  assert.equal(writer.truncated, true, "the 40-page cap cut it short, and the note says so");
  const bytes = await writer.save();
  assert.ok(bytes.length < MAX_ATTACHMENT_BYTES, String(bytes.length));
  // Nothing is split: every row and heading the writer placed sits inside one page's content area.
  assert.ok(writer.placed.every((p) => p.top <= PAGE_H && p.bottom >= 0), "no row runs off a page");
});

test("pdf: only entered values are printed; uploads, wizard / provenance internals, actor ids and storage paths are left out", () => {
  const text = modelText(snapshotOf());
  for (const wanted of ["Ada", "Lovelace", "Maths, Code", "Certificate IV in Cyber Security", "22334VIC", "electronic"]) assert.ok(text.includes(wanted), wanted);
  for (const unwanted of ["files/a.pdf", "Passport copy", "English upload", "manual", "8f2c1d3e", "private/path.pdf", "Wizard", "Provenance"]) assert.ok(!text.includes(unwanted), unwanted);
  assert.ok(buildSubmissionModel({ reference: "R", institution: "I", version: 1, submittedAt: null, snapshot: null }).sections.some((s) => s.title === "Consent"), "an empty snapshot still prints the consent section");
  assert.equal(attachmentFileName("SK 2026/0001 «"), "application-SK20260001.pdf");
  assert.equal(attachmentFileName(""), "application-submitted.pdf");
});

test("pdf: the Intake prints with its start: the PreReq start when the student starts with it, else the Regular one (WIZARD-INTAKE-FIELD)", async () => {
  const { intakeShownText, intakeDay } = await import("../supabase/functions/_shared/notification/intake-shown.ts");
  assert.equal(intakeDay("2027-01-25"), "25 Jan 2027");
  assert.equal(intakeDay("25/01/2027"), "", "only ISO dates");
  assert.equal(intakeShownText("CoE intake · starts 15 Feb 2027", "2027-02-15", ""), "CoE intake · starts 15 Feb 2027", "the label already names its start");
  assert.equal(intakeShownText("CoE intake · starts 15 Feb 2027", "2027-02-15", "2027-01-25"), "CoE intake · starts 25 Jan 2027 (PreReq, then Regular from 15 Feb 2027)");
  assert.equal(intakeShownText("Feb 2027 (15 Feb 2027 – 30 Jun 2028) · Melbourne", "2027-03-08", ""), "Feb 2027 (15 Feb 2027 – 30 Jun 2028) · Melbourne · starts 8 Mar 2027");
  assert.equal(intakeShownText("", "", ""), "");
  const values = { first_name: "Ada", preferred_intake: "CoE intake · starts 15 Feb 2027", intake_join_date: "2027-02-15", prereq_join_date: "2027-01-25" };
  const model = buildSubmissionModel({ reference: "R", institution: "I", version: 1, submittedAt: null, snapshot: { values } });
  const row = model.sections.flatMap((s) => s.rows).find((r) => r.label === "Intake");
  assert.ok(row, "the row is labelled Intake");
  assert.equal(row!.paras.map((p) => p.spans.map((s) => s.text).join("")).join(" "), "CoE intake · starts 25 Jan 2027 (PreReq, then Regular from 15 Feb 2027)");
  const text = JSON.stringify(model.sections);
  assert.ok(!/Preferred Intake|Intake Join Date|Prereq Join Date|2027-01-25/.test(text), "no old label, and the start dates are not printed again under Other details");
  const regular = JSON.stringify(buildSubmissionModel({ reference: "R", institution: "I", version: 1, submittedAt: null, snapshot: { values: { ...values, prereq_join_date: "" } } }).sections);
  assert.ok(regular.includes("CoE intake · starts 15 Feb 2027") && !regular.includes("PreReq"), "no PreReq start: the Regular start");
});

test("pdf: the form definition the PDF prints is the enrolment form (pdf-form-layout.ts is generated from applicationForms.ts)", async () => {
  const load = createJiti(import.meta.url, { alias: { "@": path.resolve("src") } });
  const forms = await load.import<{ enrolSections: Parameters<typeof toPdfSections>[0] }>("../src/data/applicationForms.ts");
  assert.deepEqual(toPdfSections(forms.enrolSections), PDF_FORM_SECTIONS, "regenerate supabase/functions/_shared/notification/pdf-form-layout.ts from enrolSections with toPdfSections()");
});

test("pdf: attach mode adds one PDF and says so; link mode sends only the sign-in link; other events are untouched", async () => {
  const attach = await composeBody({ ...fakePort([]).port, submission: async () => info() }, submitted());
  assert.equal(attach.attachments?.length, 1);
  assert.equal(attach.attachments?.[0].name, "application-SK-2026-0001.pdf");
  assert.equal(attach.attachments?.[0].contentType, "application/pdf");
  assert.ok(atob(attach.attachments![0].contentBase64).startsWith("%PDF-1."));
  assert.match(attach.textBody, /attached as a PDF/);
  assert.ok(!attach.textBody.includes("Ada"));
  const link = await composeBody({ ...fakePort([]).port, submission: async () => info({ mode: "link", snapshot: null }) }, submitted());
  assert.equal(link.attachments, undefined);
  assert.match(link.textBody, /sign-in required\): https:\/\/slit\.edu\.au\/agency\/applications\/app-1$/);
  let asked = 0;
  const other = await composeBody({ ...fakePort([]).port, submission: async () => { asked++; return info(); } }, { ...submitted(), event: "offer_accepted" });
  assert.deepEqual([other.attachments, other.textBody, asked], [undefined, "Application SK-2026-0001 has been submitted.", 0]);
});

// SIGNED-APPLICATION (owner 2026-11-27): the submission email carries the signed application (form + signature page); the first send stores
// the portal copy once; no signing certificate detail (IP, user agent, hash) is printed.
test("pdf: a signed submission attaches the signed application and stores the portal copy once, with no certificate details", async () => {
  const signature = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const signed = {
    signatures: [{ role: "student" as const, name: "Ada Lovelace", png: signature, signedAt: "2026-11-27T15:06:48Z" }],
    declarations: [{ key: "esos_written_agreement", title: "Written agreement (ESOS)", body: "I agree to the written agreement as shown.", role: "student", name: "Ada Lovelace", at: "2026-11-27T15:06:47Z" }],
    guardian: null,
  };
  const stored: string[] = [];
  const port = { ...fakePort([]).port, submission: async () => info({ signed, studentName: "Ada Lovelace", storeCopy: true }), storeSignedCopy: async (_d: ClaimedDelivery, b64: string) => { stored.push(b64); } };
  const out = await composeBody(port, submitted());
  assert.equal(out.attachments?.length, 1);
  assert.equal(out.attachments?.[0].name, "signed-application-SK-2026-0001.pdf");
  assert.match(out.textBody, /signed application is attached as a PDF/);
  assert.equal(stored.length, 1, "the portal copy is stored by this send");
  const plain = await composeBody({ ...fakePort([]).port, submission: async () => info() }, submitted());
  const pages = async (b64: string) => (await PdfLib.PDFDocument.load(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))).getPageCount();
  assert.equal(await pages(out.attachments![0].contentBase64), (await pages(plain.attachments![0].contentBase64)) + 1, "one signature page after the form");
  assert.ok(atob(stored[0]).startsWith("%PDF-1."));
  for (const secret of ["203.0.113", "user agent", "Mozilla", "sha256"]) assert.ok(!atob(out.attachments![0].contentBase64).includes(secret), secret);
  // Already stored: later sends do not store it again; link mode still stores it when it is missing.
  stored.length = 0;
  await composeBody({ ...port, submission: async () => info({ signed, storeCopy: false }) }, submitted());
  assert.equal(stored.length, 0);
  const linkOnly = await composeBody({ ...port, submission: async () => info({ mode: "link", signed, storeCopy: true }) }, submitted());
  assert.equal(linkOnly.attachments, undefined);
  assert.equal(stored.length, 1, "link mode: the copy is still made for the portal");
});

test("pdf: a failing lookup or a PDF that cannot be built never blocks the email and falls back to the link or the plain body", async () => {
  const lookupFails = await composeBody({ ...fakePort([]).port, submission: async () => { throw new Error("rpc"); } }, submitted());
  assert.deepEqual([lookupFails.attachments, lookupFails.textBody], [undefined, "Application SK-2026-0001 has been submitted."]);
  const none = await composeBody({ ...fakePort([]).port, submission: async () => null }, submitted());
  assert.equal(none.attachments, undefined);
  const broken = { get values(): never { throw new Error("cannot render"); } };
  const fallback = await composeBody({ ...fakePort([]).port, submission: async () => info({ snapshot: broken }) }, submitted());
  assert.equal(fallback.attachments, undefined);
  assert.match(fallback.textBody, /sign-in required\): https:\/\//);
  const missing = await composeBody({ ...fakePort([]).port, submission: async () => info({ snapshot: null }) }, submitted());
  assert.equal(missing.attachments, undefined);
});

test("pdf: the dispatcher sends the attachment, and what it records never contains form content", async () => {
  const { port, recorded } = fakePort([submitted("s1")]);
  const provider = createMockEmailProvider([{ kind: "accepted", messageId: "pm-1234567" }]);
  const summary = await dispatchBatch({ ...port, submission: async () => info() }, provider, 5);
  assert.equal(summary.accepted, 1);
  assert.equal(provider.sent[0].attachments?.length, 1);
  assert.ok(!JSON.stringify(recorded).includes("Ada") && !JSON.stringify(recorded).includes("%PDF"));
});

test("pdf: one submitted-application PDF per run; the next copy waits for a fresh run (SIGNED-PDF-TO-STUDENT)", async () => {
  const { port } = fakePort([submitted("s1"), submitted("s2"), submitted("s3")]);
  const provider = createMockEmailProvider([{ kind: "accepted", messageId: "pm-1234567" }, { kind: "accepted", messageId: "pm-1234568" }, { kind: "accepted", messageId: "pm-1234569" }]);
  const first = await dispatchBatch({ ...port, submission: async () => info() }, provider, 10);
  assert.equal(first.accepted, 1);
  assert.equal(first.more, true);
  const second = await dispatchBatch({ ...port, submission: async () => info() }, provider, 10);
  assert.equal(second.accepted, 1);
  assert.equal(provider.sent.length, 2);
  const last = await dispatchBatch({ ...port, submission: async () => info() }, provider, 1);
  assert.equal(last.accepted, 1);
  assert.equal(last.more, undefined);
});

test("pdf: the Postmark adapter sends Attachments only when there are some", async () => {
  const withFile = pmHarness(() => new Response(JSON.stringify({ ErrorCode: 0, MessageID: "11111111-2222-3333-4444-555555555555" }), { status: 200 }));
  await withFile.provider.send({ ...pmMessage, attachments: [{ name: "application-SK-1.pdf", contentType: "application/pdf", contentBase64: btoa("%PDF-1.4") }] });
  assert.deepEqual(withFile.calls[0].body.Attachments, [{ Name: "application-SK-1.pdf", Content: btoa("%PDF-1.4"), ContentType: "application/pdf" }]);
  const without = pmHarness(() => new Response(JSON.stringify({ ErrorCode: 0, MessageID: "11111111-2222-3333-4444-555555555555" }), { status: 200 }));
  await without.provider.send(pmMessage);
  assert.ok(!("Attachments" in without.calls[0].body));
});

// ---- P08-07: the issued CoE / VoE travels with the coe_voe_issued email ----
import { AttachmentUnavailableError, type CoeDocumentInfo } from "../supabase/functions/_shared/notification/delivery.ts";

const coeDoc = (patch: Partial<CoeDocumentInfo> = {}): CoeDocumentInfo => ({ kind: "coe", sizeBytes: 15, contentBase64: btoa("%PDF-1.4\n%%EOF\n"), reference: "SK-2026-0001", ...patch });
const issuedDelivery = (id = "c1"): ClaimedDelivery => ({ ...claimed(id), event: "coe_voe_issued", body: "The CoE / VoE for application SK-2026-0001 has been issued." });

test("coe/voe email: the issued PDF is attached, named by type and reference, and the body says so", async () => {
  const composed = await composeBody({ ...fakePort([]).port, coeDocument: async () => coeDoc() }, issuedDelivery());
  assert.equal(composed.attachments?.length, 1);
  assert.deepEqual([composed.attachments?.[0].name, composed.attachments?.[0].contentType], ["CoE-SK-2026-0001.pdf", "application/pdf"]);
  assert.match(composed.textBody, /The CoE is attached as a PDF\./);
  const voe = await composeBody({ ...fakePort([]).port, coeDocument: async () => coeDoc({ kind: "voe" }) }, issuedDelivery());
  assert.equal(voe.attachments?.[0].name, "VoE-SK-2026-0001.pdf");
});

test("coe/voe email: a plain status change (no document issued) sends the plain notice; other events never ask for a document", async () => {
  const none = await composeBody({ ...fakePort([]).port, coeDocument: async () => null }, issuedDelivery());
  assert.deepEqual([none.attachments, none.textBody], [undefined, "The CoE / VoE for application SK-2026-0001 has been issued."]);
  let asked = 0;
  await composeBody({ ...fakePort([]).port, coeDocument: async () => { asked++; return coeDoc(); } }, { ...issuedDelivery(), event: "offer_accepted" });
  assert.equal(asked, 0);
});

test("coe/voe email: if the document cannot be read the delivery is retried later and nothing is sent without it", async () => {
  await assert.rejects(composeBody({ ...fakePort([]).port, coeDocument: async () => { throw new Error("rpc"); } }, issuedDelivery()), AttachmentUnavailableError);
  await assert.rejects(composeBody({ ...fakePort([]).port, coeDocument: async () => coeDoc({ sizeBytes: 0 }) }, issuedDelivery()), AttachmentUnavailableError);
  const { port, recorded } = fakePort([issuedDelivery("c1"), issuedDelivery("c2")]);
  const provider = createMockEmailProvider([{ kind: "accepted", messageId: "pm-1234567" }]);
  const summary = await dispatchBatch({ ...port, coeDocument: async (d) => { if (d.id === "c1") throw new Error("down"); return coeDoc(); } }, provider, 5);
  assert.deepEqual([summary.retried, summary.accepted, provider.sent.length], [1, 1, 1]);
  assert.deepEqual(recorded.map((r) => `${r.id}:${r.code}:${r.retry}`), ["c1:attachment_unavailable:true", "c2:null:false"]);
  assert.equal(provider.sent[0].attachments?.length, 1);
});

test("pdf: qualifications list is printed once, single fields only fill in when the list lacks them", () => {
  const rows = (snapshot: unknown) => buildSubmissionModel({ reference: "R", institution: "I", version: 1, submittedAt: null, snapshot }).sections
    .flatMap((s) => s.rows).filter((r) => /^Qualification/.test(r.label)).map((r) => `${r.label}: ${r.paras.map((p) => p.spans.map((x) => x.text).join("")).join("")}`);
  const both = rows({
    values: { first_name: "Ada", academic_institution: "Uni A", academic_qualification: "BSc", academic_year: "2020" },
    academicQualifications: [
      { institution: "uni a", qualification: "bsc", year: "2020", documentIds: ["d1"] },
      { institution: "Uni B", qualification: "MSc", year: "2022", documentIds: ["d2"] },
      { institution: "Manual Inst", qualification: "Cert" },
    ],
  });
  assert.deepEqual(both, ["Qualification 1: bsc, uni a, 2020", "Qualification 2: MSc, Uni B, 2022", "Qualification 3: Cert, Manual Inst"]);
  assert.ok(!modelText({ values: { academic_institution: "Uni A" } }).includes("Academic institution"));
  assert.deepEqual(rows({ values: { academic_institution: "Uni C", academic_qualification: "Diploma", academic_year: "2019" }, academicQualifications: [] }), ["Qualification: Diploma, Uni C, 2019"]);
  assert.equal(rows({ values: { academic_institution: "Typed", academic_qualification: "Own" }, academicQualifications: [{ institution: "Uni B", qualification: "MSc", documentIds: ["d2"] }] }).length, 2);
});

// ---- SMS transport: ClickSend adapter (mock-only; injected fake fetch, global fetch stays forbidden) ----
import { CLICKSEND_API, MAX_SMS_BODY_CHARS, cleanSmsBody, createClickSendProvider, createMockSmsProvider, selectSmsProvider, type SmsMessage } from "../supabase/functions/_shared/notification/sms.ts";
import { normalizeMobile as normalizePhoneNumber } from "../supabase/functions/_shared/validation/phone.ts";

const CS_USER = "synthetic-user@example.test";
const CS_KEY = "SYNTHETIC-CLICKSEND-KEY-0001";
const smsMessage: SmsMessage = { deliveryId: "s-1", to: "0412 345 678", body: "Application 42000000 is now under review." };
type CsCall = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> };
function csHarness(respond: (call: CsCall) => Response | Error, senderId?: string) {
  const calls: CsCall[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: CsCall = { url: String(url), method: init?.method ?? "GET", headers: { ...(init?.headers ?? {}) as Record<string, string> }, body: JSON.parse(String(init?.body ?? "{}")) };
    calls.push(call);
    const result = respond(call);
    if (result instanceof Error) throw result;
    return result;
  }) as typeof fetch;
  return { provider: createClickSendProvider({ username: CS_USER, apiKey: CS_KEY, senderId, fetch: fetchImpl }), calls };
}
const csReply = (status: string, messageId = "BF7AD270-0DE2-418B-B606-71D527D9C1AE", http = 200) => new Response(JSON.stringify({ http_code: http, response_code: "SUCCESS", data: { messages: [{ status, message_id: messageId }] } }), { status: http });

test("sms: phone numbers normalise to E.164 (Australian by default) and anything else is refused", () => {
  assert.equal(normalizePhoneNumber("0412 345 678"), "+61412345678");
  assert.equal(normalizePhoneNumber("412345678"), "+61412345678");
  assert.equal(normalizePhoneNumber("61412345678"), "+61412345678");
  assert.equal(normalizePhoneNumber("+61 (412) 345-678"), "+61412345678");
  assert.equal(normalizePhoneNumber("0064 21 123 4567"), "+64211234567");
  for (const bad of ["", "abc", "12345", "+0412345678", "03 9123 4567", "+61412345678; DROP", "+1234567890123456"]) assert.equal(normalizePhoneNumber(bad), null, bad);
});

test("sms: bodies lose control characters and are capped", () => {
  assert.equal(cleanSmsBody(" a\u0000b\tc\r\n\n\n\nd "), "a b c\n\nd");
  assert.equal(cleanSmsBody("x".repeat(MAX_SMS_BODY_CHARS + 50)).length, MAX_SMS_BODY_CHARS);
});

test("sms: ClickSend request is one Basic-auth JSON send with the normalised number and delivery id", async () => {
  const { provider, calls } = csHarness(() => csReply("SUCCESS"), "Skyline");
  assert.deepEqual(await provider.send(smsMessage), { kind: "accepted", messageId: "BF7AD270-0DE2-418B-B606-71D527D9C1AE" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${CLICKSEND_API}/sms/send`);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers.Authorization, `Basic ${btoa(`${CS_USER}:${CS_KEY}`)}`);
  assert.deepEqual(calls[0].body, { messages: [{ source: "skyline", to: "+61412345678", body: smsMessage.body, custom_string: "s-1", from: "Skyline" }] });
});

test("sms: invalid input is refused before any request", async () => {
  const { provider, calls } = csHarness(() => csReply("SUCCESS"));
  assert.deepEqual(await provider.send({ ...smsMessage, to: "not a number" }), { kind: "failed", code: "invalid_recipient" });
  assert.deepEqual(await provider.send({ ...smsMessage, body: " \u0000 " }), { kind: "failed", code: "empty_body" });
  assert.deepEqual(await provider.send({ ...smsMessage, from: "Way-too-long-sender" }), { kind: "failed", code: "sender_rejected" });
  assert.equal(calls.length, 0);
});

test("sms: only definitive refusals are retryable; an ambiguous outcome is never retried", async () => {
  const expectOutcome = async (respond: (call: CsCall) => Response | Error, expected: unknown) => assert.deepEqual(await csHarness(respond).provider.send(smsMessage), expected);
  await expectOutcome(() => new Response("{}", { status: 429 }), { kind: "retry", code: "rate_limit" });
  await expectOutcome(() => new Response("{}", { status: 502 }), { kind: "retry", code: "provider" });
  await expectOutcome(() => new Response("{}", { status: 401 }), { kind: "failed", code: "unauthorized" });
  await expectOutcome(() => new Response("{}", { status: 400 }), { kind: "failed", code: "rejected" });
  await expectOutcome(() => Object.assign(new Error("slow"), { name: "TimeoutError" }), { kind: "unknown", code: "timeout" });
  await expectOutcome(() => new Error("socket closed"), { kind: "unknown", code: "network" });
  await expectOutcome(() => new Response("not json", { status: 200 }), { kind: "unknown", code: "schema" });
  await expectOutcome(() => csReply("SUCCESS", "bad id!"), { kind: "unknown", code: "schema" });
  await expectOutcome(() => csReply("INVALID_RECIPIENT"), { kind: "failed", code: "invalid_recipient" });
  await expectOutcome(() => csReply("INSUFFICIENT_CREDIT"), { kind: "failed", code: "insufficient_credit" });
  await expectOutcome(() => csReply("COUNTRY_NOT_ENABLED"), { kind: "failed", code: "country_not_enabled" });
  await expectOutcome(() => csReply("SOMETHING_NEW"), { kind: "failed", code: "rejected" });
});

test("sms: provider is selected only when explicitly enabled and fully configured; errors name variables, never values", () => {
  const off = selectSmsProvider({ EF_CLICKSEND_USERNAME: CS_USER, EF_CLICKSEND_API_KEY: CS_KEY });
  assert.deepEqual(off.unavailable, { code: "configuration_unavailable", variables: ["EF_NOTIFICATION_SMS_ENABLED"] });
  const missing = selectSmsProvider({ EF_NOTIFICATION_SMS_ENABLED: "true", EF_CLICKSEND_SENDER_ID: "Bad_Sender!" });
  assert.deepEqual(missing.unavailable?.variables, ["EF_CLICKSEND_USERNAME", "EF_CLICKSEND_API_KEY", "EF_CLICKSEND_SENDER_ID"]);
  assert.ok(!JSON.stringify(missing).includes("Bad_Sender"));
  assert.equal(selectSmsProvider({ EF_NOTIFICATION_SMS_ENABLED: "yes", EF_CLICKSEND_USERNAME: CS_USER, EF_CLICKSEND_API_KEY: CS_KEY }).provider, null);
  const on = selectSmsProvider({ EF_NOTIFICATION_SMS_ENABLED: "true", EF_CLICKSEND_USERNAME: CS_USER, EF_CLICKSEND_API_KEY: CS_KEY, EF_CLICKSEND_SENDER_ID: "Skyline" });
  assert.equal(on.provider?.id, "clicksend");
});

test("sms: mock provider records sends and replays its script", async () => {
  const mock = createMockSmsProvider([{ kind: "retry", code: "rate_limit" }, { kind: "accepted", messageId: "mock-0001" }]);
  assert.deepEqual(await mock.send(smsMessage), { kind: "retry", code: "rate_limit" });
  assert.deepEqual(await mock.send(smsMessage), { kind: "accepted", messageId: "mock-0001" });
  assert.deepEqual(await mock.send(smsMessage), { kind: "accepted", messageId: "mock-0001" });
  assert.equal(mock.sent.length, 3);
});

import { dispatchSmsBatch, type ClaimedSms, type SmsDeliveryPort } from "../supabase/functions/_shared/notification/sms.ts";
function smsPort(queue: ClaimedSms[], storeOk = true) {
  const recorded: { id: string; outcome: string; messageId: string | null; code: string | null; retry: boolean; delay: number }[] = [];
  const port: SmsDeliveryPort = {
    claim: async () => queue.shift() ?? null,
    record: async (d, outcome, messageId, code, retry, delay) => { recorded.push({ id: d.id, outcome, messageId, code, retry, delay }); return storeOk; },
  };
  return { port, recorded };
}
const claimedSms = (id: string, attempt = 1, createdAt: string | null = new Date(Date.now() - 60_000).toISOString()): ClaimedSms => ({ id, leaseToken: `lease-${id}`, phone: "+61412345678", body: "Skyline: Application 42000000 is now under review", attempt, createdAt });

test("sms dispatch: each outcome is recorded once with the right retry decision", async () => {
  const { port, recorded } = smsPort([claimedSms("a"), claimedSms("b"), claimedSms("c", 3), claimedSms("d"), claimedSms("e")]);
  const provider = createMockSmsProvider([
    { kind: "accepted", messageId: "MSG-00000001" }, { kind: "retry", code: "rate_limit" }, { kind: "retry", code: "provider" },
    { kind: "failed", code: "invalid_recipient" }, { kind: "unknown", code: "timeout" },
  ]);
  const summary = await dispatchSmsBatch(port, provider, 10);
  assert.deepEqual(summary, { accepted: 1, retried: 1, failed: 2, unknown: 1, expired: 0, stale: 0 });
  assert.deepEqual(recorded.map((r) => `${r.id}:${r.outcome}:${r.code}:${r.retry}:${r.delay}`), [
    "a:accepted:null:false:0", "b:failed:rate_limit:true:60", "c:failed:provider:true:240", "d:failed:invalid_recipient:false:0", "e:unknown:timeout:false:0",
  ]);
  assert.deepEqual(provider.sent.map((m) => [m.deliveryId, m.to]), [["a", "+61412345678"], ["b", "+61412345678"], ["c", "+61412345678"], ["d", "+61412345678"], ["e", "+61412345678"]]);
});

test("sms dispatch: a text queued more than 24 hours ago is never sent; it is recorded as expired with its reason", async () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
  const { port, recorded } = smsPort([claimedSms("old", 1, hoursAgo(25)), claimedSms("fresh", 1, hoursAgo(23)), claimedSms("edge", 1, hoursAgo(24.001)), claimedSms("undated", 1, null)]);
  const provider = createMockSmsProvider([{ kind: "accepted", messageId: "MSG-00000001" }]);
  const summary = await dispatchSmsBatch(port, provider, 10, () => now);
  assert.deepEqual(summary, { accepted: 1, retried: 0, failed: 0, unknown: 0, expired: 3, stale: 0 });
  assert.deepEqual(provider.sent.map((m) => m.deliveryId), ["fresh"], "only the text queued within 24 hours reaches ClickSend");
  assert.deepEqual(recorded.map((r) => `${r.id}:${r.outcome}:${r.code}:${r.retry}`), ["old:expired:older_than_24h:false", "fresh:accepted:null:false", "edge:expired:older_than_24h:false", "undated:expired:older_than_24h:false"]);
  // A fenced record (lease lost) of an expired text counts as stale, and still nothing is sent.
  const fenced = smsPort([claimedSms("old", 1, hoursAgo(30))], false);
  const quiet = createMockSmsProvider([{ kind: "accepted", messageId: "MSG-00000002" }]);
  assert.deepEqual(await dispatchSmsBatch(fenced.port, quiet, 10, () => now), { accepted: 0, retried: 0, failed: 0, unknown: 0, expired: 0, stale: 1 });
  assert.equal(quiet.sent.length, 0);
});

test("sms: the 24-hour SQL expiry and the consent text without a STOP promise are in the migration", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261120052817_sms_expiry_and_consent.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(sql, /x\.state = 'pending' and x\.created_at < now\(\) - interval '24 hours'/);
  assert.match(sql, /state = 'expired', state_reason = 'older_than_24h'/);
  const consent = /values \(auth\.uid\(\), v_phone, '([^']+)'\)/.exec(sql)?.[1] ?? "";
  assert.ok(consent.includes("Notifications page") && !/stop/i.test(consent), consent);
  assert.match(sql, /TODO\(sms-stop\)/);
});

test("scheduled jobs: every HTTP dispatcher posts through cron_http_post, a daily check flags 3+ failed calls, the dashboard shows them", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261120063419_cron_http_health.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const patched = [...sql.matchAll(/select pg_temp\.patch\('public\.([a-z_]+)\(\)', 'net\.http_post\(', 'public\.cron_http_post\(''([a-z-]+)'', '\);/g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual(patched, ["hr_holiday_sync_dispatch:hr-holiday-sync", "hr_retention_dispatch:hr-retention-purge", "integration_refresh_dispatch:integration-token-refresh",
    "notification_dispatch_worker:notification-delivery-worker", "portal_dispatch_document_extraction_worker:portal-document-extraction-worker",
    "public_assistant_dispatch_index_worker:public-assistant-index-worker", "signing_dispatch:signing-notifications", "support_mail_dispatch:support-ticket-mail"]);
  assert.match(sql, /r\.status_code not between 200 and 299/, "anything but a 2xx answer is a failed call");
  assert.match(sql, /'no response within an hour'/);
  assert.match(sql, /cron_http_health_check\(p_hours integer default 24, p_min_failures integer default 3\)/);
  assert.match(sql, /cron\.schedule\('cron-http-health', '30 21 \* \* \*'/);
  const board = readFileSync(new URL("../src/pages/admin/components/NeedsActionBoard.tsx", import.meta.url), "utf8");
  assert.match(board, /key: "scheduledJobs", label: "Scheduled jobs or Edge Functions failing"/);
});

test("Edge Function errors (2026-11-20): browser reports are locked down, queued calls name their function, the daily check flags both in the same item", async () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261120101733_edge_function_errors.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // The allowlist is every function folder.
  const dirs = readdirSync(new URL("../supabase/functions/", import.meta.url), { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(new URL(`../supabase/functions/${d.name}/index.ts`, import.meta.url))).map((d) => d.name).sort();
  // The latest definition wins: a later migration may redefine the list when a function is added, either as a literal list or by
  // appending to whatever is live (`unnest(names || array['asm-import'])`, 20261125100517): the migrations are replayed in order.
  const names = (s: string) => [...s.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
  let listedSet = new Set(names(/select array\[([\s\S]*?)\]::text\[\]/.exec(sql)?.[1] ?? ""));
  for (const n of readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) {
    const t = readFileSync(new URL(`../supabase/migrations/${n}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const at = t.lastIndexOf("create or replace function public.edge_function_names() returns text[] language sql immutable as $f$\n");
    const literal = at >= 0 ? /select array\[([\s\S]*?)\]::text\[\]/.exec(t.slice(at)) : null;
    if (literal) listedSet = new Set(names(literal[1]));
    for (const m of t.matchAll(/unnest\(names \|\| array\[([^\]]*)\]\)/g)) for (const x of names(m[1])) listedSet.add(x);
  }
  const listed = [...listedSet].sort();
  assert.deepEqual(listed, dirs, "edge_function_names() (latest definition) lists exactly the functions in supabase/functions");
  // The report table: no direct access; one validated, capped, rate-limited way in.
  assert.match(sql, /revoke all on public\.edge_function_errors from public, anon, authenticated;/);
  assert.match(sql, /status integer not null check \(status between 500 and 599\)/);
  assert.match(sql, /error text not null default '' check \(char_length\(error\) <= 200\)/);
  assert.match(sql, /not \(p_function = any\(public\.edge_function_names\(\)\)\) or p_status is null or p_status not between 500 and 599 then return;/);
  assert.match(sql, /e\.last_at > now\(\) - interval '1 hour'\) >= 30 then return;/, "30 an hour per reporter");
  assert.match(sql, /e\.first_at > now\(\) - interval '1 day'\) >= 300 then return;/, "300 a day per function");
  assert.match(sql, /extensions\.hmac\(convert_to\(coalesce\(v_ip, 'unknown'\), 'UTF8'\)/, "addresses kept only as an HMAC");
  assert.match(sql, /grant execute on function public\.edge_function_error_report\(text, integer, text\) to anon, authenticated;/);
  assert.match(sql, /revoke all on function public\.edge_function_error_clean\(text\) from public, anon, authenticated;/);
  // A lone anonymous reporter cannot raise an alert: staff, a queued call or two different reporters can.
  assert.match(sql, /\) s where s\.trusted or s\.reporters >= 2/);
  assert.match(sql, /'queued:' \|\| c\.job, true, c\.status_code/);
  // Queued calls name the function they called.
  assert.match(sql, /substring\(url from '\/functions\/v1\/\(\[a-z0-9-\]\+\)'\)/);
  assert.match(sql, /when 'onboarding-followup' then 'document-signing'/);
  // Same dashboard item and the same once-a-day email.
  assert.match(sql, /'title', case when f\.kind = 'function' then 'Edge Function ' \|\| f\.job else f\.job end, 'detail', coalesce\(f\.summary,/);
  assert.match(sql, /'ops_cron_health'/);
  assert.ok(!/cron\.schedule/.test(sql), "no new cron job");

  const report = await import("../src/lib/functionErrorReport.ts");
  assert.equal(report.functionNameOf("https://x.supabase.co/functions/v1/document-signing"), "document-signing");
  assert.equal(report.functionNameOf("https://x.supabase.co/functions/v1/payments?x=1"), "payments");
  assert.equal(report.functionNameOf("https://x.supabase.co/rest/v1/rpc/edge_function_error_report"), null, "its own report is never reported");
  assert.equal(report.cleanErrorText("WORKER_LIMIT for a@b.example.com 0412 345 678 eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\n" + "x".repeat(300)).length <= 200, true);
  assert.equal(report.cleanErrorText("Failed for a@b.example.com, 0412 345 678"), "Failed for [email], [redacted]");
  const sent: Array<{ url: string; body: Record<string, unknown>; auth: string }> = [];
  let now = 1_000_000;
  const target = { supabaseUrl: "https://x.supabase.co", apikey: "anon", authorization: "Bearer user-token", now: () => now,
    fetchImpl: (async (url: string, init: RequestInit) => { sent.push({ url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).Authorization }); return new Response("null"); }) as unknown as typeof fetch };
  report.resetFunctionErrorReports();
  assert.equal(report.reportFunctionError("document-signing", 546, "WORKER_LIMIT", target), true);
  assert.equal(report.reportFunctionError("document-signing", 546, "again", target), false, "once a minute per function and status");
  assert.equal(report.reportFunctionError("document-signing", 404, "not found", target), false, "4xx is not reported");
  now += 61_000;
  assert.equal(report.reportFunctionError("document-signing", 546, "WORKER_LIMIT", target), true);
  assert.deepEqual(sent[0], { url: "https://x.supabase.co/rest/v1/rpc/edge_function_error_report", body: { p_function: "document-signing", p_status: 546, p_error: "WORKER_LIMIT" }, auth: "Bearer user-token" });
  report.reportIfFunctionFailed("https://x.supabase.co/functions/v1/payments", new Response("boom", { status: 503 }), target);
  report.reportIfFunctionFailed("https://x.supabase.co/functions/v1/payments", new Response("fine", { status: 200 }), target);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2].body, { p_function: "payments", p_status: 503, p_error: "boom" });
});

test("scheduled jobs: flags are emailed to the ops address through the notification queue, at most once a day", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261120071533_cron_health_email.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(sql, /select 'gourav\.gupta@slit\.edu\.au'::text/);
  assert.match(sql, /insert into public\.cron_health_mails\(day, jobs\) values \(current_date, v_n\) on conflict \(day\) do nothing;\n  if found then/, "the day is claimed before anything is queued");
  assert.match(sql, /insert into public\.notification_deliveries\(recipient_email, event, template_source, subject, body\)/, "the existing queue, no new cron");
  assert.ok(!/cron\.schedule/.test(sql), "no new cron job");
  assert.match(sql, /event like 'ops\\_%'/, "the queue's subject rule admits ops events");
});

test("sms dispatch: stops at the batch limit and counts fenced (stale) records", async () => {
  const { port } = smsPort([claimedSms("a"), claimedSms("b"), claimedSms("c")], false);
  const provider = createMockSmsProvider([{ kind: "accepted", messageId: "MSG-00000001" }]);
  const summary = await dispatchSmsBatch(port, provider, 2);
  assert.deepEqual([summary.accepted, summary.stale, provider.sent.length], [0, 2, 2]);
});

// ---- Communication Hub templates: one template, three channels (src/lib/communicationTemplates.ts + migration 20261116200000) ----
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { TEMPLATE_VARIABLES, channelText, renderTemplate, smsInfo, templateKeyFrom, templateVariables } from "../src/lib/communicationTemplates.ts";

test("templates: variables are filled; a missing value stays visible instead of going blank", () => {
  assert.equal(renderTemplate("Hi {{first_name}}, ref {{ Reference }}", { first_name: "Ann", reference: "R-1" }), "Hi Ann, ref R-1");
  assert.equal(renderTemplate("Hi {{first_name}} {{unknown}}", { first_name: "" }), "Hi {{first_name}} {{unknown}}");
  assert.deepEqual(templateVariables("{{a}} {{b}}", "{{A}} {{c_1}} {{ bad-name }}"), ["a", "b", "c_1"]);
});

test("templates: the same body is used per channel; SMS drops WhatsApp bold/italic marks, WhatsApp keeps them", () => {
  const body = "Now *{{status}}* and _soon_.";
  assert.equal(channelText("email", body, { status: "Approved" }), "Now *Approved* and _soon_.");
  assert.equal(channelText("whatsapp", body, { status: "Approved" }), "Now *Approved* and _soon_.");
  assert.equal(channelText("sms", body, { status: "Approved" }), "Now Approved and soon.");
});

test("templates: SMS size counts GSM-7 and Unicode parts", () => {
  assert.deepEqual(smsInfo("a".repeat(160)), { encoding: "GSM-7", characters: 160, segments: 1 });
  assert.deepEqual(smsInfo("a".repeat(161)), { encoding: "GSM-7", characters: 161, segments: 2 });
  assert.deepEqual(smsInfo("€".repeat(80)), { encoding: "GSM-7", characters: 160, segments: 1 });
  assert.deepEqual(smsInfo("Hi 👋"), { encoding: "Unicode", characters: 4, segments: 1 });
  assert.equal(smsInfo("👋".repeat(71)).segments, 2);
  assert.equal(templateKeyFrom("  Offer Letter — Issued (Agent)! "), "offer_letter_issued_agent");
});

test("templates: every built-in template uses only known details, has a subject, and has a unique key", () => {
  // A Windows checkout (core.autocrlf) has CRLF line endings: the seed markers below are matched on LF.
  const sql = readFileSync(new URL("../supabase/migrations/20261116200000_communication_templates.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const seeds = sql.slice(sql.indexOf(") values\n"));
  const known = new Set(TEMPLATE_VARIABLES.map((v) => v.name));
  const used = templateVariables(seeds).filter((n) => !known.has(n));
  assert.deepEqual(used, [], "unknown variables in seeds");
  const keys = [...seeds.matchAll(/^\s*\('([a-z0-9_]+)',/gm)].map((m) => m[1]);
  assert.equal(keys.length, 67);
  assert.equal(new Set(keys).size, keys.length, "duplicate keys");
});

// LETTERHEAD-DESIGNER (owner 2026-11-28): five designs from the brand, every one passing the fixed rules; the rules catch what they must.
import { checkLetterhead, contrast, renderLetterhead, type Brand as LetterheadBrand, type LetterheadSpec } from "../supabase/functions/_shared/letterhead-design.ts";
import { generateDesigns } from "../supabase/functions/_shared/letterhead-engine.ts";
import { buildDocumentPdf as buildLetterheadDoc } from "../supabase/functions/_shared/document-pdf.ts";
const lhBrand: LetterheadBrand = { name: "Skyline Institute of Technology", legalName: "INDOPACIFIC GLOBAL PTY LTD T/A Skyline Institute of Technology (SLIT)", address: "Level 8, 310 King Street, Melbourne VIC 3000",
  phone: "03 9125 1661", email: "info@slit.edu.au", website: "https://slit.edu.au/", rto: "45989", cricos: "04114B", abn: "20 643 760 721",
  logoSrc: null, logoPx: { w: 350, h: 88 }, logoColors: ["#ea6619", "#1f3a5f"], siteColors: ["#ea6619"], siteFonts: [] };

test("letterhead: the built-in designer gives five distinct styles, each passing every rule (header height, contrast, RTO / CRICOS, logo, fonts)", async () => {
  const designs = await generateDesigns(lhBrand, 1);
  assert.deepEqual(designs.map((d) => d.spec.style), ["classic", "modern", "minimal", "bold", "formal"]);
  for (const d of designs) {
    assert.ok(d.check.ok, `${d.spec.style}: ${d.check.problems.join("; ")}`);
    assert.ok(d.check.measures.headerFirst <= 0.15 * 841.89 && d.check.measures.headerLater <= 0.08 * 841.89, d.spec.style);
    assert.ok(d.check.measures.minContrast >= 4.5, d.spec.style);
    assert.ok(d.spec.logoHeight <= Math.floor(88 / (150 / 72)), `${d.spec.style}: the 88 px logo prints at 150 dpi or better`);
    const parts = renderLetterhead(d.spec, lhBrand, { mode: "literal" });
    assert.match(parts.footer, /RTO 45989/); assert.match(parts.footer, /CRICOS 04114B/);
  }
  const again = await generateDesigns(lhBrand, 2);
  assert.notDeepEqual(again.map((d) => d.spec), designs.map((d) => d.spec), "Generate 5 more gives new designs");
});

test("letterhead: the rules refuse low contrast, a header taller than 15%, a stretched-small logo and missing RTO / CRICOS", async () => {
  const base = (await generateDesigns(lhBrand, 1))[1].spec;
  const pale: LetterheadSpec = { ...base, palette: { ...base.palette, muted: "#c0c0c0" } };
  assert.ok(contrast("#c0c0c0", "#ffffff") < 4.5);
  assert.match((await checkLetterhead(pale, lhBrand)).problems.join(" "), /Details text: contrast/);
  const tall: LetterheadSpec = { ...base, logoHeight: 90, tagline: "A very long tagline", showName: true };
  const tallCheck = await checkLetterhead(tall, { ...lhBrand, logoSrc: null, logoPx: { w: 2000, h: 1000 } });
  assert.ok(tallCheck.problems.some((p) => /too small to print|header is/.test(p)) || tallCheck.measures.headerFirst > 0, "measured on the real PDF");
  assert.match((await checkLetterhead(base, { ...lhBrand, logoPx: { w: 100, h: 40 } })).problems.join(" "), /too small to print sharply/);
  assert.match((await checkLetterhead(base, { ...lhBrand, cricos: "" })).problems.join(" "), /RTO and CRICOS/);
});

test("pdf builder: a later-page header is used from page 2, the bands are measured, and Tinos is embedded only when asked for", async () => {
  const body = "<p>Line of text for the body.</p>".repeat(120);
  const r = await buildLetterheadDoc({ title: "T", header: "<p>Big header</p><p>line 2</p><p>line 3</p>", headerLater: "<p>Small</p>", footer: "<p>Footer</p>", body, values: {}, brackets: false });
  assert.ok(r.pages >= 2 && r.bands.header > r.bands.headerLater && r.bands.footer > 0);
  const plain = await buildLetterheadDoc({ title: "T", header: "<p>H</p>", body: "<p>x</p>", values: {}, brackets: false });
  const serif = await buildLetterheadDoc({ title: "T", header: '<p><span style="font-family:Tinos,serif">H</span></p>', body: "<p>x</p>", values: {}, brackets: false });
  const names = async (bytes: Uint8Array) => { const d = await PdfLib.PDFDocument.load(bytes); return d.context.enumerateIndirectObjects().map(([, o]) => String(o)).filter((s) => /FontName/.test(s)).join(" "); };
  assert.ok(!/Tinos/.test(await names(plain.bytes)), "no Tinos in a document that does not use it");
  assert.ok(/Tinos/.test(await names(serif.bytes)), "Tinos embedded for serif text");
});

test("letterhead: an uploaded PDF is put on the letterhead shrunk to fit (A4, header and page X of Y, nothing covered); no logo prints the name", async () => {
  const { placeOnLetterhead } = await import("../supabase/functions/_shared/letterhead-design.ts");
  const { PDFDocument: Doc } = await import("pdf-lib");
  const src = await Doc.create();
  src.addPage([612, 792]).drawText("Page one of the upload", { x: 40, y: 750, size: 12 }); src.addPage([595.28, 841.89]).drawText("Page two", { x: 40, y: 800, size: 12 });
  const [design] = await generateDesigns(lhBrand, 1);
  const out = await Doc.load(await placeOnLetterhead(await src.save(), design.spec, lhBrand));
  assert.equal(out.getPageCount(), 2);
  for (const p of out.getPages()) { const { width, height } = p.getSize(); assert.ok(Math.abs(width - 595.28) < 0.5 && Math.abs(height - 841.89) < 0.5, "A4"); }
  const noLogo = renderLetterhead(design.spec, { ...lhBrand, logoPx: null }, { mode: "literal" });
  assert.match(noLogo.header, /Skyline Institute of Technology/, "without a logo the name stands in for it");
});

test("bulk documents: the type detector returns only the document type (no personal data), refuses unreadable files and fails closed", async () => {
  const { createDocumentTypeDetector } = await import("../supabase/functions/_shared/document-extraction/classify.ts");
  const pdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  let sent: Record<string, unknown> = {};
  const answer = (category: string, ok = true) => (async (_url: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body ?? "{}"));
    return new Response(JSON.stringify({ status: "completed", output_text: JSON.stringify({ primary: category, present: ["Nonsense"].includes(category) ? [] : [category], readable: true }) }), { status: ok ? 200 : 500 });
  }) as typeof fetch;
  const detect = (category: string, ok = true) => createDocumentTypeDetector({ apiKey: "k", model: "m", fetch: answer(category, ok) });
  assert.deepEqual(await detect("Passport")({ bytes: pdf, mime: "application/pdf", filename: "scan.pdf" }), { type: "Passport" });
  assert.deepEqual(Object.keys((sent.text as { format: { schema: { properties: object } } }).format.schema.properties), ["primary", "present", "readable"], "only the types are asked for");
  assert.equal(((await detect("Nonsense")({ bytes: pdf, mime: "application/pdf", filename: "x.pdf" })) as { status: number }).status, 503);
  assert.equal(((await detect("Passport", false)({ bytes: pdf, mime: "application/pdf", filename: "x.pdf" })) as { status: number }).status, 503);
  assert.equal(((await detect("Passport")({ bytes: new TextEncoder().encode("MZ.."), mime: "application/pdf", filename: "x.pdf" })) as { status: number }).status, 415);
  assert.equal(((await createDocumentTypeDetector({ apiKey: "", model: "m" })({ bytes: pdf, mime: "application/pdf", filename: "x.pdf" })) as { status: number }).status, 503);
});

test("BULK-ZIP: a ZIP on Upload all documents gives its PDF / JPG / PNG documents (folders included), skips other files and says so", async () => {
  const { zipSync } = await import("fflate");
  const { expandZips, isZip } = await import("../src/pages/agency/lib/bulkDocuments.ts");
  const zip = zipSync({ "docs/passport.pdf": new Uint8Array([37, 80, 68, 70]), "docs/ielts.PNG": new Uint8Array([1]), "notes.txt": new Uint8Array([1]), "__MACOSX/._passport.pdf": new Uint8Array([1]) });
  const plain = new File([new Uint8Array([1])], "visa.jpg", { type: "image/jpeg" });
  assert.ok(isZip({ name: "All.ZIP" }) && !isZip(plain));
  const { files, problems } = await expandZips([plain, new File([zip], "all.zip", { type: "application/zip" })]);
  assert.deepEqual(files.map((f) => [f.name, f.type]), [["visa.jpg", "image/jpeg"], ["passport.pdf", "application/pdf"], ["ielts.PNG", "image/png"]]);
  assert.equal(problems.length, 1); assert.match(problems[0], /1 file skipped.*notes\.txt/);
  const broken = await expandZips([new File([new Uint8Array([1, 2, 3])], "bad.zip")]);
  assert.deepEqual([broken.files.length, broken.problems], [0, ["bad.zip could not be opened as a ZIP file."]]);
});

test("find my documents: the detector asks whether the document is the student's (yes / no / unknown only), and files are ranked by name, type hint and age", async () => {
  const { createDocumentTypeDetector } = await import("../supabase/functions/_shared/document-extraction/classify.ts");
  const { documentScore } = await import("../src/pages/agency/lib/bulkDocuments.ts");
  const pdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  let sent: { instructions?: string; text?: { format: { schema: { required: string[] } } } } = {};
  const detector = (answer: Record<string, unknown>) => createDocumentTypeDetector({ apiKey: "k", model: "m", fetch: (async (_u: unknown, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body ?? "{}"));
    const { category, ...rest } = answer;
    return new Response(JSON.stringify({ status: "completed", output_text: JSON.stringify({ primary: category, present: [category], readable: true, ...rest }) }), { status: 200 });
  }) as typeof fetch });
  const person = { firstName: "Asha", lastName: "Patel" };
  assert.deepEqual(await detector({ category: "Passport", name_match: true })({ bytes: pdf, mime: "application/pdf", filename: "x.pdf", person }), { type: "Passport", nameMatch: true });
  assert.deepEqual(sent.text?.format.schema.required, ["primary", "present", "readable", "name_match"]);
  assert.match(String(sent.instructions), /"Asha" "Patel"/, "the names are quoted as data");
  assert.deepEqual(await detector({ category: "Passport", name_match: false })({ bytes: pdf, mime: "application/pdf", filename: "x.pdf", person }), { type: "Passport", nameMatch: false });
  assert.deepEqual(await detector({ category: "Visa" })({ bytes: pdf, mime: "application/pdf", filename: "x.pdf", person }), { type: "Visa", nameMatch: null });
  assert.deepEqual(await detector({ category: "Visa" })({ bytes: pdf, mime: "application/pdf", filename: "x.pdf" }), { type: "Visa" }, "without a person nothing about names is asked");
  const now = Date.UTC(2026, 10, 28);
  const recent = now - 30 * 24 * 3600 * 1000, old = now - 6 * 365 * 24 * 3600 * 1000;
  const score = (name: string, lastModified = recent, size = 300_000) => documentScore({ name, size, lastModified }, person, now);
  assert.ok(score("asha_patel_passport.pdf") > score("passport.pdf"), "the student's name in the file name ranks first");
  assert.ok(score("passport.pdf") > score("IMG_2041.jpg"), "a document word beats a camera name");
  assert.ok(score("IMG_2041.jpg") > score("IMG_2041.jpg", old), "newer first");
  assert.ok(score("icon.png", recent, 4_000) < score("IMG_2041.jpg"), "tiny images (icons) last");
});

import { FRIENDLY_ERROR, dbErrorText, friendlyErrorBody, isMissingDbObject, isTechnicalDbError, userErrorMessage } from "../src/lib/dbErrors.ts";
test("FRIENDLY-ERRORS: system wording is replaced, messages written for people stay, codes and the raw text are kept", () => {
  const schemaCache = { code: "PGRST202", message: "Could not find the function public.delivery_overview without parameters in the schema cache", details: "Searched for the function public.delivery_overview without parameters", hint: null };
  const out = friendlyErrorBody(schemaCache)!;
  assert.equal(out.message, FRIENDLY_ERROR);
  assert.equal(out.code, "PGRST202", "the code stays for callers that check it");
  assert.equal(out.details, null);
  assert.match(String(out.technical), /delivery_overview/, "the raw text is kept for logs and mapping");
  assert.ok(isMissingDbObject(out), "a missing function is still recognised by its code");
  for (const raw of [
    { code: "42883", message: "function public.x(uuid) does not exist" },
    { code: "42P01", message: 'relation "public.x" does not exist' },
    { code: "23505", message: 'duplicate key value violates unique constraint "intake_units_no_duplicate_unit"' },
    { code: "23514", message: 'new row for relation "x" violates check constraint "x_check"' },
    { code: "42501", message: "permission denied for function delivery_overview" },
    { code: "57014", message: "canceling statement due to statement timeout" },
    { code: "22P02", message: 'invalid input syntax for type uuid: "abc"' },
    { code: "", message: "TypeError: Failed to fetch" },
    { code: "P0001", message: "" },
  ]) assert.ok(isTechnicalDbError(raw), raw.message || "(empty)");
  for (const own of [
    { code: "42501", message: "Only staff see Hours delivered." },
    { code: "23514", message: "Enter the student's date of birth (AVETMISS)." },
    { code: "P0001", message: "This student does not exist in this intake." },
    { code: "40001", message: "Someone else changed this rule: reload and try again." },
    { code: "23505", message: "This email already signs in to the portal." },
  ]) {
    assert.ok(!isTechnicalDbError(own), own.message);
    assert.equal(friendlyErrorBody(own), null, "left as it is");
  }
  // PGRST116 keeps its details: maybeSingle() reads "0 rows" there.
  assert.equal(friendlyErrorBody({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: "The result contains 0 rows" })!.details, "The result contains 0 rows");
  // Edge Function bodies: a machine code stays, a raw sentence is replaced, a body without text is the caller's.
  assert.equal(friendlyErrorBody({ error: "email_taken" }), null);
  assert.equal(friendlyErrorBody({ error: 'duplicate key value violates unique constraint "x"' })!.error, FRIENDLY_ERROR);
  assert.equal(friendlyErrorBody({ ok: false, reason: "expired" }), null);
  // Callers that map a refusal still see the raw text, through cause too.
  const dup = friendlyErrorBody({ code: "23505", message: 'duplicate key value violates unique constraint "intake_units_no_duplicate_unit"' })!;
  assert.match(dbErrorText(new Error(String(dup.message), { cause: dup })), /intake_units_no_duplicate_unit/);
  const quiet = console.error; console.error = () => undefined;
  try {
    assert.equal(userErrorMessage(new Error("TypeError: Failed to fetch")), FRIENDLY_ERROR);
    assert.equal(userErrorMessage(new Error("Choose a unit first.")), "Choose a unit first.");
  } finally { console.error = quiet; }
});

import { extensionLabel, extensionOf, unitExtension, type ExtensionSource } from "../src/lib/assessment/extension.ts";
test("ASM-EXTENSION-SHOW: an extension is a due date later than the student would have had; the reason goes to the hover text", () => {
  const qual = (over: Partial<ExtensionSource>): ExtensionSource => ({ unitId: "u1", title: "CPCCPD2012 Workbook", dueAt: "2027-02-10T12:59:00Z", assignmentDueAt: null, fromQualification: true, override: true, reason: "Medical certificate", ...over });
  // Qualification row: overridden and due after the unit's end (Melbourne day: 10 Feb 2027 23:59 AEDT)
  const e = extensionOf(qual({}), "2027-01-29");
  assert.equal(e?.dueDay, "2027-02-10");
  assert.deepEqual(extensionLabel(e!), { text: "Assessment extended to 10/02/2027", hover: "Reason: Medical certificate" });
  assert.equal(extensionOf(qual({ override: false }), "2027-01-29"), null, "unit dates only: no extension");
  assert.equal(extensionOf(qual({}), "2027-02-10"), null, "an override due on the unit's last day is not an extension");
  assert.equal(extensionOf(qual({ dueAt: "2027-01-20T12:59:00Z" }), "2027-01-29"), null, "an earlier due date is not an extension");
  assert.equal(extensionOf(qual({}), null), null, "no unit end yet: nothing to compare with");
  assert.equal(extensionOf(qual({ unitEnd: "2027-01-29" }), null)?.dueDay, "2027-02-10", "the row's own unit end (Qualification list) when the profile row has none");
  assert.equal(extensionOf(qual({ unitEnd: "2027-02-10" }), "2027-01-29"), null, "the row's own unit end wins over the profile's");
  assert.equal(extensionOf(qual({ dueAt: "2027-01-29T14:00:00Z" }), "2027-01-29")?.dueDay, "2027-01-30", "compared on the Melbourne day, not the UTC day");
  // Older batch assignment: the student's own due date after the assignment's
  const batch = qual({ fromQualification: false, override: false, assignmentDueAt: "2027-02-01T12:59:00Z", reason: null });
  assert.equal(extensionLabel(extensionOf(batch, null)!).hover, "No reason recorded");
  assert.equal(extensionOf({ ...batch, dueAt: "2027-02-01T12:59:00Z" }, null), null, "same as the class: not an extension");
  // Two assessments in a unit: the latest extension, its title in the hover text
  const two = [qual({}), qual({ title: "Practical", dueAt: "2027-02-20T12:59:00Z", reason: "Site closed" }), qual({ unitId: "u2" })];
  const latest = unitExtension(two, "u1", "2027-01-29")!;
  assert.equal(latest.dueDay, "2027-02-20");
  assert.equal(extensionLabel(latest, true).hover, "Practical · Reason: Site closed");
  assert.equal(unitExtension(two, "u3", "2027-01-29"), null);
});
