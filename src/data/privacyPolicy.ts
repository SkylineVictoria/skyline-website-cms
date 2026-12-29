/**
 * PRIVACY-POLICY (2026-12-22): the built-in privacy policy shown at /privacy-policy until an Admin publishes a CMS page with that address
 * (Pages, /privacy-policy), which then replaces it. It covers what Australian Privacy Principle 1.4 asks for, the overseas services
 * (APP 1.4(f), 8) and, since 10 December 2026, the decisions made with the help of computer programs (APP 1.7 to 1.9).
 * It describes what Skyline does: when a service, a check or a retention period changes, change it here (docs/ARCHITECTURE.md "Where
 * personal data is processed" is the source of the services list).
 */
// rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
export const PRIVACY_PATH = "/privacy-policy";
export const PRIVACY_UPDATED = "29 December 2026";

export interface PrivacySection { title: string; paragraphs?: string[]; items?: string[] }
export interface PrivacyContact { name: string; legal: string; address: string; phone: string; email: string }

// rule-policy: regulatory privacy-policy 2026-12-22 owner (PRIVACY-POLICY): the text of the privacy policy; source https://www.oaic.gov.au/privacy/australian-privacy-principles; no configurable value.
export function privacySections(c: PrivacyContact): PrivacySection[] {
  return [
    { title: "Who we are", paragraphs: [
      `${c.name} (${c.legal}) handles personal information under the Privacy Act 1988 (Cth) and the Australian Privacy Principles. This policy covers our website, online applications, the student, agent and staff portals, and the records we keep.`,
    ] },
    { title: "What we collect", items: [
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "Applicants and students: name, date of birth, gender, contact details, citizenship, passport and visa details, Unique Student Identifier (USI), education and employment history, English results, health insurance, emergency contacts, enrolment, attendance, assessment, payment and support records.",
      "Sensitive information, such as disability, health or Aboriginal and Torres Strait Islander status, only where you give it to us or the law requires us to ask.",
      "Parents and guardians of students under 18: name, contact details and signature.",
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "Education agents: business and contact details, references, agreements and commission records.",
      "Job applicants and staff: contact details, resume, qualifications, right to work, checks, pay and leave records, bank account details, super fund details, and the answers needed for tax (whether you are a resident for tax purposes, claim the tax-free threshold or have a study loan). A tax file number goes straight to our payroll provider (Xero) and is not kept in this system.",
      "Website visitors: details you type into a form or our assistant, and technical data such as your IP address used for security.",
    ] },
    { title: "How we collect it", paragraphs: [
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "We collect it from you, and from people you ask to act for you, such as your education agent, a parent or guardian, or a referee. We also check details with government registers and may receive records from another provider or student system when you transfer. If you do not give us information we need, we may be unable to assess your application, enrol you or issue your certificate.",
    ] },
    { title: "Why we use it", items: [
      "To assess applications, enrol and teach students, assess their work and issue certificates.",
      "To take payments, give refunds and pay agents and staff.",
      "To support students, answer enquiries and handle complaints.",
      "To meet our legal duties as a registered training organisation and a provider to overseas students.",
      "To keep our systems and people safe.",
    ] },
    { title: "Who we share it with", paragraphs: ["We share only what is needed, with:"], items: [
      "Government bodies and regulators, including the Department of Education, the Department of Home Affairs, the Australian Skills Quality Authority, the Tuition Protection Service and the Student Identifiers Registrar.",
      "The National Centre for Vocational Education Research (NCVER), which we must give training data to. Students see NCVER's own privacy notice when they apply.",
      "Your education agent, and your parent or guardian if you are under 18.",
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "Work placement hosts and health insurers, when they are part of your course or enrolment.",
      "Service providers that run our systems, listed in the next section.",
    ] },
    { title: "Where it is kept and sent overseas", paragraphs: [
      "Our main database and stored documents are in Sydney, Australia. Some service providers may process information outside Australia, mostly in the United States:",
    ], items: [
      "OpenAI (United States): reading uploaded documents, study practice answers and questions to our assistants.",
      "Tavily (United States): searches made by the website assistant.",
      "Postmark (United States): sending email.",
      "Stripe (United States and other countries): card payments. We do not store your card number.",
      // Countries: section 11 of Xero's privacy notice, https://www.xero.com/au/legal/privacy/ (last updated 26 October 2026, read 28 December 2026).
      // rule-policy: technical privacy-policy 2026-12-28 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "Xero (Australia, New Zealand, the United States and other countries): staff payroll. We send staff names, contact details, dates of birth, addresses, pay, hours, approved leave, regular allowances and deductions, bank details, tax details and super fund details.",
      "Microsoft, Google, Cloudflare and Vercel (Australia, the United States and other countries): email accounts and Teams, address search, security checks and website hosting.",
    ] },
    { title: "Decisions made with the help of computer programs", paragraphs: [
      "We use computer programs, including artificial intelligence, for parts of some decisions that can significantly affect you. A program may do the following:",
    ], items: [
      "Applications: read your passport, visa, English, education and insurance documents, fill in your details, and check that a document is the right type and in your name. It uses your documents, name and date of birth. A document that fails the check can be refused.",
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "Submitting an application: check that required answers, age limits and documents are complete before it can be sent. It uses your application answers.",
      "Certificates: stop a certificate or statement being issued until your USI is verified or an exemption is recorded. It uses your name, date of birth, USI and results.",
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "Classes: place you in units and class times, and work out planned dates. It uses your course, start date, results and attendance.",
      "Payments and refunds: work out amounts, due dates and refunds from the fee rules. It uses your enrolment and payment records.",
      "Trainers: read certificates and compare them with course units to work out which courses a trainer can teach. It uses the trainer's qualifications.",
    ] },
    { title: "If you disagree with one of those decisions", paragraphs: [
      "Artificial intelligence does not mark assessments. Our staff decide on offers. Contact us if you think a program got something wrong, and a person will look at it.",
    ] },
    { title: "Messages from us", paragraphs: [
      "We send messages about your application, enrolment, classes, payments and support. You can turn text messages off in your portal's notification settings, where offered. We will send marketing messages only with your consent, and you can stop them at any time by contacting us.",
    ] },
    { title: "How we protect it and how long we keep it", paragraphs: [
      "Access is limited by role, sign-in is required, connections are encrypted and changes to records are logged. We keep overseas student records for at least 2 years after the student leaves, and certificate records for 30 years. We keep other records for as long as the law or their purpose requires, then destroy or de-identify them.",
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "If a data breach is likely to cause you serious harm, we will tell you and the Office of the Australian Information Commissioner.",
    ] },
    { title: "See or correct your information", paragraphs: [
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      `You can see and update some details in your portal. For anything else, email ${c.email}. We will confirm who you are and aim to answer within 30 days. If we refuse, we will give you written reasons. There is no charge to ask or to have a mistake corrected.`,
    ] },
    { title: "Questions and complaints", paragraphs: [
      `Contact the Privacy Officer, ${c.name}, ${c.address}. Email ${c.email} or phone ${c.phone}. You can ask general questions without giving your name.`,
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
      "If you are not satisfied with our answer, or have not had one within 30 days, you can complain to the Office of the Australian Information Commissioner at www.oaic.gov.au or on 1300 363 992.",
    ] },
    // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): wording and display of the privacy policy; no configurable value.
    { title: "Changes to this policy", paragraphs: [
      "We update this page when our practices change. You can ask us for a copy in another format, free of charge.",
    ] },
  ];
}
