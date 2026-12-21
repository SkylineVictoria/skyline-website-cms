import { refuseHosted } from "./lab/hosted-guard.mjs";
refuseHosted("test-document-extraction"); // local stack only; --allow-hosted to override (scripts/lab/hosted-guard.mjs)
import assert from "node:assert/strict";
import test from "node:test";
import { formatExtractionCandidates, hasLegacyExtractionOnly, reprocessedExtractionMetadata } from "../src/pages/agency/lib/documentExtraction.ts";

const legacy = { kind: "licence", extractedAt: "2026-10-14T08:44:58.506Z", extractedFields: ["dob"] };

test("legacy names are unavailable values, not an extraction", () => {
  assert.equal(hasLegacyExtractionOnly(legacy), true);
});

test("reprocessing preserves historical metadata and starts unreviewed", () => {
  const metadata = reprocessedExtractionMetadata(legacy, { dob: "2001-02-03" }, "2026-10-14T10:00:00.000Z");
  assert.equal(metadata.kind, "licence");
  assert.deepEqual(metadata.extractedFields, ["dob"]);
  assert.deepEqual((metadata.extraction as { extracted: unknown }).extracted, { dob: "2001-02-03" });
  assert.equal((metadata.extraction as { status: string }).status, "unreviewed");
});

test("persisted reprocess envelope survives reload and keeps confirmation separate from OCR", () => {
  const metadata = reprocessedExtractionMetadata(legacy, { dob: "2001-02-03" }, "2026-10-14T10:00:00.000Z");
  const extraction = metadata.extraction as { extracted: Record<string, string>; confirmed: Record<string, string>; status: string };
  const reloaded = JSON.parse(JSON.stringify(metadata)) as typeof metadata;
  assert.deepEqual((reloaded.extraction as typeof extraction).extracted, { dob: "2001-02-03" });
  assert.deepEqual((reloaded.extraction as typeof extraction).confirmed, {});
  assert.equal((reloaded.extraction as typeof extraction).status, "unreviewed");
});

test("failed retry preserves confirmed values and mirrors safe diagnostics", () => {
  const prior = { ...legacy, extraction: { extracted: { dob: "2001-02-03" }, confirmed: { dob: "2001-02-03" }, status: "confirmed", source: { engine: "tesseract.js", parser: "parseDocument", extractedAt: "x" } } };
  const metadata = reprocessedExtractionMetadata(prior, {}, "2026-10-14T10:00:00.000Z", { pagesProcessed: 1, recognizedCharacterCount: 0 });
  const extraction = metadata.extraction as { confirmed: Record<string, string>; status: string };
  assert.deepEqual(extraction.confirmed, { dob: "2001-02-03" });
  assert.equal(extraction.status, "confirmed");
  assert.equal((metadata.diagnostics as { pagesProcessed: number }).pagesProcessed, 1);
});

test("passport candidates retain all persisted fields and format wizard values", () => {
  const fields = formatExtractionCandidates({
    first_name: "Mihir", middle_name: "Kumar", last_name: "Example", dob: "03/02/2001",
    gender: "M", nationality: "Indian", birth_country: "India", passport_number: "A1234567", passport_expiry: "2032-12-31",
  });
  assert.deepEqual(fields, {
    first_name: "Mihir", middle_name: "Kumar", last_name: "Example", dob: "2001-02-03",
    gender: "Male", nationality: "India", birth_country: "India", passport_number: "A1234567", passport_expiry: "2032-12-31",
  });
});

test("normalises supported aliases and document-specific field names", () => {
  assert.deepEqual(formatExtractionCandidates({
    passport_issuing_country: "USA", citizenship: "GBR", nationality: "IND",
    birth_country: "Viet Nam", au_state: "New South Wales", address_type: "Australian Address",
    gender: "F",
  }), {
    issuing_country: "United States", citizenship: "United Kingdom", nationality: "India",
    birth_country: "Vietnam", au_state: "NSW", address_type: "Australian Address", gender: "Female",
  });
});

test("unrecognised select candidates are retained for manual correction only", () => {
  assert.deepEqual(formatExtractionCandidates({ nationality: "Atlantis", gender: "X", au_state: "North", address_type: "Local" }), {});
});

test("English scores retain component notation without score conversion", () => {
  assert.deepEqual(formatExtractionCandidates({
    english_type: "IELTS General Training", english_score: "7.0", english_components: "L 7.5, R 7.0, W 6.5, S 7.0",
  }), {
    english_type: "IELTS General Training", english_score: "7.0 (Overall) · L 7.5, R 7.0, W 6.5, S 7.0",
  });
});

test("English test aliases select the actual wizard options", () => {
  assert.deepEqual(formatExtractionCandidates({ english_type: "TOEFL iBT" }), { english_type: "TOEFL iBT" });
  assert.deepEqual(formatExtractionCandidates({ english_type: "Pearson PTE" }), { english_type: "PTE Academic" });
});

test("document expiry: expired, valid, expiring soon, English +2 years, missing, invalid, today", async () => {
  const { getDocumentExpiryStatus, expiryMessage, expiryLabel } = await import("../src/pages/agency/lib/documentExpiry.ts");
  const today = new Date(2026, 9, 28, 23, 59);
  assert.deepEqual(getDocumentExpiryStatus("passport", { passport_expiry: "2025-03-12" }, today), { status: "expired", date: "2025-03-12", expiresToday: false });
  assert.equal(getDocumentExpiryStatus("passport", { passport_expiry: "2030-01-01" }, today).status, "valid");
  assert.equal(getDocumentExpiryStatus("passport", { passport_expiry: "2027-03-28" }, today).status, "expiring_soon");
  assert.equal(getDocumentExpiryStatus("passport", { passport_expiry: "2027-04-29" }, today).status, "valid");
  assert.equal(getDocumentExpiryStatus("visa", { visa_stay_until: "2027-01-12" }, today).status, "expiring_soon");
  assert.equal(getDocumentExpiryStatus("visa", { visa_stay_until: "2026-10-27" }, today).status, "expired");
  assert.deepEqual(getDocumentExpiryStatus("english", { english_date: "2024-10-27" }, today), { status: "expired", date: "2026-10-27", expiresToday: false });
  assert.deepEqual(getDocumentExpiryStatus("english", { english_date: "2025-01-01" }, today), { status: "valid", date: "2027-01-01", expiresToday: false });
  assert.equal(getDocumentExpiryStatus("english", { english_date: "2024-10-28", english_valid_until: "2030-01-01" }, today).status, "valid");
  assert.equal(getDocumentExpiryStatus("english", { english_date: "2026-11-01" }, today).status, "valid");
  assert.equal(getDocumentExpiryStatus("passport", {}, today).status, "unknown");
  assert.equal(getDocumentExpiryStatus("english", {}, today).status, "unknown");
  assert.equal(getDocumentExpiryStatus("passport", { passport_expiry: "2026-02-30" }, today).status, "unknown");
  assert.equal(getDocumentExpiryStatus("visa", { visa_stay_until: "soon" }, today).status, "unknown");
  const expiresToday = getDocumentExpiryStatus("passport", { passport_expiry: "2026-10-28" }, today);
  assert.deepEqual(expiresToday, { status: "expiring_soon", date: "2026-10-28", expiresToday: true });
  assert.equal(expiryMessage("passport", expiresToday), "This passport expires today.");
  assert.equal(expiryLabel(expiresToday), "Expires today");
  assert.equal(expiryLabel(getDocumentExpiryStatus("visa", { visa_stay_until: "2027-01-12" }, today)), "Expiring soon");
  assert.equal(getDocumentExpiryStatus("english", { english_date: "2024-10-28" }, today).status, "valid");
});

