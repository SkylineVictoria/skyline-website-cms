# What only the owner can do

Nothing here was done in the build. No provider was called, no key was added. Never put a value in the repository: every name below is a Supabase Edge Function secret or a value typed into the screen named.

## 1. Stripe: every organisation gets paid into its own account
1. In your platform Stripe account turn on **Connect** (standard accounts, direct charges). Skyline takes no fee.
2. In Connect settings add one redirect address per organisation: `https://<its address>/admin/integrations/credentials`.
3. Add a webhook endpoint "Events on connected accounts": `https://<project>.supabase.co/functions/v1/integrations-webhook?source=stripe-connect`, with the checkout, payment intent, charge refund and dispute events.
4. Save the secrets `EF_PLATFORM_STRIPE_CLIENT_ID`, `EF_PLATFORM_STRIPE_CLIENT_SECRET`, `EF_PLATFORM_STRIPE_WEBHOOK_SECRET`.
5. The organisation's own Admin then presses Settings › Integrations › Stripe › **Connect with Stripe**. SLIT keeps its present Stripe connection and webhook.

## 2. Microsoft 365: every organisation approves its own tenant
1. In Entra register one **multi-tenant** app for Skyline with the application permissions SLIT's app has today.
2. In its manifest set `groupMembershipClaims` to `DirectoryRole`: Skyline accepts the approval only from a Microsoft administrator and reads that from the sign-in.
3. Add the same redirect address per organisation as for Stripe.
4. Save `EF_PLATFORM_MICROSOFT_CLIENT_ID` and `EF_PLATFORM_MICROSOFT_CLIENT_SECRET`.
5. A Microsoft administrator of the organisation presses Integrations › Microsoft 365 › **Connect**. An organisation may type its own app's details instead. SLIT keeps its own app.

## 3. The other services, per organisation
The organisation's Admin types these at Settings › Integrations. Until then the service is off for that organisation, with a message; it never uses SLIT's.

| Service | What the organisation needs |
|---|---|
| Email (Postmark) | its own server token and a confirmed sender address |
| SMS (ClickSend) | user name, key, sender name |
| USI | a credential issued to that RTO by the USI office |
| Document reading | its own OpenAI or Azure key (Azure in Australia) |
| Addresses | its own Geoscape key |
| Xero, DocuSign, Calendly, social accounts | connect with its own account; add its redirect address to each provider app first |
| PRISMS | no interface exists: the CoE is made in PRISMS by hand and recorded, as now |

## 4. Supabase
1. Authentication › URL Configuration: add `https://<its address>/**` for every organisation.
2. Authentication › Email Templates: use neutral wording. Skyline sends its own branded emails; these templates are only the fallback.
3. The first platform administrator is one row in `platform_admins` (see CUTOVER_AND_ROLLBACK.md). Being a CMS Admin never gives it.

4. Agency approval, automatic letters and the holiday update call a function from the database in the background. They need the Vault secrets of that project listed in docs/SUPABASE.md (the names end in `_function_url` and `_service_role_key`). They are not set on the BRANCH, so there these steps answer that background calls are not set up; set them only when the BRANCH may send by itself.

## 5. Web addresses
For each organisation: point its address to the hosting project, add it there, then in the platform area (`/platform`) open the organisation, add the address and confirm it with a note of how you proved it. An unconfirmed address is refused.

## 6. Desktop app 1.1.0
1. Test it with the installer named in the report (made-up data only).
2. After the website cutover: build and sign the release with your update key, upload it, publish it under Settings › Attendance. Version 1.0.6 keeps working until then.

## 7. To decide
- "ZZ Wizard Test College (demo)" was made while testing the wizard. It is suspended on the BRANCH and can stay.
- What an RTO pays Skyline: subscription billing was not built, as asked.
