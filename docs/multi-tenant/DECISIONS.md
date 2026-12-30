# Decisions made during the build

| # | Decision | Why |
|---|---|---|
| 1 | Isolation sits underneath the existing functions (a role without row-security bypass, one policy per table) instead of editing 4,006 security-definer functions one by one. | A forgotten check then shows nothing instead of another RTO's data. |
| 2 | Every RTO runs the full system SLIT runs. `tenant_request_domain()` always answers "none", so the older, reduced tenant branches stay unused. | Those branches cover a small part of the modules. |
| 3 | The web address in `x-tenant-domain` chooses the RTO; it gives no access. Access needs a live membership in that RTO. | A browser value is only a request. |
| 4 | SLIT's web addresses in the migration: slit.edu.au, www.slit.edu.au, skyline-website-cms.vercel.app. Localhost addresses come only from the demo seed on the BRANCH. | These are the addresses the code already treated as SLIT's. |
| 5 | Staff logins (`cms_users`) stay one row per person; membership per RTO decides what is visible. For somebody working at several RTOs, an RTO admin can switch off access at their own RTO only; role and email changes go through the platform team. | One email keeps one role type across the platform. |
| 6 | Agencies, agents, branches and agency logins stay shared and are seen by the RTOs linked in `agency_tenants`. | Owner decision. |
| 7 | An HR staff profile belongs to one RTO; a person employed by two RTOs has two profiles. | Pay, leave and monitoring are separate per RTO. |
| 8 | Child tables get no owner column; their policy asks the parent. | Owner rule: no owner column where the parent proves it. |
| 9 | A Xero organisation id already uses the name `tenant_id` in three HR tables, so their owner column is `rto_id`. | Avoids confusing the two. |
| 10 | README_MULTI_TENANT.md stays untracked. | It is the owner's file and the repository is public. |
