# Showing the demo organisations

Everything here uses the BRANCH (`aomupykvwxstqpzsumgl`) and made-up people. The logins are on the owner's computer in `C:\Users\goura\skyline-multi-tenant-logins.txt`, never in the repository.

## On this computer
1. In `C:\Users\goura\Desktop\Skyline-Website`, on branch `feature/multi-tenant-saas` with `.env` pointing at the BRANCH: `npm run dev`.
2. Open the address of the organisation:

| Organisation | Address |
|---|---|
| SLIT | http://slit.localhost:3001 (also http://localhost:3001) |
| Harbour Skills Institute (demo) | http://harbour.localhost:3001 |
| Outback Trades College (demo) | http://outback.localhost:3001 |
| Platform area | http://slit.localhost:3001/platform with the platform login |

Everybody signs in at `/login`. The SLIT demo admin also belongs to Harbour: use the name at the top right › Open another organisation.

## Filling or repeating the demo data
`node scripts/multi-tenant/seed-demo.mjs` (add `--dry` to try it and undo it). It proves that the target is the BRANCH first, adds only what is missing and sends no email.

## A second Vercel project (not created)
1. New project from the same repository, for example `skyline-demo`. Production branch: `feature/multi-tenant-saas`. The present project is not touched.
2. `vercel.json` deploys only `main`: the demo project needs its own setting for this branch, or deploy with `vercel deploy --prod`.
3. Environment variables: `VITE_PUBLIC_SUPABASE_URL` and `VITE_PUBLIC_SUPABASE_ANON_KEY` of the **BRANCH**. Never MAIN's. Leave the site URL variable empty: the page address decides the organisation.
4. `vercel.json` holds a content rule for the desktop app that names MAIN's Supabase address. The browser is not affected; the desktop app on the demo project would need the BRANCH address there.
5. Add one address per organisation (for example `harbour-demo.<your domain>`), then add and confirm each one in the platform area. The automatic `*.vercel.app` address is refused until it is confirmed for one organisation.
6. Supabase (BRANCH) › Authentication › URL Configuration: add these addresses.
