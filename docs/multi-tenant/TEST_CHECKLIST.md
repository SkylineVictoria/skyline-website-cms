# Test checklist (made from the app itself)

Made by reading the routes, the source and what each screen shows when it opens. The results are in TEST_REPORT.md; "Opened by the crawler" means only that the screen opened without an error at that RTO, never that its actions passed.

## Roles

Visitor; Admin; RTO Manager; Editor; trainer; HR staff; employee; agency admin; consultant; student; guardian (a link, no sign-in); Platform Super Admin. Each at SLIT and Harbour; the main journeys again at Outback.

## Journeys

1 Course; 2 Agency; 3 Application; 4 Student; 5 Assessment; 6 Finance; 7 HR; 8 Document Studio; 9 Compliance; 10 Communication, support, social, board, bookings, career, cards, assistant; 11 Platform.

## Admin screens (145)

| Address | Opened by the crawler at | Tabs | Buttons on it |
|---|---|---|---|
| /admin/text-invite | harbour, outback, slit |  |  |
| /admin/login | - |  |  |
| /admin/set-password | - |  |  |
| /admin/lms | harbour, outback, slit |  |  |
| /admin/communication | harbour, outback, slit |  | Open messages, Templates, Groups, Activity, Deleted, New template, All areas, All channels, Open, Duplicate, Versions |
| /admin/email-management | harbour, outback, slit |  | Refresh, All types (not shared), Any status |
| /admin/lms/inductions | harbour, outback, slit | Sessions 0, Students –, Sessions – | Open Reports, Open Resources, Sessions 0, Students –, Pick a date, Sessions – |
| /admin/lms/:area | - |  |  |
| /admin/lms/batch/:id | harbour, slit | Students 1, Timetable, Reschedule, History | More details, Move students, Edit, Students 1, Timetable, Reschedule, History, Move |
| /admin/courses | harbour, outback, slit |  | Add Course, Auto-play, Continuous drift, Pause on hover, Save, All categories, All status, Display order, Featured, Move up, Move down, Published, Delete, Draft |
| /admin/courses/:slug | - |  |  |
| /admin/pages | harbour, outback, slit |  | Create Page, All status, Edit, Version history, Delete, Open Logi, the assistant |
| /admin/navigation | harbour, outback, slit |  | Version history, Save navigation, Choose a page…, Top level, Add to menu, Agents, Students, Search courses, Move up, Move down, Visible, Remove, Add dropdown item, Add custom item |
| /admin/footer | harbour, outback, slit |  | Version history, Save footer, Remove, Add quick link, Add student link, Show acknowledgement band |
| /admin/settings | harbour, outback, slit |  | Version history, Save changes, Reset to default, None, Arial, Ring around the logo, Clear, Add hero image, Turn on, Add profile, Save sender, Save recipients, Add fee, Save other fees, Move up, Move down, Facebook, Enabled, Remove profile, Instagram, LinkedIn, TikTok, Verify domain, Remove |
| /admin/documents | harbour, outback, slit |  | Add document, All sections |
| /admin/forms | harbour, outback, slit |  | Create form, Version history |
| /admin/forms/:id | - |  |  |
| /admin/contact | harbour, outback, slit |  | Version history, Save changes, Save token, Test connection |
| /admin/seo | harbour, outback, slit |  | Add page SEO, Edit SEO, Version history, Open Logi, the assistant |
| /admin/applications | harbour, outback, slit |  | Bulk verify USIs, All statuses, All agencies, Student, Agency, Consultant, Status, Updated, Delete, Draft, More actions |
| /admin/applications/new | harbour, outback, slit |  | Next |
| /admin/applications/:id | harbour, outback, slit |  | Delete application, Student, Consultant, PDF, Change the assigned consultant, Details, Dates, Application form, Review & signature, Student details, Status history, Notifications, Passport Attachment (Biodata Page), Title, Gender, Country of Citizenship, Country of Birth, Passport Expiry Date, Full Name, Phone Number, Which language?, Open, Highest completed education level, Course Name (Course Code and Title), Intake, Save and close the wizard, Documents 3 left, About the student, Course, Submit |
| /admin/agencies/new | harbour, outback, slit |  | Fetch from ABN, Create agency |
| /admin/audit-log | harbour, outback, slit |  |  |
| /admin/registrations | harbour, outback, slit | Applications (0), Exceptions (0 open) | Export tracking CSV (0), Applications (0), Exceptions (0 open) |
| /admin/portal-users | harbour, outback, slit | All 2, Active 2, Onboarding 0, Inactive 0, Pending review 0 | Add agency, All 2, Active 2, Onboarding 0, Inactive 0, Pending review 0, Active |
| /admin/agencies | harbour, outback, slit | All 2, Active 2, Onboarding 0, Inactive 0, Pending review 0, All 1, Active 1 | Add agency, All 2, Active 2, Onboarding 0, Inactive 0, Pending review 0, Active, All 1, Active 1 |
| /admin/agencies/:id | harbour, outback, slit |  | Message, Deactivate agency, 2, 3, Details, Consultants2, Students3, Applications3, Commissions, Active, Save details, Prepare application, Edit offices, Discover again, Add from OMARA link, 1, Students1, Applications1 |
| /admin/consultants | harbour, outback, slit | All 2, Active 2, Invited 0, Inactive 0 | Add consultant, All 2, Active 2, Invited 0, Inactive 0, Consultant, Agency, Students, Applications, Status, Message Ines Marlow, Active, Message Orla Vance, Message Hugo Brandt, Message Sol Verhoeven, Message Zack Slit-Consultant, Message Zadie Slit-Agency |
| /admin/consultants/:id | harbour, outback |  | Message, Deactivate consultant, Delete consultant, All statuses, Send a document to sign |
| /admin/businesses | harbour, outback, slit | All 2, Active 2, Onboarding 0, Inactive 0, Pending review 0, All 1, Active 1 | Add agency, All 2, Active 2, Onboarding 0, Inactive 0, Pending review 0, Active, All 1, Active 1 |
| /admin/businesses/:id | harbour, outback, slit |  | Message, Deactivate agency, 2, 3, Details, Consultants2, Students3, Applications3, Commissions, Active, Save details, Prepare application, Edit offices, Discover again, Add from OMARA link, 1, Students1, Applications1 |
| /admin/agents | harbour, outback, slit | All 2, Active 2, Invited 0, Inactive 0 | Add consultant, All 2, Active 2, Invited 0, Inactive 0, Consultant, Agency, Students, Applications, Status, Message Ines Marlow, Active, Message Orla Vance, Message Hugo Brandt, Message Sol Verhoeven, Message Zack Slit-Consultant, Message Zadie Slit-Agency |
| /admin/agents/:id | harbour, outback |  | Message, Deactivate consultant, Delete consultant, All statuses, Send a document to sign |
| /admin/students | harbour, outback, slit | All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, All 3, In progress 0, All 1 | Open Reports, Open Resources, Add student, All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, Filters, No batch 0, Deferral over / return asked 0, CoE exceptions used 0, Needs placement 0, PRISMS to report 0, Nothing, STUDENT, BATCH, STUDENT STATUS, UNITS, SIGN-IN, Message Ari Boateng, Draft, Invite, ⋯, Message Kit Lindqvist, Message Noor Ellery, Regular · R1 (Regular), PreReq · P1 (PreReq) |
| /admin/students/:id | harbour, outback, slit | All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, Profile 1 application, Payments Nothing due, All 3, In progress 0, Communications No emails yet, All 1 | Open Reports, Open Resources, Add student, All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, Filters, No batch 0, Deferral over / return asked 0, CoE exceptions used 0, Needs placement 0, PRISMS to report 0, Nothing, STUDENT, BATCH, STUDENT STATUS, UNITS, SIGN-IN, Message Ari Boateng, Draft, Invite, ⋯, Message Kit Lindqvist, Message Noor Ellery, Regular · R1 (Regular), PreReq · P1 (PreReq) |
| /admin/inductions | harbour, outback, slit | All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, All 3, In progress 0, All 1 | Open Reports, Open Resources, Add student, All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, Filters, No batch 0, Deferral over / return asked 0, CoE exceptions used 0, Needs placement 0, PRISMS to report 0, Nothing, STUDENT, BATCH, STUDENT STATUS, UNITS, SIGN-IN, Message Ari Boateng, Draft, Invite, ⋯, Message Kit Lindqvist, Message Noor Ellery, Regular · R1 (Regular), PreReq · P1 (PreReq) |
| /admin/inductions/document/:id | - |  |  |
| /admin/qualifications | harbour, outback, slit | All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, All 3, In progress 0, All 1 | Open Reports, Open Resources, Add student, All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, Filters, No batch 0, Deferral over / return asked 0, CoE exceptions used 0, Needs placement 0, PRISMS to report 0, Nothing, STUDENT, BATCH, STUDENT STATUS, UNITS, SIGN-IN, Message Ari Boateng, Draft, Invite, ⋯, Message Kit Lindqvist, Message Noor Ellery, Regular · R1 (Regular), PreReq · P1 (PreReq) |
| /admin/qualifications/:id | harbour, slit | All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, Profile 1 application, Payments Nothing due, All 1 | Open Reports, Open Resources, Add student, All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, Filters, No batch 0, Deferral over / return asked 0, CoE exceptions used 0, Needs placement 0, PRISMS to report 0, Nothing, STUDENT, BATCH, STUDENT STATUS, UNITS, SIGN-IN, Message Ari Boateng, Draft, Invite, ⋯, Message Kit Lindqvist, Message Noor Ellery, Regular · R1 (Regular), PreReq · P1 (PreReq) |
| /admin/bookings | harbour, outback, slit |  | Open Reports, Open Resources, Australia/Sydney, Remove Monday hours, Add hours, Remove Tuesday hours, Remove Wednesday hours, Remove Thursday hours, Remove Friday hours, Approve and turn on, My bookings, Meeting types, Availability, Book someone, Australia/Perth, Australia/Melbourne |
| /admin/tickets | harbour, outback, slit |  | Notification emails (0), Active, All, Resolved, Closed, Everyone's |
| /admin/tickets/:id | - |  |  |
| /admin/staff | harbour, outback, slit | Active 4, Onboarding 0, Inactive 0, All 4, Active 3, All 3, Active 2, All 2 | Add employee, Active 4, Onboarding 0, Inactive 0, All 4, NAME, JOB TITLE, PAYROLL, DOCUMENTS, STATUS, Actions for Harper Quinn, Actions for Milo Fenwick, Actions for Rowan Walkthrough, Actions for Tao Rivers, Active 3, All 3, Actions for Bodie Marsh, Actions for Ida Moreau, Actions for Wren Castellan, Active 2, All 2, Actions for Zena Slit-Employee, Actions for Zz Slit-Trainer |
| /admin/staff/employees | harbour, outback, slit | Active 4, Onboarding 0, Inactive 0, All 4, Active 3, All 3, Active 2, All 2 | Add employee, Active 4, Onboarding 0, Inactive 0, All 4, NAME, JOB TITLE, PAYROLL, DOCUMENTS, STATUS, Actions for Harper Quinn, Actions for Milo Fenwick, Actions for Rowan Walkthrough, Actions for Tao Rivers, Active 3, All 3, Actions for Bodie Marsh, Actions for Ida Moreau, Actions for Wren Castellan, Active 2, All 2, Actions for Zena Slit-Employee, Actions for Zz Slit-Trainer |
| /admin/staff/employees/org-chart | harbour, outback, slit | Active 4, Onboarding 0, Inactive 0, All 4, Active 3, All 3, Active 2, All 2 | Add employee, Active 4, Onboarding 0, Inactive 0, All 4, NAME, JOB TITLE, PAYROLL, DOCUMENTS, STATUS, Actions for Harper Quinn, Actions for Milo Fenwick, Actions for Rowan Walkthrough, Actions for Tao Rivers, Active 3, All 3, Actions for Bodie Marsh, Actions for Ida Moreau, Actions for Wren Castellan, Active 2, All 2, Actions for Zena Slit-Employee, Actions for Zz Slit-Trainer |
| /admin/staff/employees/:id | harbour, outback, slit |  | Message, More for Tao Rivers, Details, Documents0, Pay, Leave, Edit, Add, More for Bodie Marsh, More for Zz Slit-Trainer |
| /admin/staff/candidates | harbour, outback, slit |  | Add candidate, List, Tree, All jobs, All recruitment statuses |
| /admin/staff/candidates/:id | harbour, outback, slit |  |  |
| /admin/jobs | harbour, outback, slit |  | Add job, List, Tree, All job statuses, All employment types, Newest first |
| /admin/course-fees | harbour, outback, slit |  |  |
| /admin/course-fees/:id | - |  |  |
| /admin/courses/:id/:step | - |  |  |
| /admin/intakes | harbour, outback, slit |  | All, Prerequisite, Regular, Catch-up, Generate batches, New |
| /admin/intakes/:id | - |  |  |
| /admin/classrooms | harbour, outback, slit |  | Open Reports, Open Resources, Room use by week, Import rooms from aXcelerate, Add location, Add room, All 2, In use 0, Free 0, No hours 2, Inactive 0, Not ready 0, All locations, Previous week, This week, Next week, Edit location, Room 1, Active, Change, Workshop, All 6, No hours 4, Inactive 2, Not ready 4, aXcelerate import (set room), Delete, Pick courses, Room 8.1, Room 8.2 |
| /admin/batches/:id | harbour, slit |  | All, Prerequisite, Regular, Catch-up, Generate batches, New |
| /admin/assessments | harbour, outback, slit |  | Open Reports, Open Resources, Library, Submissions, Outcomes, Calendar, Reports, Office use, Audit, All courses, Show archived, New assessment |
| /admin/assessments/:id | - |  |  |
| /admin/staff/timesheets | harbour, outback, slit |  | Daily attendance, Approve hours, Columns, More for this period |
| /admin/staff/trainer-hours | harbour, outback, slit |  | Last week, All weeks, Export signed-off (CSV) |
| /admin/staff/leave | harbour, outback, slit |  | Add leave, Calendar, Approvals, Opening balances, Balances, Reports, Types & policies, Previous month, Next month, Today |
| /admin/staff/pay-schedules | harbour, outback, slit |  | Attendance, Divisions, Departments, People, Desktop app, Pay schedule, Changes, New schedule, Edit, Lock |
| /admin/staff/locations | harbour, outback, slit |  | New location |
| /admin/staff/holidays | harbour, outback, slit |  | Add holidays, All types, Sync now, Import from Excel, Edit New Year's Day, Delete New Year's Day, Edit Australia Day, Delete Australia Day, Edit Labour Day, Delete Labour Day, Edit Good Friday, Delete Good Friday, Edit Saturday before Easter Sunday, Delete Saturday before Easter Sunday, Edit Easter Sunday, Delete Easter Sunday, Edit Easter Monday, Delete Easter Monday, Edit ANZAC Day, Delete ANZAC Day, Edit King's Birthday, Delete King's Birthday, Edit Melbourne Cup Day, Delete Melbourne Cup Day, Edit Christmas Day, Delete Christmas Day, Edit Boxing Day, Delete Boxing Day, Edit Boxing Day (additional day), Delete Boxing Day (additional day) |
| /admin/staff/payroll | harbour, outback, slit |  | Payroll setup, Open Payroll setup, 1 Check hours, 2 Approve and send, 3 Check the pay, 4 Finish in Xero, Approve and send to Xero |
| /admin/staff/xero-export | harbour, outback, slit |  | Payroll setup, Open Payroll setup, 1 Check hours, 2 Approve and send, 3 Check the pay, 4 Finish in Xero, Approve and send to Xero |
| /admin/staff/templates | harbour, outback, slit |  | Rebuild all in the standard form, Agents 1, Staff 1, Other 0, Flyers, Certificates, + New folder, Document check, Kept files, New document, Agreement extension letter, 1 flow, Use, Preview, New version, Application for Enrolment (standard), Fields, Attendance Letter, 2 flows, Bank / Address Letter, Completion Letter, Enrolment Letter, Holiday / Term Break Letter, Leave / Suspension Letter, Scholarship letter, Standard Letter of Offer, Standard offer letter, Student Letter, Transcript of Competency Record |
| /admin/staff/templates/folders | harbour, outback, slit |  | New folder |
| /admin/studio | harbour, outback, slit |  | Brand, Policies, Forms, Emails, Certificates, Other, Logos, colours and fonts, Headers 1, Footers 1, Letterheads 1, New, Other 3, Logos, colours and fonts 6, Headers 7, Footers 5, Letterheads 2, Tree, Delete |
| /admin/finance/payments | harbour, outback, slit |  | Payments received, Approvals, Plan library, Instalments, Balances, Credit notes, Scholarships, Conditional fees, Enrolment changes, Refunds, Bad debt, Reports, Add payment, This month, All, All courses, All agencies, Refresh, Export CSV, Date paid, Student, Amount, Status |
| /admin/finance/invoices | harbour, outback, slit |  | New invoice, By student, All invoices, PAID UP 1 student nothing owing, All, Refresh, Export CSV, PAID UP 0 students nothing owing |
| /admin/finance/commissions | harbour, outback, slit |  | To do, Payment runs, Agencies, More, Reconcile, Document a decision |
| /admin/finance/payment-plans | harbour, outback, slit |  | Payments received, Approvals, Plan library, Instalments, Balances, Credit notes, Scholarships, Conditional fees, Enrolment changes, Refunds, Bad debt, Reports, All (1), All courses, Refresh, New plan, All (0) |
| /admin/signing | harbour, outback, slit | All (0), Draft (0), Pending (0), Viewed (0), Partially signed (0), Completed (0), Declined (0), Expired (0), Voided (0) | New signing request, Refresh, Send due reminders now, Requests (0), All (0), Draft (0), Pending (0), Viewed (0), Partially signed (0), Completed (0), Declined (0), Expired (0), Voided (0), All types, Everyone |
| /admin/signing/:view | - |  |  |
| /admin/staff/jobs | harbour, outback, slit |  | Add job, List, Tree, All job statuses, All employment types, Newest first |
| /admin/candidates | harbour, outback, slit |  | Add candidate, List, Tree, All jobs, All recruitment statuses |
| /admin/candidates/:id | harbour, outback, slit |  |  |
| /admin/employees | harbour, outback, slit | Active 4, Onboarding 0, Inactive 0, All 4, Active 3, All 3 | Add employee, Active 4, Onboarding 0, Inactive 0, All 4, NAME, JOB TITLE, PAYROLL, DOCUMENTS, STATUS, Actions for Harper Quinn, Actions for Milo Fenwick, Actions for Rowan Walkthrough, Actions for Tao Rivers, Active 3, All 3, Actions for Bodie Marsh, Actions for Ida Moreau, Actions for Wren Castellan |
| /admin/employees/:id | harbour, outback, slit |  | Message, More for Tao Rivers, Details, Documents0, Pay, Leave, Edit, Add, More for Bodie Marsh, More for Zz Slit-Trainer |
| /admin/employees/:id/onboarding | harbour, outback, slit |  | Message, More for Tao Rivers, Details, Documents0, Pay, Leave, Edit, Add, More for Bodie Marsh, More for Zz Slit-Trainer |
| /admin/staff/:id | harbour, outback, slit |  | Message, More for Tao Rivers, Details, Documents0, Pay, Leave, Edit, Add, More for Bodie Marsh |
| /admin/notifications | harbour, outback, slit |  | All events, All statuses, Pick a date |
| /admin/users | harbour, outback, slit | All 6, Admins 3, Staff 4, No login 1, Inactive 0, All 4, Admins 2, Staff 3, No login 0 | Invite user, All 6, Admins 3, Staff 4, No login 1, Inactive 0, HQ Harper Quinn (you), MF Milo Fenwick, PL Petra Lindholm, Add staff record, RW Rowan Walkthrough, Send sign-in link, TR Tao Rivers, Set up mine, Reset (lost phone), All 4, Admins 2, Staff 3, No login 0, BM Bodie Marsh, IM Ida Moreau, LA Leon Achebe, WC Wren Castellan (you) |
| /admin/backups | harbour, outback, slit |  | Back up now, Run the recovery check, Create sample files, Save address, Check connection, Confirm, Save date, Switch on, Copy all real documents, Find, Download the file list (CSV), Full restore… |
| /admin/social | harbour, outback, slit |  | Turn on |
| /admin/board | harbour, outback, slit |  | Turn on, Rooms, Buy and sell, Books and tools, Rides, Jobs, Help, Events, Lost and found, Every reply waits for an Admin, Pick a time, Save settings |
| /admin/friends | harbour, outback, slit |  | Turn on, Citizens and permanent residents only, Upload and sign, Save settings |
| /admin/id-cards | harbour, outback, slit | Everyone, Students, Staff, Trainers, Stopped, Photo missing | Everyone, Students, Staff, Trainers, Stopped, Photo missing, Harper Quinn, Milo Fenwick, Noor Ellery, Rowan Walkthrough, Tao Rivers, Bodie Marsh, Ida Moreau, Wren Castellan |
| /admin/staff/attendance | harbour, outback, slit | Day, Week, Month | Daily attendance, Approve hours, 1 Present, 1 Late, Day, Week, Month, Previous, Next, 6 to fix, Filters, Columns, Person, Status, In, Out, Net work, Activity, Screenshots, HQ Harper Quinn, MF Milo Fenwick, RW Rowan Walkthrough, TR Tao Rivers, 4 to fix, BM Bodie Marsh, IM Ida Moreau, WC Wren Castellan, 5 to fix |
| /admin/settings/attendance | harbour, outback, slit |  | Attendance, Divisions, Departments, People, Desktop app, Pay schedule, Changes, 5 minutes, Save, Retry menu |
| /admin/compliance | harbour, outback, slit | Overview, Calendar, Policies, Registers, Validation plan, Plans and reviews, Self-assurance pack, Auditor access, Rules | Give an auditor access, Build self-assurance pack, Overview, Calendar, Policies, Registers, Validation plan, Plans and reviews, Self-assurance pack, Auditor access, Rules |
| /admin/letter-requests | harbour, outback, slit |  | New letter |
| /admin/business-rules | harbour, outback, slit |  | All rules, General settings, Student wizard validation, Employee wizard validation, All, You can change, Fixed |
| /admin/institution | harbour, outback, slit |  | Details, Members, Domains, Agencies, Configuration, Email deliveries, Activity, Save details |
| /admin/my-account | harbour, outback, slit |  | Show current password, Show new password, Show confirm new password, Change password, Email me a reset link, Set up two-step sign-in |
| /admin/activity | harbour, outback, slit |  | All areas |
| /admin/integrations | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected, Cloudflare Turnstile Needs attention, Geoscape Needs attention, OpenAI Needs attention, Postmark Needs attention, Training.gov.au Needs attention |
| /admin/integrations/overview | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected |
| /admin/integrations/applications | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected |
| /admin/integrations/add | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected |
| /admin/integrations/credentials | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected, Cloudflare Turnstile Needs attention, Geoscape Needs attention, OpenAI Needs attention, Postmark Needs attention, Training.gov.au Needs attention |
| /admin/integrations/webhooks | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected, Logs, Sync History, Webhooks |
| /admin/integrations/sync-history | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected, Logs, Sync History, Webhooks |
| /admin/integrations/logs | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected, Logs, Sync History, Webhooks, Pick a date |
| /admin/integrations/settings | harbour, outback, slit |  | Activity, Testing mode, All, Connected, Needs attention, Brave Search Not connected, Calendly Not connected, ClickSend (SMS) Not connected, Cloudflare Turnstile Included, DataZoo Requires approval, DocuSign Not connected, Geoscape Not connected, Google Maps Not connected, OpenAI Not connected, Postmark Not connected, PRISMS Requires approval, Stripe Not connected, Tavily Not connected, Training.gov.au Included, USI Requires approval, VEVO Requires approval, WhatsApp Business Not connected, Xero Not connected, Save settings, Choose connection, Choose active user, Viewer, Save permission |
| /admin/integrations/axcelerate | harbour, outback, slit |  | Open Reports, Open Resources |
| /admin/integrations/testing-mode | harbour, outback, slit |  | Save the lists, Turn off, Release, Discard, Save held types |
| /admin/knowledge | harbour, outback, slit |  | Add FAQ |
| /admin/settings/application-statuses | harbour, outback, slit |  | Statuses, Transitions, Reasons, History, Active: Draft, Delete Draft, Active: Submitted, Delete Submitted, Active: Under review, Delete Under review, Active: Action required, Delete Action required, Active: Offer letter issued, Delete Offer letter issued, Active: Offer accepted, Delete Offer accepted, Active: CoE / VoE issued, Delete CoE / VoE issued, Active: Awaiting induction, Delete Awaiting induction, Active: Enrolled, Delete Enrolled, Active: Active, Delete Active, Active: Completed, Delete Completed, Active: Rejected, Delete Rejected, Active: Withdrawn, Delete Withdrawn |
| /admin/knowledge/documents | harbour, outback, slit |  |  |
| /admin/lms/courses | harbour, outback, slit | Overview, Fees, Units, Trainers, Rooms | Refresh, Open Reports, Open Resources, Add course, Active only, All enrolments, Hide the courses list, Setup not finished, Flyer, Edit, More actions, Overview, Sync again, Fees, Units, Trainers, Rooms, Refresh from Training.gov.au |
| /admin/lms/cohorts | harbour, outback, slit |  | Open Reports, Open Resources, Simple, Columns, Board, Timeline, Table, Place student, New batch, CoE, VoE, Active, Has seats, Starting soon, Cards, P1 (PreReq), Tao Rivers, Workshop, Reschedule, R1 (Regular), Room 1, New PreReq batch, New Regular batch, Zz Slit-Trainer, Room 8.3, Room 8.1 |
| /admin/lms/unit-batches | harbour, outback, slit |  | Generate batches, New, All, Prerequisite, Regular, Catch-up |
| /admin/lms/resources | harbour, outback, slit |  | Open Reports, Open Resources, Earlier, Later, Today, Timetable, Boxes, By resource, Theory rooms, Practical rooms, Day, Week, Month, Hours & time off, Holidays, Requests, New batch, All locations, All courses, All trainers, All rooms, 0 problems, More, Friday 1 Jan, Saturday 2 Jan, Sunday 3 Jan, Room 1, Free: Room 1, Fri 1, Morning, Free: Room 1, Sat 2, Morning, Free: Room 1, Sun 3, Morning |
| /admin/lms/completion | harbour, outback, slit | Ready to issue0, Issued0, Shared links0 | Open Reports, Open Resources, More, Ready to issue0, Issued0, Shared links0, Save signatory |
| /admin/lms/units | harbour, outback, slit | Resources, Unit hours | Open Reports, Open Resources, AI Bulk Upload, + Add unit, Edit course hours, Resources, Unit hours, Add files or ZIP, Learning Materials 0 files, Assessments 0 files, Self-Assessment 0 files, Assessor Resources 0 files, + Add learning content |
| /admin/lms/timetable | harbour, outback, slit |  | Month, Week, Day, Previous, Today, Next, All courses, All trainers, All rooms, All students, Fri 1, Sat 2, Sun 3 |
| /admin/lms/rooms | harbour, outback, slit |  | Open Reports, Open Resources, Room use by week, Import rooms from aXcelerate, Add location, Add room, All 2, In use 0, Free 0, No hours 2, Inactive 0, Not ready 0, All locations, Previous week, This week, Next week, Edit location, Room 1, Active, Change, Workshop, All 6, No hours 4, Inactive 2, Not ready 4, aXcelerate import (set room), Delete, Pick courses, Room 8.1, Room 8.2 |
| /admin/lms/holidays | harbour, outback, slit |  | Open Reports, Open Resources, Victorian school holidays, Add break, Previous year, Next year, Everything, Public holidays 0, Term breaks 0, Every course, 1, 2, 3, 4, 5, 6, 7, 8, 9, Term breaks 9 |
| /admin/lms/enrolments | harbour, outback, slit | All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, All 3, In progress 0, All 1 | Open Reports, Open Resources, Add student, All 4, In progress 1, Pending 0, Deferred 0, Suspended 0, Cancelled 0, Completed 0, Filters, No batch 0, Deferral over / return asked 0, CoE exceptions used 0, Needs placement 0, PRISMS to report 0, Nothing, STUDENT, BATCH, STUDENT STATUS, UNITS, SIGN-IN, Message Ari Boateng, Draft, Invite, ⋯, Message Kit Lindqvist, Message Noor Ellery, Regular · R1 (Regular), PreReq · P1 (PreReq) |
| /admin/lms/setup | harbour, outback, slit | Overview, Fees, Units, Trainers, Rooms | Refresh, Open Reports, Open Resources, Add course, Active only, All enrolments, Hide the courses list, Setup not finished, Flyer, Edit, More actions, Overview, Sync again, Fees, Units, Trainers, Rooms, Refresh from Training.gov.au |
| /admin/lms/results | harbour, outback, slit |  | Open Reports, Open Resources, Choose a course, Choose a unit batch |
| /admin/lms/resource-calendar | harbour, outback, slit |  | Open Reports, Open Resources, Earlier, Later, Today, Timetable, Boxes, By resource, Theory rooms, Practical rooms, Day, Week, Month, Hours & time off, Holidays, Requests, New batch, All locations, All courses, All trainers, All rooms, 0 problems, More, Friday 1 Jan, Saturday 2 Jan, Sunday 3 Jan, Room 1, Free: Room 1, Fri 1, Morning, Free: Room 1, Sat 2, Morning, Free: Room 1, Sun 3, Morning |
| /admin/lms/avetmiss-reports | harbour, outback, slit |  | Open Reports, Open Resources, Build again, Download all (CSV), Download NAT files (.txt), Record as submitted to NCVER, 3 problems, TXT, CSV, 1 problem |
| /admin/lms/attendance | harbour, outback, slit |  | Open Reports, Open Resources, CoE, VoE, Mon 8 Feb, Tue 9 Feb, Present, Late, Absent, Excused |
| /admin/lms/assessments | harbour, outback, slit |  | Open Reports, Open Resources, + Add assessment, Hide the courses and units list |
| /admin/lms/master-calendar | harbour, outback, slit |  | Open Reports, Open Resources, Units + PreReq, Save VoE calendar, Automatic, Manual, Cycles, Calendar till, No course has finished its setup, Save |
| /admin/courses/course-demo-sit40521-harbour | harbour |  | Back to Courses |
| /admin/forms/hbr-8db3e175-form-contact | harbour |  | History, Save draft, Publish, Fields, Preview, Add field, Move up, Move down, Your NameTextrequired, Remove, Your EmailEmailrequired, Phone NoPhonerequired, MessageTextarearequired |
| /admin/course-fees/course-demo-sit40521-harbour | harbour | Overview, Fees, Units, Trainers, Rooms | Open Reports, Open Resources, Add course, Active only, All enrolments, Hide the courses list, Flyer, Edit, More actions, Overview, Fees, Units, Trainers, Rooms, Sync again |
| /admin/courses/course-demo-sit40521-harbour/fees | harbour | Overview, Fees, Units, Trainers, Rooms | Open Reports, Open Resources, Add course, Active only, All enrolments, Hide the courses list, Flyer, Edit, More actions, Overview, Fees, Units, Trainers, Rooms, Sync again |
| /admin/signing/templates | harbour, outback, slit |  | New template, Header & footer presets, Letterhead designer, Induction form, Refresh, Requests (0), All, Edit, Duplicate, Link to unit, Archive, Delete, Make inactive, Unarchive, Make active |
| /admin/signing/requests | harbour, outback, slit | All (0), Draft (0), Pending (0), Viewed (0), Partially signed (0), Completed (0), Declined (0), Expired (0), Voided (0) | New signing request, Refresh, Send due reminders now, Requests (0), All (0), Draft (0), Pending (0), Viewed (0), Partially signed (0), Completed (0), Declined (0), Expired (0), Voided (0), All types, Everyone |
| /admin/courses/course-demo-cpc30220-outback | outback |  | Back to Courses |
| /admin/forms/obt-86359008-form-contact | outback |  | History, Save draft, Publish, Fields, Preview, Add field, Move up, Move down, Your NameTextrequired, Remove, Your EmailEmailrequired, Phone NoPhonerequired, MessageTextarearequired |
| /admin/course-fees/course-demo-cpc30220-outback | outback | Overview | Open Reports, Open Resources, Add course, Active only, All enrolments, Hide the courses list, Setup not finished, Flyer, Edit, More actions, Overview, Sync again |
| /admin/courses/course-demo-cpc30220-outback/fees | outback | Overview | Open Reports, Open Resources, Add course, Active only, All enrolments, Hide the courses list, Flyer, Edit, More actions, Overview, Fees, Units, Trainers, Rooms |
| /admin/courses/course-6343c576f2014481ad33102844abd0fa | slit |  | Back to Courses |
| /admin/forms/form-agent | slit |  | History, Save draft, Publish, Fields, Preview, Add field, Move up, Move down, COMPANYSection Heading, Remove, Agent/Agency (Legal Name)Text, Trading NameText, ABN/ACNText, CONTACT DETAILSSection Heading, TitleDropdown, Given NameText, Family NameText, PossitionText, EmailEmail, PhonePhone, Street AddressText, Address Line 2Text, CityText, State / Province / RegionText, ZIP / Postal CodeText, CountryDropdown, AGENCY PROFILESection Heading, Years as an education agentText, If yes, please provide details:Text, Numbers of staff in your office:Text |
| /admin/course-fees/course-6343c576f2014481ad33102844abd0fa | slit | Overview, Fees, Units, Trainers, Rooms | Open Reports, Open Resources, Add course, Active only, All enrolments, Hide the courses list, Flyer, Edit, More actions, Overview, Fees, Units, Trainers, Rooms, Refresh from Training.gov.au |
| /admin/courses/course-6343c576f2014481ad33102844abd0fa/fees | slit | Overview, Fees, Units, Trainers, Rooms | Open Reports, Open Resources, Add course, Active only, All enrolments, Hide the courses list, Flyer, Edit, More actions, Overview, Fees, Units, Trainers, Rooms, Refresh from Training.gov.au |
| /admin | - |  |  |