test("USI: format rules, forbidden characters, case, blank, check character", async () => {
  const { validateUsi, normalizeUsi, hasForbiddenUsiCharacter, usiCheckCharacter, USI_FORMAT_MESSAGE } = await import("../supabase/functions/_shared/validation/identifiers.ts");
  // Every USI in the USI Developers Kit V5 (test outlines, Generic USI Test Data, spec samples) passes the Registry's check character.
  for (const kit of ["BNGH7C75FN", "BP6LKB3C7X", "RVJ5DM8LXJ", "PDGGW5XLXW", "DG6K5YHPP3", "U6Q8JN6UD9", "QFJEGFSBC4", "9FZSH4B7KN", "R5HQLSWS9Y", "JXH6XLHLNU",
    "4BPKTANV6J", "HB4PJBFP6Z", "K49YCFFTQG", "3TTJN9GVLQ", "4N4XCTEP9Z", "HTSU3ZNMEB", "GHACP8URE8", "UDMAWRUMPG", "UDNM3W6KUS", "HEY5DBYZHX"]) assert.equal(validateUsi(kit), "", kit);
  assert.equal(validateUsi("bngh7c75fn"), "");
  assert.equal(usiCheckCharacter("BNGH7C75F"), "N");
  assert.equal(validateUsi("BNGH7C75FM"), "");   // check character not enforced (owner, 2026-11-23)
  assert.equal(validateUsi("BNHG7C75FN"), "");   // check character not enforced
  assert.equal(validateUsi("ABCDEFGHJK"), "");
  assert.equal(validateUsi("M23U923423"), "");
  assert.equal(normalizeUsi("abcd-efgh jk99"), "ABCDEFGHJK");
  assert.equal(validateUsi(""), "");
  assert.equal(validateUsi("   "), "");
  assert.equal(validateUsi("ABCDEFGHJ"), USI_FORMAT_MESSAGE);
  assert.equal(validateUsi("ABCDEFGHJKL"), USI_FORMAT_MESSAGE);
  for (const bad of ["abcd1efghi", "ABCD0EFGHJ", "ABCDIEFGHJ", "ABCDOEFGHJ", "ABCD!EFGHJ"]) assert.equal(validateUsi(bad), USI_FORMAT_MESSAGE, bad);
  assert.equal(hasForbiddenUsiCharacter("abcd1efghi"), true);
  assert.equal(hasForbiddenUsiCharacter("abcdefghjk"), false);
});

test("USI service: TypeScript DES / TDEA against the published vectors and Node's des-ede3-cbc", async () => {
  const tdes = await import("../supabase/functions/_shared/usi/tdes.ts");
  const { createCipheriv, randomBytes } = await import("node:crypto");
  const hex = (h: string) => Uint8Array.from(Buffer.from(h.replace(/\s/g, ""), "hex"));
  const toHex = (b: Uint8Array) => Buffer.from(b).toString("hex").toUpperCase();
  // DES known answers: the FIPS 46 worked example, FIPS 81 ("Now is t"), NIST SP 800-17 variable-plaintext KAT (round 1).
  for (const [key, pt, ct] of [["133457799BBCDFF1", "0123456789ABCDEF", "85E813540F0AB405"], ["0123456789ABCDEF", "4E6F772069732074", "3FA40E8A984D4815"],
    ["0101010101010101", "8000000000000000", "95F8A5E5DD31D900"]]) {
    assert.equal(toHex(tdes.desEncryptBlock(hex(key), hex(pt))), ct, `DES E ${key}`);
    assert.equal(toHex(tdes.desDecryptBlock(hex(key), hex(ct))), pt, `DES D ${key}`);
  }
  // TDEA known answer: NIST SP 800-67 Rev. 1 Appendix B ("The qufck brown fox jump", three independent keys).
  const k = hex("0123456789ABCDEF 23456789ABCDEF01 456789ABCDEF0123");
  const blocks = [["5468652071756663", "A826FD8CE53B855F"], ["6B2062726F776E20", "CCE21C8112256FE6"], ["666F78206A756D70", "68D5C05DD9B6B900"]];
  for (const [pt, ct] of blocks) {
    assert.equal(toHex(tdes.tdeaEncryptBlock(k, hex(pt))), ct, `TDEA E ${pt}`);
    assert.equal(toHex(tdes.tdeaDecryptBlock(k, hex(ct))), pt, `TDEA D ${ct}`);
  }
  // CBC + PKCS#7 against Node's des-ede3-cbc: random keys, IVs and lengths (0 to 40 bytes, so 1 to 6 blocks).
  for (let i = 0; i < 60; i++) {
    const key = randomBytes(24), iv = randomBytes(8), data = randomBytes(i % 41);
    const c = createCipheriv("des-ede3-cbc", key, iv);
    const enc = Buffer.concat([c.update(data), c.final()]);
    assert.equal(Buffer.from(tdes.tdeaCbcDecrypt(key, iv, enc)).equals(data), true, `CBC round ${i}`);
  }
  assert.throws(() => tdes.tdeaCbcDecrypt(randomBytes(24), randomBytes(8), randomBytes(12)), /whole 8-byte blocks/);
});

