# POYOZZ Admin Console

## Entry and authentication

- Route: `/admin` (Vercel rewrite to `admin.html`).
- Separate static HTML/CSS/JS bundle; it does not load the player application or its route state.
- Uses the existing Supabase Auth session and the same project Publishable Key. Google OAuth is the sign-in provider, consistent with the main POYOZZ sign-in.
- The browser sends the public Publishable Key in `apikey` and the current user's access token in `Authorization: Bearer ...`. No Secret Key or service-role credential is sent to the browser.
- The `admin-context` Edge Function validates the JWT with Supabase Auth and calls the self-scoped context RPC. The function accepts a request Publishable Key only when it has the `sb_publishable_` prefix; it never treats that key as an authorization credential.
- A signed-in account without an active admin membership receives an access-denied screen. No client-side metadata or email allowlist grants admin access.

## Current UI scope

The first screen includes login, access-denied and verification-error states, a responsive management shell, role/permission summary, and a navigation/module catalog filtered by server-returned permission keys. Module cards are intentionally marked as under construction until each module has a server API that checks its permission on every action.

## Deployment

The static build allowlist includes `admin.html`, `admin.css`, and `admin.js`. Vercel rewrites `/admin` to `/admin.html`. This PR only targets TEST Preview; do not promote to production until HTTP integration tests and CI pass.