## Agency and student portal screens (42)

| Address | Opened by the crawler at | Tabs | Buttons on it |
|---|---|---|---|
| /agency/text-invite | - |  |  |
| /agency/login | - |  |  |
| /agency/accept-invite | - |  |  |
| /agency/application-invite | - |  |  |
| /agency/dashboard | - |  |  |
| /agency/workspace | - |  |  |
| /agency/applications | - |  |  |
| /agency/applications/new | - |  |  |
| /agency/applications/:id | - |  |  |
| /agency/students | - |  |  |
| /agency/documents | - |  |  |
| /agency/courses | - |  |  |
| /agency/assessments | - |  |  |
| /agency/assessments/:id | - |  |  |
| /agency/learning | - |  |  |
| /agency/certificates | - |  |  |
| /agency/my-id | - |  |  |
| /agency/letters | - |  |  |
| /agency/career | - |  |  |
| /agency/board | - |  |  |
| /agency/friends | - |  |  |
| /agency/qualification | - |  |  |
| /agency/schedule | - |  |  |
| /agency/fees | - |  |  |
| /agency/attendance | - |  |  |
| /agency/hours | - |  |  |
| /agency/study-plan | - |  |  |
| /agency/practice | - |  |  |
| /agency/timetable | - |  |  |
| /agency/messages | - |  |  |
| /agency/notifications | - |  |  |
| /agency/bookings | - |  |  |
| /agency/commissions | - |  |  |
| /agency/tickets | - |  |  |
| /agency/tickets/:id | - |  |  |
| /agency/agency-profile | - |  |  |
| /agency/profile | - |  |  |
| /agency/agencies | - |  |  |
| /agency/users | - |  |  |
| /agency/all-applications | - |  |  |
| /agency/audit-log | - |  |  |
| /agency/registrations | - |  |  |