test("USI service: keystore key decryption (PKCS#12 3DES) matches Node", async (t) => {
  const { existsSync, readFileSync } = await import("node:fs");
  const { createPrivateKey } = await import("node:crypto");
  const { decryptPkcs12ShroudedKey } = await import("../supabase/functions/_shared/usi/pkcs12.ts");
  const { loadUsiCredential } = await import("../supabase/functions/_shared/usi/soap.ts");
  // The kit keystore is never in the repo (gitignored): USI_KEYSTORE, docs/usi/keystore-usi.xml or the owner's download folder.
  const file = [process.env.USI_KEYSTORE, "docs/usi/keystore-usi.xml", `${process.env.USERPROFILE ?? ""}/Downloads/usi-api-test/keystore-usi.xml`].find((f) => f && existsSync(f));
  if (!file) { t.skip("kit keystore not on this machine (set USI_KEYSTORE)"); return; }
  const xml = readFileSync(file, "utf8");
  const block = xml.split("<credential ").slice(1).find((b) => b.includes('id="ABRD:27809366375_USIMachine"'))!;
  const encrypted = Buffer.from(block.match(/<protectedPrivateKey>([\s\S]*?)<\/protectedPrivateKey>/)![1].replace(/\s/g, ""), "base64");
  const kitPassword = "Password1!"; // the kit's published test password (USI Developers Kit V5)
  const mine = decryptPkcs12ShroudedKey(encrypted, kitPassword);
  const node = createPrivateKey({ key: encrypted, format: "der", type: "pkcs8", passphrase: kitPassword }).export({ type: "pkcs8", format: "der" });
  assert.equal(mine.equals(node as Buffer), true);
  assert.throws(() => decryptPkcs12ShroudedKey(encrypted, "wrong"), /password/);
  const cred = loadUsiCredential(Buffer.from(xml).toString("base64"), "ABRD:27809366375_USIMachine", kitPassword);   // base64 secret form
  assert.match(cred.validTo, /20\d\d/);
});

