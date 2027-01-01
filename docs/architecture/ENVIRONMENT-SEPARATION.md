# POYOZZ environment separation

## Goal

Use one application codebase for two isolated deployments:

- TEST: the existing Supabase project `ouyewoagbmtqehbofrje`.
- PRODUCTION: a separately created Supabase project with its own URL, publishable key, database, Auth users, Storage, and deployed Edge Functions.

The browser bundle must never contain a service-role key or any other privileged secret.

## Vercel environment variables

Configure these variables separately on each Vercel project (or deployment target):

| Variable | TEST | PRODUCTION |
| --- | --- | --- |
| `POYOZZ_ENVIRONMENT` | `TEST` | `PRODUCTION` |
| `POYOZZ_SUPABASE_URL` | Existing TEST project URL | New Production project URL |
| `POYOZZ_SUPABASE_PUBLISHABLE_KEY` | Existing TEST publishable key | New Production publishable key |

The publishable key is intended for browser use. Never put `SUPABASE_SERVICE_ROLE_KEY`, secret keys, provider credentials, or payment secrets in these variables.

The build also accepts `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` as aliases, but the `POYOZZ_*` names are preferred.

## Build safeguards

- Local builds default to the existing TEST project.
- Preview builds default to TEST until explicit environment variables are configured.
- A Vercel production build must target `PRODUCTION`.
- Production builds fail if the Production URL or publishable key is missing.
- Production builds fail if their Supabase URL points to the existing TEST project.
- Runtime configuration is emitted into `dist/runtime-config.js`; the source app and admin scripts read that shared object rather than embedding project credentials.

## Current scope and remaining work

This change isolates the player app and the current admin deployment per Supabase project. It does not yet create the Production Supabase project, copy database migrations, deploy Production Edge Functions, configure custom domains, or implement the single admin portal's secure cross-environment switching. Those are separate rollout steps and must be completed before opening the Production domain to players.
