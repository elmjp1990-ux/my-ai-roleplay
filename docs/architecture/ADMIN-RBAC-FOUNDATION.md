# POYOZZ Admin RBAC Foundation

## Scope

This is the first security foundation for the POYOZZ management console. It is intentionally server-only and does not expose management data through the browser's Supabase client.

## Database objects

All objects live in the non-public `admin_private` schema:

- `roles`: named administrator roles.
- `permissions`: atomic permission keys.
- `role_permissions`: explicit allow-list per role.
- `memberships`: maps an Auth user UUID to one active role.
- `audit_logs`: append-only administrative audit events.
- `action_requests`: approval envelope for future high-risk operations.
- `has_permission(user_id, permission_key)`: server-only permission check.

The schema and tables are not granted to `anon` or `authenticated`. RLS is enabled and forced on every table. Only trusted server-side code using the service role may access them. Do not add `admin_private` to PostgREST exposed schemas.

## Bootstrap administrator (TEST only)

The initial TEST super administrator is the existing, confirmed Auth account `poyozz2026@gmail.com`. Its Auth UUID is looked up by email in the migration; no password or credential is stored in the migration.

The migration seeds exactly this account as `super_admin`. Production must use a separate, deliberate bootstrap process and must not copy the TEST bootstrap email.

## Permission keys

Permissions are granular, for example:

- `automation.read` / `automation.manage`
- `players.read` / `players.update` / `players.status.manage`
- `payments.read` / `payments.manage`
- `wallet.read` / `wallet.adjust`
- `admin.memberships.read` / `admin.memberships.manage`
- `audit.read`

`super_admin` is a server-side override. Other roles receive explicit rows in `role_permissions`.

## Server API contract

The TEST authenticated context endpoint is deployed as `admin-context` with `verify_jwt = true`. It validates the caller's access token using Supabase Auth and returns only the caller's role and permission keys. Its implementation uses the project's `SUPABASE_PUBLISHABLE_KEYS` environment variable and the caller JWT; it does not require or expose a secret key. The database RPCs derive identity from `auth.uid()` and never accept a caller-supplied user ID.

The management API must:

1. Validate the user's access token with Supabase Auth (`auth.getUser(token)`), not trust a client-supplied user ID or email.
2. Reject anonymous users, deleted/inactive accounts, and users without an active membership.
3. Read the membership and permission list only through the self-scoped `public.admin_get_my_context()` RPC; direct access to `admin_private` remains denied.
4. Check the required permission on every management action, not only when rendering navigation.
5. Write audit events server-side; never accept actor identity, role, or outcome from the browser.
6. Never return service-role/secret keys or raw admin table access to the browser.
7. Use short-lived, minimal response payloads and avoid returning secrets or unnecessary personal data.

The context endpoint is deployed only to TEST. It uses the publishable key for Auth verification and PostgREST plus the user's JWT; it performs no privileged table access. Future management mutations that need service-level access must use the named Secret Key via the supported `@supabase/server` flow, after verifying the Edge Function environment variables.

## Audit rules

Audit rows are append-only. The actor UUID is stored as a snapshot without an Auth foreign key so deleting an Auth user cannot rewrite historical audit records. Do not store passwords, access tokens, secret keys, full payment credentials, or unnecessary private chat content in audit metadata.

High-risk actions (wallet adjustment, refund, account deletion, role change) must later use `action_requests`, require a separate approver where appropriate, expire automatically, and be idempotent.

## Verification

Run `supabase/tests/admin-rbac-foundation-scenarios.sql` against TEST after applying migrations. It checks:

- Exactly one active bootstrap super administrator.
- Super-admin permission checks succeed; unknown users and unknown permission keys fail.
- Support cannot adjust wallets.
- Finance cannot manage automations.
- `anon` and `authenticated` cannot access the admin schema, tables, or private permission function; only authenticated callers can execute the self-scoped context RPCs.
- RLS is enabled and forced.
- Audit immutability trigger exists.

These SQL assertions do not replace Edge Function integration tests. Those must additionally prove that an anonymous request receives 401 and a signed-in non-admin receives 403. Permission-denied behavior for future management actions must be tested per action.