test("USI service: requests, replies, faults, redaction and configuration", async () => {
  const soap = await import("../supabase/functions/_shared/usi/soap.ts");
  const { createHash, createHmac } = await import("node:crypto");
  // The HMAC-SHA1 signature is over the exact SignedInfo bytes, whose digest is over the exact Timestamp bytes (as usi-test.js).
  const key = Buffer.alloc(32, 7);
  const req = soap.buildUsiRequest("VerifyUSI", soap.verifyBody("VA1803", { usi: "BNGH7C75FN", firstName: "Maryam", familyName: "O'Fredrick & Co", dateOfBirth: "1966-05-25" }),
    { token: "<saml:Assertion xmlns:saml=\"urn:oasis:names:tc:SAML:2.0:assertion\" ID=\"_t\"/>", key, str: "<o:SecurityTokenReference xmlns:o=\"x\"/>" }, "https://3pt.portal.usi.gov.au/service/v5/usiservice.svc");
  const ts = req.match(/<u:Timestamp[\s\S]*?<\/u:Timestamp>/)![0];
  const si = req.match(/<SignedInfo[\s\S]*?<\/SignedInfo>/)![0];
  assert.equal(si.match(/<DigestValue>([^<]+)</)![1], createHash("sha1").update(ts).digest("base64"));
  assert.equal(req.match(/<SignatureValue>([^<]+)</)![1], createHmac("sha1", key).update(si).digest("base64"));
  assert.match(req, /<FamilyName>O'Fredrick &amp; Co<\/FamilyName>/);
  assert.match(req, /<a:Action s:mustUnderstand="1">http:\/\/usi.gov.au\/2022\/ws\/VerifyUSI<\/a:Action>/);
  // Replies saved from 3PT (usi-test.js, 2026-11-20).
  const env = (b: string) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${b}</s:Body></s:Envelope>`;
  assert.deepEqual(soap.parseVerify(env('<VerifyUSIResponse xmlns="http://usi.gov.au/2022/ws"><USIStatus>Valid</USIStatus><FirstName>Match</FirstName><FamilyName>NoMatch</FamilyName><DateOfBirth>Match</DateOfBirth></VerifyUSIResponse>')),
    { usiStatus: "Valid", firstName: "Match", familyName: "NoMatch", singleName: null, dateOfBirth: "Match" });
  assert.equal(soap.parseVerify(env('<VerifyUSIResponse xmlns="http://usi.gov.au/2022/ws"><USIStatus>Valid</USIStatus><SingleName>Match</SingleName><DateOfBirth>Match</DateOfBirth></VerifyUSIResponse>')).singleName, "Match");
  assert.deepEqual(soap.parseLocate(env('<LocateUSIResponse xmlns="http://usi.gov.au/2022/ws"><Result>Exact</Result><USI>HEY5DBYZHX</USI><ContactDetailsMessage>x</ContactDetailsMessage></LocateUSIResponse>')),
    { result: "Exact", usi: "HEY5DBYZHX", message: "x", errors: [] });
  const failed = soap.parseCreate(env('<CreateUSIResponse xmlns="http://usi.gov.au/2022/ws"><Application><ProcessedDate>2026-11-23T00:00:00Z</ProcessedDate><ApplicationId>1</ApplicationId><Result>Failure</Result><IdentityDocumentVerified>False</IdentityDocumentVerified><Errors><Error><Code>2005</Code><Message>Failed to create USI record, multiple existing records were found.</Message></Error></Errors></Application></CreateUSIResponse>'));
  assert.deepEqual(failed, { result: "Failure", usi: null, identityDocumentVerified: "False", errors: [{ code: "2005", message: "Failed to create USI record, multiple existing records were found." }] });
  // The fault 3PT returns for a Create without a document (2026-11-23).
  const fault = soap.parseFault(env('<s:Fault><s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason><s:Text xml:lang="en-AU">The creator of this fault did not specify a Reason.</s:Text></s:Reason><s:Detail><ErrorInfo xmlns="http://usi.gov.au/2020/ws"><Code>1002</Code><Title>Generic Validation</Title><Message>DVS document must be supplied when DVS check is requested.</Message></ErrorInfo></s:Detail></s:Fault>'));
  assert.equal(fault?.code, "s:Sender");
  assert.equal(fault?.detailCode, "1002");
  assert.equal(soap.isTokenFault(fault), false);
  assert.match(soap.faultText(fault), /^USI 1002 · Generic Validation · DVS document must be supplied/);
  assert.equal(soap.isTokenFault(soap.parseFault(env('<s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>a:InvalidSecurity</s:Value></s:Subcode></s:Code><s:Reason><s:Text>x</s:Text></s:Reason></s:Fault>'))), true);
  // Redaction keeps structure and codes, drops personal, document and token data.
  const red = soap.redactUsiXml(req.replace("</VerifyUSI>", "<DVSDocument><PassportNumber>N1234567</PassportNumber></DVSDocument></VerifyUSI>"));
  for (const gone of ["Maryam", "Fredrick", "1966-05-25", "BNGH7C75FN", "N1234567", req.match(/<SignatureValue>([^<]+)</)![1]]) assert.equal(red.includes(gone), false, gone);
  assert.match(red, /<OrgCode>VA1803<\/OrgCode>/);
  // A test configuration can only reach 3PT; production only production.
  const cfg = { environment: "test" as const, keystoreXml: "<x/>", credentialId: "c", password: "p", orgCode: "VA1803",
    stsUrl: "https://softwareauthorisations.evte.ato.gov.au/R3.0/S007v1.3/service.svc", usiUrl: "https://3pt.portal.usi.gov.au/service/v5/usiservice.svc" };
  assert.equal(soap.checkUsiConfig(cfg), "");
  assert.match(soap.checkUsiConfig({ ...cfg, usiUrl: "https://portal.usi.gov.au/service/v5/usiservice.svc" }), /not a test USI address/);
  assert.match(soap.checkUsiConfig({ ...cfg, environment: "production" }), /not a production MAS-ST address/);
  assert.match(soap.checkUsiConfig({ ...cfg, orgCode: "" }), /not configured/);
  // Create always carries DVSCheckRequired true and refuses to run without a document.
  const body = soap.createBody("VA1803", { requestId: "R1", applicationId: "1", userReference: "u", firstName: "A", familyName: "B", gender: "X", dateOfBirth: "1990-01-01",
    countryOfBirthCode: "7103", townCityOfBirth: "Mumbai", countryOfResidenceCode: "1101", email: "a@b.co", mobile: "0412345678",
    nationalAddress: { address1: "1 Collins St", suburb: "MELBOURNE", state: "VIC", postcode: "3000" }, documentXml: '<DVSDocument xsi:type="VisaDocumentType"><PassportNumber>1</PassportNumber></DVSDocument>' });
  assert.match(body, /<DVSCheckRequired>true<\/DVSCheckRequired>/);
  assert.match(body, /<ContactDetails><CountryOfResidenceCode>1101<\/CountryOfResidenceCode><EmailAddress>a@b.co<\/EmailAddress><Phone><Mobile>0412345678<\/Mobile><\/Phone><NationalAddress>/);
  const client = new soap.UsiClient(cfg, (() => { throw new Error("no network in tests"); }) as typeof fetch);
  assert.throws(() => client.create({ requestId: "R", applicationId: "1", userReference: "u", gender: "X", dateOfBirth: "1990-01-01", countryOfBirthCode: "1101", townCityOfBirth: "X", countryOfResidenceCode: "1101", documentXml: "" }), /identity document is required/);
});

test("USI service: identity documents and the application's answers", async () => {
  const docs = await import("../supabase/functions/_shared/validation/usi-documents.ts");
  const person = await import("../supabase/functions/_shared/usi/person.ts");
  assert.deepEqual(docs.usiDocumentProblems("", {}), { _type: "Choose the identity document." });
  assert.equal(docs.usiDocumentXml("visa", { PassportNumber: " n 123 4567 " }), '<DVSDocument xsi:type="VisaDocumentType"><PassportNumber>N1234567</PassportNumber></DVSDocument>');
  assert.equal(docs.usiDocumentXml("visa", {}), "");
  assert.deepEqual(Object.keys(docs.usiDocumentProblems("drivers_licence", { LicenceNumber: "111111", State: "ACT" })), ["CardNumber"]);
  assert.match(docs.usiDocumentProblems("passport", { DocumentNumber: "123" }).DocumentNumber, /letters then 7 digits/);
  // Birth certificate: the state decides which dates are needed and sent.
  assert.deepEqual(Object.keys(docs.usiDocumentProblems("birth_certificate", { RegistrationNumber: "1234", RegistrationState: "QLD" })), ["RegistrationDate"]);
  assert.equal(docs.usiDocumentXml("birth_certificate", { RegistrationNumber: "1234", RegistrationState: "VIC", RegistrationDate: "2001-01-01" }),
    '<DVSDocument xsi:type="BirthCertificateDocumentType"><RegistrationNumber>1234</RegistrationNumber><RegistrationState>VIC</RegistrationState></DVSDocument>');
  assert.match(docs.usiDocumentXml("medicare", { MedicareCardNumber: "1111111111", IndividualRefNumber: "1", ExpiryDate: "2027-05", CardColour: "Green", NameLine1: "MARYAM FREDRICK" }), /<NameLine1>MARYAM FREDRICK<\/NameLine1>/);
  assert.equal(docs.USI_DOCUMENTS.length, 9);
  // Answers -> USI fields.
  assert.deepEqual(person.usiNames({ first_name: "José Maria", middle_name: "", last_name: "O’Brien-Smith" }), { firstName: "Jose Maria", middleName: undefined, familyName: "O'Brien-Smith" });
  assert.deepEqual(person.usiNames({ first_name: "", last_name: "Testsinglename" }), { singleName: "Testsinglename" });
  assert.equal(person.usiGender({ gender: "Female" }), "F");
  assert.equal(person.usiGender({ gender: "Prefer not to say" }), "X");
  assert.equal(person.usiDate("1966-05-25"), "1966-05-25");
  assert.equal(person.usiDate("25/05/1966"), "1966-05-25");
  assert.equal(person.usiDate("2001-02-30"), "");
  assert.equal(person.usiAustralianMobile("+61412345678"), "0412345678");
  assert.equal(person.usiAustralianMobile("+919876543210"), null);
  assert.equal(person.usiCreateMobile("+919876543210"), "919876543210");
  assert.equal(person.usiTownOfBirth({ place_of_birth: "Ahmedabad, Gujarat" }), "Ahmedabad");
  assert.equal(person.usiState("Victoria"), "VIC");
  const list = [{ code: "1101", name: "Australia" }, { code: "7103", name: "India" }, { code: "2102", name: "United Kingdom, Channel Islands and Isle of Man" }];
  assert.equal(person.usiCountryCode("india", list), "7103");
  assert.equal(person.usiCountryCode("United Kingdom", list), "2102");
  assert.equal(person.usiCountryCode("Atlantis", list), "");
  assert.deepEqual(person.usiVerifyInput({ first_name: "A", last_name: "", dob: "" }).problems, ["the date of birth"]);
  // USI-MISMATCH-DETAIL: exactly what VerifyUSI is sent (no middle name); supabase/tests/application_student_signs.sql checks the database
  // copy (public.usi_sent_values) gives the same for these answers.
  const sent = (v: Record<string, string>) => { const i = person.usiVerifyInput(v); return person.usiVerifySent(i.names, i.dateOfBirth); };
  assert.deepEqual(sent({ first_name: "José Maria", middle_name: "Ann", last_name: "O’Brien-Smith", dob: "2001-03-12" }), { firstName: "Jose Maria", familyName: "O'Brien-Smith", dateOfBirth: "2001-03-12" });
  assert.deepEqual(sent({ first_name: "  purva ", last_name: "Patel", dob: "12/3/2001" }), { firstName: "purva", familyName: "Patel", dateOfBirth: "2001-03-12" });
  assert.deepEqual(sent({ first_name: "", last_name: "Testsinglename", dob: "1985-01-01" }), { singleName: "Testsinglename", dateOfBirth: "1985-01-01" });
  assert.deepEqual(sent({ first_name: "-Jo`e-", last_name: "D'Souza  Jr.", dob: "1990-12-31T00:00:00" }), { firstName: "Jo'e", familyName: "D'Souza Jr", dateOfBirth: "1990-12-31" });
  // USI-REGISTRY-NAME: the name in LocateUSI's ContactDetailsMessage (spec form "First/Family", the spec's sample "First Family").
  const reg = person.usiRegistryName;
  assert.deepEqual(reg("The USI is HEY5DBYZHX for Reiel Draz. This USI account is currently Activated.", "HEY5DBYZHX"), { firstName: "Reiel", familyName: "Draz" });
  assert.deepEqual(reg("The USI is HEY5DBYZHX for Reiel/Draz . This USI account is currently NonActivated", "HEY5DBYZHX"), { firstName: "Reiel", familyName: "Draz" });
  assert.deepEqual(reg("  The USI is  HEY5DBYZHX for   Mary Ann / O'Brien-Smith  .   This USI account is currently Activated. ", "hey5dbyzhx"), { firstName: "Mary Ann", familyName: "O'Brien-Smith" });
  assert.deepEqual(reg("The USI is HEY5DBYZHX for Anne/St. John. This USI account is currently Activated.", "HEY5DBYZHX"), { firstName: "Anne", familyName: "St. John" });
  assert.deepEqual(reg("The USI is HEY5DBYZHX for Testsinglename. This USI account is currently Activated.", "HEY5DBYZHX"), { singleName: "Testsinglename" });
  assert.deepEqual(reg("The USI is HEY5DBYZHX for /Testsinglename . This USI account is currently Activated.", "HEY5DBYZHX"), { singleName: "Testsinglename" });
  assert.deepEqual(reg("The USI is HEY5DBYZHX for Testsinglename/ . This USI account is currently Activated.", null), { singleName: "Testsinglename" });
  assert.equal(reg("The USI is HEY5DBYZHX for Mary Ann Smith. This USI account is currently Activated.", "HEY5DBYZHX"), null, "three words, no slash: shown raw");
  assert.equal(reg("The USI is HEY5DBYZHX for A/B/C. This USI account is currently Activated.", "HEY5DBYZHX"), null, "two slashes");
  assert.equal(reg("The USI is HEY5DBYZHX for Reiel Draz. This USI account is currently Activated.", "BNGH7C75FN"), null, "names another USI");
  assert.equal(reg("The USI is HEY5DBYZHX for José Draz. This USI account is currently Activated.", "HEY5DBYZHX"), null, "not USI name characters");
  assert.equal(reg("The USI is HEY5DBYZHX for /. This USI account is currently Activated.", "HEY5DBYZHX"), null, "no name");
  assert.equal(reg("Multiple matches found.", null), null);
  assert.equal(reg(null, null), null);
  // Verified only when every field sent came back Match.
  assert.equal(person.usiAllSentMatch({ firstName: "Match", familyName: "Match", singleName: null, dateOfBirth: "Match" }, { firstName: "A", familyName: "B", dateOfBirth: "2000-01-01" }), true);
  assert.equal(person.usiAllSentMatch({ firstName: "Match", familyName: null, singleName: null, dateOfBirth: "Match" }, { firstName: "A", familyName: "B", dateOfBirth: "2000-01-01" }), false, "a field sent but not answered");
  assert.equal(person.usiAllSentMatch({ firstName: null, familyName: null, singleName: "Match", dateOfBirth: "NoMatch" }, { singleName: "A", dateOfBirth: "2000-01-01" }), false);
  assert.equal(person.usiAllSentMatch({ firstName: "Match", familyName: "Match", singleName: null, dateOfBirth: "Match" }, null), true);
  // The rows and the sentence the wizard and the staff panel show for a mismatch (values sent, never the Registry's).
  const check = await import("../src/lib/usiCheck.ts");
  const rows = check.usiCheckedFields({ firstName: "Match", familyName: "NoMatch", singleName: null, dateOfBirth: "Match" }, { firstName: "Purva", familyName: "Patel", dateOfBirth: "2001-03-12" });
  assert.deepEqual(rows.map((r) => `${r.label}: ${r.value} ${r.match}`), ["First name: Purva Match", "Family name: Patel NoMatch", "Date of birth: 12/03/2001 Match"]);
  assert.equal(check.usiMismatchText(rows, false), "The USI exists, but the family name doesn't match. Check the spelling exactly as on the student's USI account (usi.gov.au), then press Verify again.");
  const two = check.usiCheckedFields({ firstName: "NoMatch", familyName: "Match", singleName: null, dateOfBirth: "NoMatch" }, { firstName: "Purva", familyName: "Patel", dateOfBirth: "2001-03-12" });
  assert.equal(check.usiMismatchText(two, true), "The USI exists, but the first name and date of birth don't match. Check the spelling exactly as on your USI account (usi.gov.au), then press Verify again.");
  // A check from before the values were kept: the fields answered, without values.
  assert.deepEqual(check.usiCheckedFields({ firstName: null, familyName: null, singleName: "NoMatch", dateOfBirth: "Match" }, null).map((r) => r.label + "|" + r.value), ["Single name|", "Date of birth|"]);
  // USI-REGISTRY-NAME: the "Name as on your USI account" fields start from the saved USI name, else the passport first name + surname.
  assert.deepEqual(check.usiNameDraft(null, { first_name: " Himani  Girishkumar ", last_name: "Patel" }), { first: "Himani Girishkumar", family: "Patel", single: "", only: false });
  assert.deepEqual(check.usiNameDraft(null, { first_name: "", last_name: "Testsinglename" }), { first: "", family: "", single: "Testsinglename", only: true });
  assert.deepEqual(check.usiNameDraft({ firstName: "Himani", familyName: "Patel" }, { first_name: "X", last_name: "Y" }), { first: "Himani", family: "Patel", single: "", only: false });
  assert.deepEqual(check.usiDraftName({ first: " Reiel ", family: "Draz", single: "ignored", only: false }), { firstName: "Reiel", familyName: "Draz" });
  assert.deepEqual(check.usiDraftName({ first: "a", family: "b", single: " Solo ", only: true }), { singleName: "Solo" });
  assert.equal(check.usiDraftProblem({ first: "Reiel", family: "", single: "", only: false }), "Enter both the first name and the family name, or tick \"Only one name\".");
  assert.equal(check.usiDraftProblem({ first: "", family: "", single: "Solo", only: true }), "");
  assert.equal(check.usiNameText({ firstName: "Reiel", familyName: "Draz" }), "Reiel Draz");
  assert.equal(check.sameUsiName({ firstName: "Reiel", familyName: "Draz" }, { firstName: "Reiel", familyName: "Draz", dateOfBirth: "1999-04-02" } as never), true);
  assert.equal(check.sameUsiName({ singleName: "Reiel Draz" }, { firstName: "Reiel", familyName: "Draz" }), false);
});

test("USI-NAME-RETRY: Verify retries with the student's own name parts against mocked USI Registry answers", async () => {
  const retry = await import("../supabase/functions/_shared/usi/retry.ts");
  const check = await import("../src/lib/usiCheck.ts");
  type Sent = { firstName: string; familyName: string; dateOfBirth: string };
  // A mocked Registry holding one USI account: Match / NoMatch per field (case ignored), as VerifyUSI answers.
  const registry = (truth: { first: string; family: string; dob: string }, usiStatus = "Valid") => {
    const calls: Sent[] = [];
    const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() ? "Match" as const : "NoMatch" as const;
    const verify = async (s: Sent) => { calls.push(s); return { usiStatus, firstName: eq(s.firstName, truth.first), familyName: eq(s.familyName, truth.family), singleName: null, dateOfBirth: s.dateOfBirth === truth.dob ? "Match" as const : "NoMatch" as const }; };
    return { calls, verify };
  };
  const own = (first: string, family: string, middle = "") => retry.usiOwnName({ first_name: first, middle_name: middle, last_name: family });
  const dob = "1995-03-13";
  // 1. First name with a space: the first word only, the rest becomes the middle name.
  let r = registry({ first: "HIMANI", family: "PATEL", dob });
  let v = await retry.usiVerifyWithRetries(own("HIMANI  GIRISHKUMAR", "patel"), dob, null, r.verify);
  assert.deepEqual(v.attempts.map((a) => a.pattern), ["as_entered", "first_word"]);
  assert.deepEqual(r.calls.map((c) => c.firstName), ["HIMANI GIRISHKUMAR", "HIMANI"]);
  assert.deepEqual(v.match, { pattern: "first_word", from: { firstName: "HIMANI GIRISHKUMAR", middleName: "", familyName: "patel" }, to: { firstName: "HIMANI", middleName: "GIRISHKUMAR", familyName: "patel" } });
  assert.equal(v.final.pattern, "first_word");
  assert.equal(check.usiNameMatchNote(v.match!), "Verified. First name updated to HIMANI; GIRISHKUMAR moved to Middle name.");
  assert.equal(check.usiNameMatchPendingNote(v.match!), "Verified with first name HIMANI. GIRISHKUMAR is treated as a middle name.");
  // An existing middle name stays after the moved words.
  v = await retry.usiVerifyWithRetries(own("Himani Girishkumar", "Patel", "Kumari"), dob, null, registry({ first: "Himani", family: "Patel", dob }).verify);
  assert.equal(v.match?.to.middleName, "Girishkumar Kumari");
  // 2. First and family name swapped.
  r = registry({ first: "Himani", family: "Patel", dob });
  v = await retry.usiVerifyWithRetries(own("Patel", "Himani"), dob, null, r.verify);
  assert.deepEqual(v.attempts.map((a) => a.pattern), ["as_entered", "swapped"]);
  assert.deepEqual(v.match?.to, { firstName: "Himani", middleName: "", familyName: "Patel" });
  assert.equal(check.usiNameMatchNote(v.match!), "Verified. First name updated to Himani; Family name updated to Patel.");
  // 3. The family name's hyphen / space variant (both ways).
  v = await retry.usiVerifyWithRetries(own("Anna", "Van Dyk"), dob, null, registry({ first: "Anna", family: "Van-Dyk", dob }).verify);
  assert.deepEqual([v.attempts.map((a) => a.pattern).join(","), v.match?.to.familyName], ["as_entered,family_variant", "Van-Dyk"]);
  assert.equal(check.usiNameMatchNote(v.match!), "Verified. Family name updated to Van-Dyk.");
  v = await retry.usiVerifyWithRetries(own("Anna", "Smith - Jones"), dob, null, registry({ first: "Anna", family: "Smith Jones", dob }).verify);
  assert.equal(v.match?.to.familyName, "Smith Jones");
  // 4. Locate's ContactDetailsMessage name (Exact) goes first, rebuilt from the student's own words; one call when it matches.
  r = registry({ first: "Reiel", family: "Draz", dob });
  v = await retry.usiVerifyWithRetries(own("REIEL JOHN", "DRAZ"), dob, { firstName: "Reiel", familyName: "Draz" }, r.verify);
  assert.deepEqual([r.calls.length, v.match?.pattern, v.match?.to], [1, "registry", { firstName: "REIEL", middleName: "JOHN", familyName: "DRAZ" }]);
  assert.equal(retry.usiNameFromRegistry(own("REIEL JOHN", "DRAZ"), { firstName: "Reiel", familyName: "Smith" }), null, "a word that is not the student's is never used");
  assert.equal(retry.usiNameFromRegistry(own("Reiel", "Draz"), { singleName: "Reiel" }), null);
  // The as-entered name matching: no retry, no name change.
  r = registry({ first: "Anna", family: "Smith", dob });
  v = await retry.usiVerifyWithRetries(own("Anna", "Smith"), dob, null, r.verify);
  assert.deepEqual([r.calls.length, v.match, v.final.pattern], [1, null, "as_entered"]);
  // 5. Nothing matches: at most 3 retries, the result is the check as entered (the field rows show as now).
  r = registry({ first: "Zed", family: "Other", dob });
  v = await retry.usiVerifyWithRetries(own("Anna Maria", "Smith-Jones Lee"), dob, null, r.verify);
  assert.equal(r.calls.length, 1 + retry.USI_NAME_RETRIES);
  assert.deepEqual([v.match, v.final.pattern, v.attempts.map((a) => a.pattern).join(",")], [null, "as_entered", "as_entered,first_word,swapped,family_variant"]);
  // No retry when the date of birth does not match, or the USI is deactivated.
  r = registry({ first: "Himani", family: "Patel", dob: "1990-01-01" });
  v = await retry.usiVerifyWithRetries(own("Himani Girishkumar", "Patel"), dob, null, r.verify);
  assert.deepEqual([r.calls.length, v.match], [1, null]);
  r = registry({ first: "Himani", family: "Patel", dob }, "Deactivated");
  v = await retry.usiVerifyWithRetries(own("Himani Girishkumar", "Patel"), dob, null, r.verify);
  assert.equal(r.calls.length, 1);
  // A retry that cannot reach the Registry ends the retries; the first call's failure is the check's failure.
  let n = 0;
  v = await retry.usiVerifyWithRetries(own("Himani Girishkumar", "Patel"), dob, null, async (s) => { if (n++) throw new Error("down"); return { usiStatus: "Valid", firstName: "NoMatch", familyName: "Match", singleName: null, dateOfBirth: s.dateOfBirth === dob ? "Match" : "NoMatch" }; });
  assert.deepEqual([v.attempts.length, v.match], [1, null]);
  await assert.rejects(retry.usiVerifyWithRetries(own("A", "B"), dob, null, async () => { throw new Error("down"); }), /down/);
  // Undo note.
  assert.equal(check.usiNameMatchUndoneNote({ pattern: "first_word", from: { firstName: "HIMANI GIRISHKUMAR", middleName: "", familyName: "PATEL" }, to: { firstName: "HIMANI", middleName: "GIRISHKUMAR", familyName: "PATEL" } }),
    "Undone: the name is HIMANI GIRISHKUMAR PATEL again.");
});

test("phone (PHONE-AU): normalizePhone accepts every way of writing an Australian or foreign number", async () => {
  const phone = await import("../supabase/functions/_shared/validation/phone.ts");
  const mobile = "+61451957542";
  for (const typed of ["0451957542", "0451 957 542", "+61 451 957 542", "61451957542", "+61 0451 957 542", "+610451957542", "+61 (0) 451 957 542", "0061 451 957 542", "0451-957-542"]) {
    assert.equal(phone.normalizePhone(typed), mobile, typed);
    assert.equal(phone.isValidPhone(typed), true, typed);
  }
  // Landlines, 1300 / 1800 and 13 numbers.
  assert.equal(phone.normalizePhone("02 9876 5432"), "+61298765432");
  assert.equal(phone.normalizePhone("+61 2 9876 5432"), "+61298765432");
  assert.equal(phone.normalizePhone("(03) 9123 4567"), "+61391234567");
  assert.equal(phone.normalizePhone("1300 123 456"), "+611300123456");
  assert.equal(phone.normalizePhone("1800123456"), "+611800123456");
  assert.equal(phone.normalizePhone("13 14 50"), "+61131450");
  // Other countries need their code; Indian, UK, NZ, US.
  assert.equal(phone.normalizePhone("+91 98765 43210"), "+919876543210");
  assert.equal(phone.normalizePhone("919876543210"), "+919876543210");
  assert.equal(phone.normalizePhone("+44 7911 123456"), "+447911123456");
  assert.equal(phone.normalizePhone("0064 21 123 4567"), "+64211234567");
  assert.equal(phone.normalizePhone("+1 415 555 2671"), "+14155552671");
  assert.equal(phone.normalizePhone("98765 43210", "IN"), "+919876543210", "another default country");
  // Garbage.
  for (const bad of ["", "   ", "abc", "12345", "0412 345 6789", "04123456", "+0412345678", "0412345678; DROP", "+61 412 345 678 ext", "+61+412345678", "x".repeat(50), null, undefined]) {
    assert.equal(phone.normalizePhone(bad), null, String(bad));
    assert.equal(phone.isValidPhone(bad), false, String(bad));
  }
});

test("phone (PHONE-AU): formatPhone shows Australian numbers 4-3-3 / 2-4-4 nationally and others internationally", async () => {
  const phone = await import("../supabase/functions/_shared/validation/phone.ts");
  assert.equal(phone.formatPhone("+61451957542"), "0451 957 542");
  assert.equal(phone.formatPhone("0451957542"), "0451 957 542");
  assert.equal(phone.formatPhone("+61 0451 957 542"), "0451 957 542", "the 0 and +61 never together");
  assert.equal(phone.formatPhone("+61298765432"), "02 9876 5432");
  assert.equal(phone.formatPhone("+61391234567"), "03 9123 4567");
  assert.equal(phone.formatPhone("+611300123456"), "1300 123 456");
  assert.equal(phone.formatPhone("+611800123456"), "1800 123 456");
  assert.equal(phone.formatPhone("+61131450"), "13 14 50");
  assert.equal(phone.formatPhone("+919876543210"), "+91 98765 43210");
  assert.equal(phone.formatPhone("+447911123456"), "+44 7911 123456");
  // Unparseable values come back exactly as stored.
  for (const raw of ["", "abc", "12345", "03 9xxx; 0412", "call reception"]) assert.equal(phone.formatPhone(raw), raw);
  assert.equal(phone.formatPhone(null), "");
  assert.equal(phone.phoneHref("0451 957 542"), "tel:+61451957542");
  assert.equal(phone.phoneHref("abc"), "");
  // Shared by the review screen / PDF.
  const { formatStoredValue, formatPhone } = await import("../supabase/functions/_shared/validation/identifiers.ts");
  assert.equal(formatPhone, phone.formatPhone);
  assert.equal(formatStoredValue("mobile", "+61412345678"), "0412 345 678");
  assert.equal(formatStoredValue("ec_phone", "+919876543210"), "+91 98765 43210");
});

test("phone (PHONE-AU): mobile-only checks and messages", async () => {
  const phone = await import("../supabase/functions/_shared/validation/phone.ts");
  assert.equal(phone.isMobilePhone("0451 957 542"), true);
  assert.equal(phone.isMobilePhone("+91 98765 43210"), true);
  assert.equal(phone.isMobilePhone("+1 415 555 2671"), true, "US numbers cannot be told apart: fixed-or-mobile counts");
  for (const notMobile of ["02 9876 5432", "1300 123 456", "13 14 50", "abc", ""]) assert.equal(phone.isMobilePhone(notMobile), false, notMobile);
  assert.equal(phone.normalizeMobile("0451957542"), "+61451957542");
  assert.equal(phone.normalizeMobile("1300 123 456"), null);
  assert.equal(phone.phoneProblem(""), "");
  assert.equal(phone.phoneProblem("1300 123 456"), "");
  // PHONE-AU follow-up: not a valid Australian number and no country code: ask for the code.
  assert.equal(phone.phoneProblem("12345"), phone.COUNTRY_CODE_MESSAGE);
  assert.equal(phone.phoneProblem("98765 43210"), phone.COUNTRY_CODE_MESSAGE);
  assert.equal(phone.phoneProblem("98765 43210", "mobile"), phone.COUNTRY_CODE_MESSAGE);
  assert.equal(phone.COUNTRY_CODE_MESSAGE, "Include the country code for non-Australian numbers (e.g. +91…)");
  assert.equal(phone.phoneProblem("+91 98765 43210"), "");
  assert.equal(phone.phoneProblem("+91 987"), phone.PHONE_MESSAGE, "a number with its code but invalid keeps the general message");
  assert.equal(phone.phoneProblem("0412 345 67"), phone.COUNTRY_CODE_MESSAGE);
  assert.ok(phone.PHONE_PLACEHOLDER.includes("0412 345 678") && phone.PHONE_PLACEHOLDER.includes("+"), "the placeholder hints at the country code");
  // Prefill / letter values print phones formatted; other keys and unparseable phones stay.
  assert.deepEqual(phone.formatPhoneValues({ "student.phone": "+61451957542", company_phone: "+61391251661", "agent.mobile": "+919876543210", "student.name": "+61451957542", "employee.phone": "n/a" }),
    { "student.phone": "0451 957 542", company_phone: "03 9125 1661", "agent.mobile": "+91 98765 43210", "student.name": "+61451957542", "employee.phone": "n/a" });
  assert.equal(phone.isPhoneKey("institute.phone"), true);
  assert.equal(phone.isPhoneKey("phone_type"), false);
  assert.equal(phone.phoneProblem("02 9876 5432", "mobile"), phone.MOBILE_MESSAGE);
  assert.ok(phone.PHONE_MESSAGE.includes("0412 345 678") && !phone.PHONE_MESSAGE.includes("041 234 5678"), "messages show the 4-3-3 form");
  assert.equal(phone.auMobileNational("+61 451 957 542"), "0451957542");
  assert.equal(phone.auMobileNational("02 9876 5432"), null);
  assert.equal(phone.auMobileNational("+919876543210"), null);
});

// BIRTH-COUNTRY-FILL (owner 2026-12-21): synthetic values only (no real document text).
test("country of birth: any SACC country, from any document that prints it; a place of birth only when it clearly belongs to one country", async () => {
  const { buildExtractionEnvelope } = await import("../supabase/functions/_shared/document-extraction/contract.ts");
  const { normaliseBirthCountry } = await import("../supabase/functions/_shared/validation/countries.ts");
  const { pickPassportCountry } = await import("../src/pages/agency/lib/birthCountry.ts");
  const read = (detectedType: string, fields: Record<string, string>) => buildExtractionEnvelope({ id: "mock", model: "mock" },
    { ok: true, detectedType, categoryMismatch: false, fields, evidence: [], warnings: [], operationId: null, usage: {} }, "2026-12-21T00:00:00.000Z");
  // A passport that prints the country: kept as printed (SACC label), not marked derived.
  const printed = read("Passport", { first_name: "Zz", birth_country: "INDIA", place_of_birth: "MUMBAI", issuing_country: "IND" });
  assert.equal(printed.extracted.birth_country, "India");
  assert.equal(printed.source.derived, undefined);
  // An English test report's "Country of birth: Viet Nam" fills it with the SACC label.
  assert.equal(read("English Test", { english_type: "PTE Academic", birth_country: "Viet Nam" }).extracted.birth_country, "Vietnam");
  // A passport with only the place: Mumbai on an Indian passport = India, marked derived ("From passport – please check").
  const derived = read("Passport", { first_name: "Zz", place_of_birth: "MUMBAI", issuing_country: "IND" });
  assert.equal(derived.extracted.birth_country, "India");
  assert.deepEqual(derived.source.derived, { birth_country: "place_of_birth" });
  assert.ok(derived.source.warnings?.some((w) => /place of birth/.test(w)));
  // An unknown place fills nothing; an ambiguous one (London on an Indian passport) neither.
  const unknown = read("Passport", { first_name: "Zz", place_of_birth: "SPRINGFIELD", issuing_country: "IND" });
  assert.equal(unknown.extracted.birth_country, undefined);
  assert.equal(unknown.source.derived, undefined);
  assert.equal(read("Passport", { first_name: "Zz", place_of_birth: "LONDON", issuing_country: "IND" }).extracted.birth_country, undefined);
  assert.equal(read("Passport", { first_name: "Zz", place_of_birth: "LONDON", issuing_country: "GBR" }).extracted.birth_country, "England");
  // Any SACC country (not only the short select list), and the SACC names of the list's countries.
  assert.equal(read("Academic", { birth_country: "Republic of Ghana" }).extracted.birth_country, "Ghana");
  assert.equal(normaliseBirthCountry("China"), "China (excludes SARs and Taiwan)");
  assert.equal(normaliseBirthCountry("South Korea"), "Korea, Republic of (South)");
  assert.equal(normaliseBirthCountry("USA"), "United States of America");
  assert.equal(normaliseBirthCountry("Atlantis"), null);
  assert.equal(formatExtractionCandidates({ birth_country: "China" }).birth_country, "China (excludes SARs and Taiwan)");
  // The search's China rows: the exact country, not "unsure".
  assert.equal(pickPassportCountry("China", [{ code: "6101", label: "China (excludes SARs and Taiwan)" }, { code: "6102", label: "Hong Kong (SAR of China)" }, { code: "6103", label: "Macau (SAR of China)" }]), "China (excludes SARs and Taiwan)");
  assert.equal(pickPassportCountry("United States", [{ code: "8104", label: "United States of America" }, { code: "8428", label: "Virgin Islands, United States" }]), "United States of America");
});