## Staff screens (21)

| Address | Opened by the crawler at | Tabs | Buttons on it |
|---|---|---|---|
| /staff/assessments | - |  |  |
| /staff/timetable | - |  |  |
| /staff/workspace | - |  |  |
| /staff/units | - |  |  |
| /staff/cohorts | - |  |  |
| /staff/reschedule | - |  |  |
| /staff/timesheet | - |  |  |
| /staff/leave | - |  |  |
| /staff/documents | - |  |  |
| /staff/profile | - |  |  |
| /staff/my-id | - |  |  |
| /staff/bookings | - |  |  |
| /staff/team/timesheets | - |  |  |
| /staff/team/leave | - |  |  |
| /staff/attendance | - |  |  |
| /staff/team/attendance | - |  |  |
| /staff/team | - |  |  |
| /staff/apply | harbour, outback, slit |  | Sign in, Enroll now, Back, Continue with Google, Create student account |
| /staff/onboard | harbour, outback, slit |  |  |
| /staff/offer | harbour, outback, slit |  |  |
| /staff/welcome | harbour, outback, slit |  |  |

## Platform screens (1)

| Address | Opened by the crawler at | Tabs | Buttons on it |
|---|---|---|---|
| /platform | harbour, outback, slit |  | Sign in, Enroll now, Show password, Continue with Google |

