# PR #293 — AI memory album on private Cloudflare R2

This change routes newly generated memory photos to the private Cloudflare R2 bucket `poyozz-ai-memories`. Supabase continues to store ownership, chat scope, captions, model/cost metadata and expiry timestamps. The bucket is not public; the Edge Function signs short-lived read URLs.

## Required TEST secrets

The TEST project must contain these Edge Function secrets (values stay in Supabase, never in GitHub or browser code):

- `R2_ACCOUNT_ID`
- `R2_BUCKET_NAME` = `poyozz-ai-memories`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_ENDPOINT` = `https://<AccountID>.r2.cloudflarestorage.com`
- `OPENROUTER_API_KEY` (existing OpenRouter credential used by POYOZZ AI)
- The image model route is fixed in the Edge Function: `openai/gpt-image-2.5-sunburst` first, then `openai/gpt-image-2.6-flare` after a failed attempt. No client-side model override is used.

The Edge Function checks that the endpoint account ID matches `R2_ACCOUNT_ID`. Do not enable public bucket access or expose R2 credentials to the browser. Image uploads are server-to-server, but the browser downloads signed R2 URLs with `fetch`, so configure bucket CORS for read access only:

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["Content-Length", "Content-Type", "ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

CORS does not make the bucket public; every object read still requires a valid five-minute signed URL. No browser PUT/POST CORS permission is needed. The wildcard origin is convenient for TEST previews; before production, replace it with the exact POYOZZ production origin and approved preview origins.

## Deployment order — TEST only

1. Apply `supabase/migrations/20261201180000_memory_album_r2_and_90_day_retention.sql`.
2. Apply `20261202100000_memory_photo_generation_billing.sql`, then `20261202120000_memory_photo_async_jobs.sql` in timestamp order.
3. Deploy `memory-album-r2`, `memory-album-worker`, and the shared `_shared/r2-memory-storage.ts` helper.
4. Deploy the updated `expire-memory-album-photos` and `purge-chat-deletions` workers.
5. Run `supabase/operations/schedule-memory-album-expiry.sql` once to create the Vault secrets and daily expiry schedule; then run `supabase/operations/schedule-memory-album-generation.sql` to schedule one async provider attempt every two minutes. Confirm Vault, pg_cron and pg_net are available first. Never place the service-role key in the repository or client.

## AI image behavior

- A player explicitly presses **生成回憶相片** from a single-chat or group-chat album.
- The server verifies ownership and active chat state, reads a bounded recent transcript, and asks OpenRouter for exactly one 1K portrait image.
- The image is stored directly in private R2; only the object key and metadata are written to Supabase.
- The provider-reported USD cost and model slug are recorded when returned. No transcript or raw prompt is persisted in the photo row.
- Read URLs are signed for five minutes. Album listing, download and background selection continue to use the same short-lived URL cache.
- The database trigger enforces 90 days from creation; the expiry worker clears matching chat-background references, deletes the R2 object, and then deletes metadata. Failures remain retryable.
- The chat deletion queue is also R2-aware, so deleting a chat does not strand its private image objects.

## Durable asynchronous generation

The browser calls `memory-album-r2?action=start`, which reserves 20 diamonds and creates a durable job, then returns a request ID without waiting for the image provider. The client stores that ID per account/chat in localStorage so closing the dialog or reloading the page does not silently start a second paid job. The dialog polls the authenticated `status` action and can resume polling the same request ID without creating a second charge. Inputs are locked while that request remains pending.

The scheduled `memory-album-worker` claims one job using a database row lock and lease. Each invocation processes exactly one provider attempt: GPT Image 2.5 Sunburst first; on a recorded provider failure, the job is returned to the queue for GPT Image 2.6 Flare on a later invocation. Model-specific errors are stored on the job. A successful image is written to private R2 under a request-derived object key, its metadata row uses the same request UUID, and one atomic RPC settles the reserved charge. If a worker is reclaimed after metadata insertion, it finds that row and settles the existing image instead of calling the provider again. If an interrupted upload left an object under another supported extension but no metadata row, the retry removes that orphan before writing the new output. Final failure records the error and invokes the idempotent refund RPC.

Each provider request has a 135-second abort timeout, below Supabase's 150-second request-idle ceiling so the worker has time to persist success or failure before the platform limit. The overall wait is not capped to one request: each model attempt is a separate durable invocation, with the next attempt scheduled later. HTTP provider errors, network transport failures, timeouts and malformed image outputs are recorded and can trigger the fallback model. A four-minute worker lease permits recovery if a worker invocation is terminated unexpectedly. Every lease claim is counted durably; after three claims, another expired processing lease is treated as repeated worker crashes, marked failed with `generation_worker_crash_limit`, and refunded exactly once. Independently, if a job has had no queue/worker update for 15 minutes, both the worker claim path and the authenticated status-poll RPC mark it failed and refund the reservation before any later worker can claim it. This lets the user recover a stalled reservation even if the cron worker is temporarily offline. Fresh queued/processing jobs are excluded from stale-charge recovery.

Temporary uploaded avatar references are stored in private R2 and removed after final success/failure. Existing HTTPS account-avatar URLs are passed through to the provider rather than fetched by the Edge Function. Do not expose the worker endpoint to browser clients; it accepts only the service-role bearer token and is invoked by the Vault-backed scheduler.

Do not apply migrations, deploy functions, or activate the scheduler until the migration replay and static/type checks pass. Keep PR #293 in Draft until TEST end-to-end checks pass.
## TEST acceptance

- Generate one image in a single chat and one in a group chat; confirm each appears only in its owning album.
- Confirm the image opens, downloads, can be renamed, and can be selected as the chat background.
- Confirm a fresh album load can obtain a new signed URL after the previous URL expires.
- Confirm the R2 bucket remains private and that the browser never receives R2 credentials.
- Confirm the Supabase row has the correct owner/chat scope, model, provider-reported cost (when available), and an expiry exactly 90 days after creation.
- Use a dedicated test row with an expired timestamp and invoke the expiry worker; verify it clears only the matching background, deletes the R2 object and metadata, and retries safely after a simulated failure.
- Soft-delete a disposable single/group chat and verify the existing chat-deletion queue deletes the R2 image after the chat retention period.
- Test with a second authenticated account and confirm it cannot sign or read another account's image.
- Confirm manual file-upload controls are absent; memory photos are AI-generated only.

No TEST migration, Edge Function deployment, Cron activation, PR merge, or production change is implied by this source update.

## Chat capture entry and image-model routing — in progress

- Single/group composer plus menus now label the entry **拍照** and open the capture dialog.
- The dialog supports character inclusion toggles, account-avatar default/removal/upload preview, story-context mode and custom-scene mode.
- The image prompt hard-requires Korean polished semi-realistic thick-painting art direction (韓系精緻厚塗).
- OpenRouter order: GPT Image 2.5 Sunburst primary, then GPT Image 2.6 Flare after a failed attempt. Each model attempt runs in its own scheduled worker invocation with a 135-second provider timeout and persistent model-specific diagnostics.
- The 20-diamond submit is wired to a server-side atomic wallet reservation/settlement flow; it never changes the browser wallet balance directly.
- Player avatar references are sent to the image provider for this generation only. Uploaded avatars do not overwrite the account profile.


## PR #293 — paid photo capture and unified album

- Apply migration `20261202100000_memory_photo_generation_billing.sql` before enabling the photo generation button.
- The authenticated Edge Function reserves exactly 20 diamonds and enqueues a durable job. The scheduled worker runs GPT Image 2.5 Sunburst first and GPT Image 2.6 Flare as fallback in separate invocations, stores the image in private R2, then settles the charge.
- Final generation/storage/metadata failure triggers an idempotent 20-diamond refund. Worker leases allow recovery after interruption; the browser polls the same request ID and does not create a second charge.
- The player avatar is sent as an OpenRouter Image API `input_references` data URL or HTTPS URL; uploaded avatar files are capped at 4 MB so the base64 request stays within the Edge Function request budget.
- Old test-only Supabase Storage album compatibility has been removed from the generation, signing, deletion and expiry paths. New memory photos are R2-only; old test photos are not migrated or retained.
- Selected character IDs are checked against the single-chat character or the group's persisted member snapshots before generation.
- Verify both the per-chat album overlay and the unified album page, including pagination, signed URLs, download, 90-day expiry, and the 20-diamond ledger entries.
- Keep this PR in Draft until the migration replay, static checks, Edge Function type-check, and TEST environment end-to-end generation/refund checks pass.


## Async job scheduling and status

- The new job migration is `20261202120000_memory_photo_async_jobs.sql`. It adds the RLS-protected job table and service-role-only enqueue, claim, attempt-record, completion and status RPCs.
- `memory-album-worker` processes one job/model attempt per invocation. The cron job name is `personax-memory-album-generation-worker`; cadence is every two minutes.
- The scheduler reuses Vault secrets `personax_project_url` and `personax_service_role_key` created by the expiry scheduler. Never add real secrets to this SQL file or commit them.
- The client retains the request ID in the open capture dialog and polls for up to 15 minutes per click. If still processing, the user can press the same button again to resume polling that same request ID. The request ID is stored before the start call so a lost start response does not create a second charge.
- Verify that primary failure is persisted and fallback runs on a later schedule, that final failure refunds exactly once, and that a repeated status request never charges again.
- Verify that a fresh queued/processing job is never refunded by the 15-minute stale-charge sweep, while a job with no update for 15 minutes is atomically marked failed before its reservation is refunded. Verify the status-poll RPC performs the same recovery when the scheduled worker is offline.
- Replaying the same request ID after success must return the durable `succeeded` job status; request IDs are globally unique across owners.
- Worker lease recovery reuses the request ID as the photo ID/object key, preventing duplicate metadata rows or orphaned image objects after a crash between R2 upload, metadata insert and charge settlement. Terminal job records clear custom scene, selected character IDs and temporary reference paths; old terminal records are pruned after 30 days.


## Meta Muse Image 2 — TEST first-run evaluation

- The memory album worker tries `meta/muse-image-2` first through the existing OpenRouter Images API and keeps GPT Image 2.5/2.6 as technical-failure fallbacks.
- Muse requests use `output_format: "png"`, portrait `aspect_ratio: "3:4"`, and the same bounded story prompt and optional player-avatar reference input.
- Provider safety/policy refusals are terminal for that job; they must not fall through to another image model. The normal idempotent failure/refund path remains responsible for settlement.
- No new API secret is required if the existing TEST `OPENROUTER_API_KEY` is active. Verify the key's OpenRouter account has access to `meta/muse-image-2`.
- TEST acceptance: run one existing single-chat photo scene and one group-chat scene; verify generated image, model slug, provider-reported cost when available, R2 object, album visibility and exactly-once wallet settlement/refund.
- This model route is a TEST evaluation change; do not promote it to production or change the production model route until quality, safety behavior and actual billed cost are reviewed.