## Public screens (65)

| Address | Opened by the crawler at | Tabs | Buttons on it |
|---|---|---|---|
| /about-us | harbour, outback, slit |  | Agents, Students, Search courses |
| /our-courses | harbour, outback, slit |  | Agents, Students, Search courses, All, Certificate III, Certificate IV, Graduate Diploma |
| /courses/:slug | - |  |  |
| /information | harbour, outback, slit |  | Agents, Students, Search courses |
| /student-visa | harbour, outback, slit |  | Agents, Students, Search courses |
| /oshc | harbour, outback, slit |  | Agents, Students, Search courses |
| /forms-policies | harbour, outback, slit |  | Agents, Students, Search courses |
| /privacy-policy | harbour, outback, slit |  | Agents, Students, Search courses |
| /forms/:id | - |  |  |
| /agents | harbour, outback, slit |  | Agents, Students, Search courses |
| /become-an-agent | harbour, outback, slit |  | Agents, Students, Search courses |
| /careers | harbour, outback, slit |  | Agents, Students, Search courses |
| /careers/:id | - |  |  |
| /careers/:id/apply | - |  |  |
| /contact | harbour, outback, slit |  | Agents, Students, Search courses |
| /enroll-now | harbour, outback, slit |  | Agents, Students, Search courses |
| /* | - |  |  |
| /login | harbour, outback, slit |  | Sign in, Enroll now, Show password, Continue with Google |
| /forgot-password | harbour, outback, slit |  | Send reset link |
| /reset-password | harbour, outback, slit |  | Email me a new link |
| /sign | harbour, outback, slit |  | Request a new link |
| /go/:code | - |  |  |
| /friend/:code | - |  |  |
| /enquire | harbour, outback, slit |  |  |
| /enquire/:code | - |  |  |
| /check-tip/:token | - |  |  |
| /stop/:code | - |  |  |
| /pay/:token | - |  |  |
| /survey/:token | - |  |  |
| /guardian-sign | harbour, outback, slit |  |  |
| /bookings | harbour, outback, slit |  | Sign in, Enroll now, Show password, Continue with Google |
| /book/:handle | - |  |  |
| /book/:handle/:type | - |  |  |
| /booking | harbour, outback, slit |  |  |
| /certificate/:id | - |  |  |
| /verify | harbour, outback, slit |  | Code, Number, PDF or badge, Check |
| /verify/:code | - |  |  |
| /check-id/:code | - |  |  |
| /punch/:code | - |  |  |
| /audit/:token | - |  |  |
| /card/:slug | - |  |  |
| /policies/:slug | - |  |  |
| /check-letter/:code | - |  |  |
| /shared | harbour, outback, slit |  |  |
| /no-such-page | harbour, outback, slit |  | Agents, Students, Search courses |
| /courses/nothing | harbour, outback, slit |  | Agents, Students, Search courses |
| /careers/nothing | harbour, outback, slit |  | Agents, Students, Search courses |
| /forms/nothing | harbour, outback, slit |  | Agents, Students, Search courses |
| /policies/nothing | harbour, outback, slit |  |  |
| /check-letter/AAAA | harbour, outback, slit |  |  |
| /check-id/AAAA | harbour, outback, slit |  |  |
| /verify/AAAA | harbour, outback, slit |  | Code, Number, PDF or badge, Check |
| /card/nobody | harbour, outback, slit |  |  |
| /pay/AAAA | harbour, outback, slit |  |  |
| /survey/AAAA | harbour, outback, slit |  |  |
| /go/AAAA | harbour, outback, slit |  |  |
| /friend/AAAA | harbour, outback, slit |  |  |
| /enquire/AAAA | harbour, outback, slit |  |  |
| /check-tip/AAAA | harbour, outback, slit |  |  |
| /stop/AAAA | harbour, outback, slit |  | Yes, stop |
| /book/nobody | harbour, outback, slit |  |  |
| /certificate/AAAA | harbour, outback, slit |  |  |
| /audit/AAAA | harbour, outback, slit |  |  |
| /punch/AAAA | harbour, outback, slit |  | Sign in, Enroll now, Show password, Continue with Google |
| / | - |  |  |

## Screens and drawers with a form (87 source files)

components/account/PasswordSection.tsx, components/assistant/AssistantShell.tsx, components/assistant/LogiDesignSign.tsx, components/certificates/CertificateDocument.tsx, components/feature/ApplicationForm.tsx, components/feature/EnquiryForm.tsx, components/feature/PublicAssistant.tsx, components/feature/SiteHeader.tsx, components/signing/LegacySignPage.tsx, components/students/StudentProfilePanel.tsx, components/support/FeeRequestForm.tsx, components/support/NewTicketForm.tsx, components/support/SupportRequestForm.tsx, components/support/TicketList.tsx, components/support/TicketNotifyEmails.tsx, components/support/TicketView.tsx, pages/admin/AgencyDetailPage.tsx, pages/admin/assessments/panels/LearnerPreview.tsx, pages/admin/board/BoardAdminPage.tsx, pages/admin/board/BoardWriteTabs.tsx, pages/admin/CandidatesPage.tsx, pages/admin/components/AddBusinessForm.tsx, pages/admin/components/cohorts-simple/BatchDetailsDrawer.tsx, pages/admin/components/cohorts-simple/NewBatchDrawer.tsx, pages/admin/components/cohorts-simple/UnitStatusDrawer.tsx, pages/admin/components/EmployeeFormDialog.tsx, pages/admin/components/FlyerTemplatesCard.tsx, pages/admin/components/hrms/PersonDetails.tsx, pages/admin/components/rto/CourseFlyerDrawer.tsx, pages/admin/components/signing/FolderDrawer.tsx, pages/admin/DocumentFoldersPage.tsx, pages/admin/integrations/AxcelerateConnection.tsx, pages/admin/integrations/CommConnectionForm.tsx, pages/admin/integrations/ConnectionsPage.tsx, pages/admin/integrations/OwnConnections.tsx, pages/admin/integrations/PendingCredentialsForm.tsx, pages/admin/integrations/PermissionsForm.tsx, pages/admin/integrations/SettingsPage.tsx, pages/admin/lms/ChangeBatch.tsx, pages/admin/lms/TrainingGovCourseImport.tsx, pages/admin/SetPasswordPage.tsx, pages/admin/social/AskMe.tsx, pages/admin/social/TipCheck.tsx, pages/admin/studio/StudioItemDrawer.tsx, pages/admin/studio/StudioPage.tsx, pages/agency/accept-invite/page.tsx, pages/agency/agencies/page.tsx, pages/agency/application-invite/page.tsx, pages/agency/assessments/detail/page.tsx, pages/agency/assessments/detail/PdfWizard.tsx, pages/agency/board/Messages.tsx, pages/agency/board/page.tsx, pages/agency/board/Talk.tsx, pages/agency/certificates/ShareCertificatesDrawer.tsx, pages/agency/components/ApplicationHandoff.tsx, pages/agency/components/ApplicationWizard.tsx, pages/agency/components/ApplicationWorkspace.tsx, pages/agency/components/EnrolmentFirstStep.tsx, pages/agency/components/InductionHomeCard.tsx, pages/agency/components/StudentDetailsStep.tsx, pages/agency/components/StudentMobilePrompt.tsx, pages/agency/components/StudentPicker.tsx, pages/agency/components/UserDialog.tsx, pages/agency/learning/AiTutor.tsx, pages/agency/notifications/page.tsx, pages/agency/profile/page.tsx, pages/agency/users/page.tsx, pages/bookings/PublicBookingPage.tsx, pages/careers/apply/page.tsx, pages/enquire/EnquirePage.tsx, pages/enquire/FriendPage.tsx, pages/ForgotPasswordPage.tsx, pages/form/page.tsx, pages/guardian-sign/page.tsx, pages/login/AgentBusinessStep.tsx, pages/login/CompleteAgentProfile.tsx, pages/login/CompleteStudentProfile.tsx, pages/login/EnrolWizard.tsx, pages/login/page.tsx, pages/login/QuickSignIn.tsx, pages/ResetPasswordPage.tsx, pages/shared/SharedCertificatesPage.tsx, pages/SigningPage.tsx, pages/staff/components/OfferPanel.tsx, pages/staff/StaffOnboardingPage.tsx, pages/staff/StaffWelcomePage.tsx, pages/VerifyCertificatePage.tsx

## Edge functions (64) and their actions

- account-password: switch, reset, set, change
- address-search
- admin-view-as: version, end, agents, people
- asm-import: suggest_mapping, classify_fields
- attendance-agent: update
- attendance-files: purge, open, download, upload_start, upload_finish
- axcelerate-import: survey, search_courses, catalogue, search_students, search_agents, student_roster, start, retry, continue
- board-photo: sweep
- booking-guest
- calendly-admin: verify
- career-writer: improve, choices, questions
- certificate-badge
- certificate-share: open, file
- certificate-sign: student_letter, completion_letter, badge
- cms-admin-users: text_open, text_code_send, invite, reset, delete, list
- compliance-auditor: code, verify, file
- compliance-pack: approve, build, retry
- cricos-lookup: money, integer, boolean, code
- digital-id-check
- document-backup: run, check, restore, download, retention_check, isolation_check, samples_make, sample_remove, restore_missing
- document-classify
- document-signing: link_request, download, draft_save, address_search, attachment_upload, attachment_remove, code_send, code_verify, decline, sign, offer_payment_copy, scholarship_letter, onboarding_followup, tick, template_upload, template_duplicate, template_design, design_settings, studio_write, studio_issue, regulatory_check, studio_draft, studio_design, document_read, document_form_publish, document_form_file, template_preview, template_url, preview, create, admin_url, verify, send, resend, void
- email-sender
- guest-documents: open, consent, status, upload, retry, confirm, declare, finish
- holiday-sync
- intake-groups: diagnose
- integrations-admin: snapshot, add, settings, event_recheck, retry, permission, webhook_register, microsoft_state, microsoft_disconnect, microsoft_start, microsoft_organisation, oauth_app_save, oauth_setup, oauth_start, disable, enable, credential, revoke, oauth_app_remove, axcelerate_call, test
- integrations-credentials: save, clear
- integrations-refresh
- integrations-webhook
- letterhead-designer: design
- lms-bulk-worker
- notification-delivery
- omara-abr-enrich
- omara-discovery: status, discover, import_urls, link, refresh, check
- omara-ingest
- payments: status, confirm, link_status, link_confirm, settlement_sync, payout_apply, invoice_checkout, invoice_confirm, instalment_checkout, refund_execute, initial_expire, refresh, webhook_sync
- portal-admin-users: text_open, text_code_send, invite, resend, revoke, delete, 42501, 23505, 23514, 22023, 23503, P0002, lookup_agency_abn, create_agency, update, reset, student_email_change
- portal-application-delete: cleanup_queue, student_files
- portal-document-delete
- portal-document-extract
- portal-invite-activate: resend
- portal-self-register: lookup_abn, check_abn, register, 23505, 23514, 22023, 23503, P0002
- public-assistant
- public-assistant-index
- social-enquiry
- social-inbox: reviews, unreply, reply, hide, listen
- social-insights
- social-maker: replies
- social-publish: run, setup, find, check
- social-webhook
- staff-admin: hire, candidate_file, drain, retry_email, purge, add, invite_login, offer_send_login, offer_preview, send_documents, offer_generate, resend_login, send_invite, offer_send, offer_withdraw, activate, resend_activation, offer_upload, revoke_invite, reject
- staff-onboarding: documents_link, my_document_url, address_search, upload, classify, submit, offer_sign, offer_decline, contact_code_send, contact_code_verify, account_open, account_start, account_setup, offer_open, offer_view_url, open, save, answers, bank_save, expiry, remove, view_url, extract
- staff-register
- student-application-invite: guardian_send, guardian_open, guardian_code, guardian_verify, guardian_sign, diagnose, invite_check, invite_session, contact_code_send, string, retry
- student-office365: m365_status, people, groups, check_address, directory, licence_remove, licence_assign, signin_set, state, lookup, link, resend, create
- student-practice
- support-ticket-mail
- tga-course-import: unit_content, search, scope, create_core, sync, unit_lookup, unit_lookups, add_units, details, save
- unit-content-upload: prepare, finish, doc, ppt, xls, txt, csv
- unit-foe-fill
- usi-service: status, reverify, selftest, smoke, verify, bulk_verify, locate, create, countries
- validated-document-upload: carry
- xero-push: add, update, sync, details, preview, funds, calendar, payrun, payslips

## Database calls the screens make (650)

account_password_mine, acm_agreement_period, acm_commission_hold, activate_australian_course, admin_agency_directory, admin_delete_course, admin_delete_student, admin_menu_layout_save, admin_student_detail, admin_student_progress, admin_student_schedule, admin_student_study, admin_today, admin_view_as_agents_list, agency_admin_marn_set, agency_branch_save, agency_offices_get, agency_offices_set, agency_onboarding_move_get, agency_onboarding_templates, agency_people_set, agent_branch_admin_set, agent_branch_set, application_cc_default, application_date_sources, application_delete_linked_preview, application_document_carry_pending, application_form_default, application_form_info, application_form_move, application_form_policies, application_form_template_set_default, application_initial_payments, application_mailbox_log, application_package_check, application_signed_copy, application_signed_copy_file, application_signed_date_shift, application_staff_answers_save, application_status_usage, application_status_workflow, approvals_waiting, asm_ai_usage_summary, asm_attempt_history, asm_calendar, asm_import_unit_check, asm_is_admin, asm_layout_profile_get, asm_layout_profile_save, asm_mapping_decide, asm_mapping_suggestions_list, asm_my_signature, asm_office_layout, asm_office_layout_save, asm_pdf_attempt, asm_pdf_output_record, asm_pdf_output_reissue, asm_pdf_sign, asm_pdf_signatures_of, asm_student_assignment_for, asm_student_template, asm_template_get, asm_template_save, asm_trainer, attendance_board, attendance_unit_batch, australian_course_catalogue_aqf_levels, avetmiss_check_answers, avetmiss_code, avetmiss_code_search, avetmiss_student_missing, avetmiss_unit_result_options, avetmiss_unit_results_batch, avetmiss_unit_results_save, axcelerate_course_sides_apply, axcelerate_course_weeks, axcelerate_pending_resources, axcelerate_setup_courses, axcelerate_setup_records, backup_cycle_weeks, batch_activity, batch_admin, batch_backup_candidates, batch_backup_list, batch_backup_rule_save, batch_backup_set, batch_backup_settings, batch_calendar_get, batch_change_options, batch_change_student, batch_class_add, batch_class_edit, batch_create, batch_drawer, batch_edit_options, batch_generate_regular, batch_history, batch_holiday_backup_add, batch_make_bare, batch_master_starts, batch_move_student, batch_onfly_create, batch_override_resolve, batch_release, batch_rename, batch_resources_classes, batch_resources_options, batch_resources_set, batch_seats, batch_set_active, batch_set_seats, batch_set_status, batch_slot_check, batch_unit_move, batch_update, batch_week_claims, batch_week_copy_options, batch_week_get, batch_week_reschedule, batch_week_save, brand_letterhead_active, business_card_admin_get, business_card_admin_list, business_card_admin_save, business_card_admin_set, business_card_mine, business_card_save, business_rule_values, business_rules_admin, career_ai_choice_set, career_answers_draft, career_profile_mine, career_profile_save, catch_up_assign, catch_up_batch_create, catch_up_batch_unit_add, catch_up_close_finished, catch_up_days_create, catch_up_end_for, catch_up_finished_ids, catch_up_need, catch_up_place, catch_up_slots, catch_up_unit_edit, catch_up_unit_get, catch_up_unit_plan, catch_up_week_create, certificate_issued_email_resend, certificate_issued_list, certificate_ready_list, certificate_staff_detail, certificate_verify, change_application_status, class_reschedule, class_reschedule_board, class_reschedule_cancel, class_reschedule_decide, class_reschedule_free, class_reschedule_requests_list, class_reschedule_slots, class_reschedule_submit, class_sessions_read, classes_trainer_off, cms_admin_snapshot, cms_certificate_template_set_default, cms_clear_password_rotation, cms_commit, cms_flyer_template_set_default, cms_integration_secret_set, cms_integration_status, cms_public_revision, cms_public_snapshot, cms_user_prefs, coe_week_exceptions_list, cohort_add_member, cohort_catch_up_needed, cohort_change_start, cohort_delete, cohort_detail, cohort_exceptions, cohort_group_calendar, cohort_group_create_week, cohort_group_delete, cohort_group_unit_add, cohort_groups_overview, cohort_plan, cohort_remove_member, cohorts_overview, comm_channels_status, comm_conversations_list, comm_find_or_open, comm_open_conversation, comm_people, comm_send, comm_send_portal, comm_send_to_team, comm_staff_options, comm_team_archive, comm_team_microsoft_channels, comm_team_microsoft_set, comm_team_microsoft_test, comm_team_post, comm_team_save, comm_team_thread, comm_teams_list, comm_thread, comms_hold_admin, comms_testing_mode_admin, comms_testing_mode_status, completion_letter_data, completion_letter_get, compliance_access, compliance_auditor_create, compliance_auditor_list, compliance_auditor_stop, compliance_calendar, compliance_calendar_settings, compliance_check_facts, compliance_more_course_trainers, compliance_pack_downloaded, compliance_policy_facts, compliance_policy_links, compliance_policy_public, compliance_policy_studio, compliance_policy_unpublished, compliance_register_summary, compliance_review_add, compliance_score_save, compliance_setting_delete, compliance_setting_policy_set, compliance_setting_reset, compliance_setting_restore, compliance_setting_set, compliance_student_pick, compliance_student_support_admin, compliance_third_party_list, compliance_validation_list, compliance_validation_staff, compliance_validation_summary, compliance_values_list, compliance_wellbeing_incidents, compliance_wellbeing_list, contact_pending_mine, course_batch_choices, course_calendar_check, course_completion_dues, course_completion_get, course_completion_issue, course_completion_list_course, course_completion_revoke, course_completion_usi, course_completion_verify_code, course_end_preview, course_enrolment_pause, course_go_live, course_join_options, course_next_starts, course_own_weeks_save, course_prereq_gap_report, course_prereq_source_get, course_prereq_source_set, course_prereq_units, course_ready_sides, course_register_snapshot_save, course_room_use_set, course_rooms_set, course_setup_list, course_setup_ready, course_side_group, course_slot_check, course_slot_check_except, course_staff_gap, course_timetable_intakes, course_trainers_list, course_units_hours_to_fix, course_voe_hours_set, course_weekly_hours, delivery_batch, delivery_overview, delivery_unit, digital_id_admin_list, digital_id_admin_open, digital_id_mine, digital_id_print, digital_id_qr, digital_id_report_lost, digital_id_staff_photo_set, digital_id_student_photo_save, digital_id_turn, document_backup_configure, document_backup_map, document_backup_overview, document_backup_request_run, document_form_state, documents_register, documents_register_detail, email_account_audit_list, email_available, email_mgmt_enrolled_without_mailbox, enrolment_full_calendar, enrolment_missed, enrolment_return_complete, enrolment_return_plan, enrolment_unit_status, enrolment_workspace_extra, enrolments_workspace, finance_approval_decide, finance_approval_get, finance_approval_queue, finance_my_roles, finance_refund_exception_raise, finance_refund_status, finance_student_search, find_student_by_email, friend_page, hr_admin_job_applications, hr_admin_job_list, hr_admin_job_save, hr_admin_offer_letter_context, hr_admin_onboarding, hr_admin_onboarding_check, hr_admin_onboarding_extras, hr_admin_onboarding_pay_save, hr_admin_role_type_add, hr_admin_role_types, hr_admin_staff_delete, hr_admin_staff_detail, hr_admin_staff_doc_rename, hr_admin_staff_document_review, hr_admin_staff_employment_save, hr_admin_staff_leaving_preview, hr_admin_staff_list, hr_admin_staff_signed_upload_add, hr_admin_staff_signed_upload_remove, hr_admin_staff_signed_uploads, hr_admin_template_values, hr_leave_classes, hr_leave_my_classes, hr_staff_access, hr_staff_claim_account, hr_staff_me, hr_staff_onboarding_me, hr_trainer_invoice_attach, hr_trainer_invoice_hours_set, hr_trainer_pay_periods, hr_trainer_pay_schedule_set, identity_lock_state, imported_place_course, imported_setup_status, imported_waiting, induction_session_changes, induction_session_update, inherit_signs, initial_fees_admin, initial_fees_get, intake_enrol_batches, intake_enrol_options, intake_group, intake_onboard, intake_roll_forward, intake_week_pattern, jobs_open, kept_files_recent, leave_class_slots, letter_other_fees_save, letter_standard_footer, letter_standard_header, letterhead_apply, lms_attendance_summary, lms_backup_tasks, lms_batch_detail, lms_batches_overview, lms_batches_without_classes, lms_bulk_admin, lms_bulk_resources, lms_bulk_suggest_names, lms_dashboard, lms_enrolments_overview, lms_intake_students, lms_me, lms_menu_counts, lms_unit_resource_delete, master_last_end, master_relay_apply, master_relay_preview, master_unit_move, master_unit_move_check, master_units_prereq, my_class_schedule, my_course_completions, my_form_draft_save, my_form_submit, my_forms, my_organisations, my_prereq_classes, my_requests, notification_attachment_state, notification_event_settings_state, notification_gate_state, notification_invalid_recipients, notification_log_query, notification_save_attachment_mode, notification_save_legacy_event, notification_sender_state, offer_deposit_reminder_send, omara_agents_for_agency, omara_link_agents, omara_unlink_agent, outside_unit_decide, parallel_batch_add, payment_plan_changes_ceo, payment_plan_remove_zero, payment_scholarship_admin, placement_hours_check, placement_plan, placement_save, placement_save_backup, platform_me, portal_absence_cancel, portal_absence_info, portal_absence_request, portal_agency_courses, portal_agency_onboarding, portal_agent_set_status, portal_application_document_ids, portal_application_edit_resign, portal_application_starts, portal_application_statuses, portal_applications_signing_state, portal_assign_agent, portal_break_cancel, portal_break_request, portal_coe_document_content, portal_coe_document_list, portal_coe_document_upload, portal_coe_voe_issue, portal_course_options, portal_create_student_application, portal_dashboard, portal_deferral_info, portal_deferral_missed, portal_deferral_request, portal_delete_draft_prepare, portal_extend_request, portal_identity, portal_log_admin_access, portal_log_agency_change, portal_my_admin_branch, portal_my_business_agents, portal_my_calendar, portal_my_delivery, portal_my_enrolment, portal_my_fees, portal_my_learning, portal_my_password_created, portal_my_qualifications, portal_my_signing_password_needed, portal_my_students, portal_notification_cc, portal_offer_letter_content, portal_offer_letter_current, portal_offer_letter_sign_layout, portal_privacy_acknowledge, portal_privacy_notice, portal_query_applications, portal_refund_form_submit, portal_refund_forms, portal_refund_options, portal_refund_request, portal_registration_add_evidence, portal_registration_correct_coe, portal_registration_create, portal_registration_detail, portal_registration_exceptions, portal_registration_export, portal_registration_review_exception, portal_registration_transition, portal_registration_workbench, portal_remove_sms_contact, portal_resolve_access, portal_return_info, portal_return_request, portal_self_enrol_complete, portal_self_register_agent_complete, portal_set_application_status, portal_set_notification_preference, portal_set_sms_contact, portal_set_sms_preference, portal_start_blank_application, portal_start_student_draft, portal_status_catalog, portal_student_agency_options, portal_student_change_agent, portal_student_choose_agency, portal_student_find, portal_student_needs_mobile, portal_student_portal_state, portal_student_save, portal_student_search, portal_student_set_mobile, portal_student_withdraw, portal_submit_v2, portal_wizard_application, portal_wizard_invitation_status, portal_wizard_invite_accept, prereq_batch_create, prereq_batch_plan, prereq_calendar, prereq_class_admin, prereq_run_detail, prereq_side_info, prior_units_options, prior_units_save, public_course_facts, qi_survey_get, qi_survey_links, qi_survey_submit, qualification_consistency, qualification_status_date_problems, qualification_status_missed, qualification_tasks_open, regular_batch_create, regulatory_watch, resource_availability, resource_calendar, resource_calendar_flags, room_save, rto_activate_in_intake, rto_activate_options, rto_admin, rto_batch_place, rto_batches_hours_check, rto_busy_windows_from, rto_class_session_update, rto_class_sessions_generate, rto_class_sessions_list, rto_class_sessions_reset, rto_closed_days, rto_course_cricos_save, rto_course_flow, rto_course_prereqs, rto_course_units_order_save, rto_intake_busy_windows, rto_intake_load_set, rto_intake_loads, rto_intake_wizard, rto_master_cycles, rto_master_timetable, rto_readd_options, rto_readd_to_intake, rto_service_setting_save, rto_service_settings, rto_staff_place, rto_unit_hours_list, rto_unit_hours_save, rto_voe_calendar, rto_wizard_session, rule_bool, search_australian_course_catalogue, sign_template_use_letterhead, signing_admin, signing_mine, signing_template_flows, signing_template_version, signing_template_version_authors, signing_template_where_used, social_enquiry_page, social_link_open, social_stop, social_tip_answer, social_tip_open, staff_mfa_overview, staff_mfa_reset, staff_mfa_status, status_config_history, student_absence_decide, student_absence_requests_list, student_avetmiss_save, student_change_log, student_comm_send, student_comm_thread, student_communications, student_emergency_contact_save, student_letter_answers_save, student_letter_cancel, student_letter_check, student_letter_data, student_letter_decide, student_letter_get, student_letter_request, student_letter_staff_choices, student_letter_staff_new, student_letter_staff_open, student_letters_mine, student_letters_staff, student_letters_waiting, student_my_attendance, student_my_learning, student_my_profile, student_my_progress, student_name_correct, student_name_current, student_place, student_practice, student_profile_save, student_start_options, student_timeline, student_usi_needs_verified, student_usi_verified, students_without_intake, studio, studio_compliance, studio_design, studio_docs, studio_form_actions, studio_forms, studio_forms_live, studio_rel, studio_rule_values, studio_translations, studio_values, tenant_accept_pending_invites, tenant_admin_overview, tenant_config_overview, tenant_config_publish, tenant_config_save_draft, tenant_notification_overview, trainer_attendance_home, trainer_currency_status, trainer_delivery_day, trainer_my_units, trainer_session_attendance, trainer_session_attendance_save, trainer_week_hours, trainer_week_limits_set, trainer_workspace, unit_documents, unit_learning_file_limit, unit_prerequisites_set, unit_result_dates_fix, unit_status_back_to_auto, usi_bulk_candidates, usi_consent_set, usi_locate_confirm, usi_name_match_apply, usi_name_set, usi_staff_can_use, usi_state, vic_terms_request, vic_terms_response

## Tables the screens read directly (114)

academic_breaks, admin_menu_items, admin_menu_layout, agencies, agency_branches, agency_invitations, agency_memberships, agent_commissions, agents, annual_report_inputs, application_status_transitions, application_statuses, asm_assessments, asm_assignment_students, asm_assignments, asm_unit_elements, assessment_validations, avetmiss_codes, axcelerate_import_errors, axcelerate_import_runs, axcelerate_links, batch_allocations, batch_students, batch_week_times, certificates, classrooms, cms_certificate_templates, cms_course_units, cms_courses, cms_documents, cms_flyer_templates, cms_pages, cms_settings, cms_users, cohort_groups, communication_templates, compliance_auditor_events, compliance_cases, compliance_check_reviews, compliance_daily_scores, compliance_meeting_actions, compliance_more_records, compliance_pack_events, compliance_packs, compliance_policies, compliance_policy_events, compliance_policy_versions, compliance_register_events, compliance_settings, course_completion_files, course_default_rooms, course_fee_items, course_holiday_teaching, course_intakes, course_locations, document_folder_files, document_folder_items, document_folders, enrollment_application_consents, enrollment_application_courses, enrollment_application_documents, enrollment_application_messages, enrollment_application_status_history, enrollment_applications, enrollment_students, enrolment_pauses, finance_refund_transactions, governance_items, intake_batch_units, intake_batches, intake_enrolments, letter_other_fees, lms_audit_log, lms_unit_resources, lms_unit_students, locations, notification_preferences, notification_sms_contacts, payment_plan_templates, payments, persons_in_control, portal_audit_log, portal_notifications, portal_profiles, prereq_run_starts, public_assistant_faqs, public_assistant_usage_events, qi_survey_invites, qualification_tasks, regulatory_policy_links, regulatory_requirements, regulatory_source_versions, regulatory_sources, status_reasons, student_disabilities, student_external_documents, student_external_notes, student_external_profiles, student_prior_education, studio_change_set_items, studio_change_sets, studio_compliance_snapshots, studio_connections, studio_data_sources, studio_defaults, studio_designs, studio_events, studio_issued, studio_items, studio_links, studio_versions, trainer_development, unit_contents, unit_prerequisite_links

## File stores (20)

assessment-templates, axcelerate-documents, board-photos, certificates, compliance-more, compliance-packs, compliance-policies, compliance-policies-public, compliance-third-parties, desktop-app, enrollment-documents, finance-evidence, form-uploads, id-photos, leave-evidence, staff-documents, studio-assets, studio-issued, support-attachments, unit-content
