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
2. Deploy `memory-album-r2` with `index.ts` and the shared `_shared/r2-memory-storage.ts` file.
3. Deploy the updated `expire-memory-album-photos` worker with the same shared R2 helper.
4. Deploy the updated `purge-chat-deletions` worker with the same shared R2 helper. It removes legacy objects from Supabase Storage and new AI images from R2 through the existing durable chat-deletion queue.
5. Run `supabase/operations/schedule-memory-album-expiry.sql` only after confirming Vault, pg_cron and pg_net are available. The schedule invokes the expiry worker daily at 03:17 UTC. Never place the service-role key in the repository or client.

## AI image behavior

- A player explicitly presses **生成回憶相片** from a single-chat or group-chat album.
- The server verifies ownership and active chat state, reads a bounded recent transcript, and asks OpenRouter for exactly one 1K portrait image.
- The image is stored directly in private R2; only the object key and metadata are written to Supabase.
- The provider-reported USD cost and model slug are recorded when returned. No transcript or raw prompt is persisted in the photo row.
- Read URLs are signed for five minutes. Album listing, download and background selection continue to use the same short-lived URL cache.
- The database trigger enforces 90 days from creation; the expiry worker clears matching chat-background references, deletes the R2 object, and then deletes metadata. Failures remain retryable.
- The chat deletion queue is also R2-aware, so deleting a chat does not strand its private image objects.

## Runtime limitation — must be resolved before enabling capture

The current generation handler awaits the image provider inside the original HTTP request. Each model attempt is configured for up to 240 seconds, but Supabase hosted Edge Functions have a 150-second request idle timeout, a 150-second Free-plan wall-clock limit, and a 400-second paid-plan wall-clock limit. The current synchronous two-model fallback can therefore be terminated by the platform before the configured provider timeout or fallback sequence completes.

Do not solve this by silently shortening the image-provider wait. Before enabling generation in TEST, move the provider calls into a durable asynchronous job flow: return a job/request ID immediately, process each model attempt in a separate bounded worker invocation, persist per-model failure details and final status, and let the client poll the job while the capture dialog remains responsive. The 20-diamond reservation must remain held during processing and settle/refund exactly once. The present synchronous handler is not yet safe to deploy for real generation.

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
- OpenRouter order: GPT Image 2.5 Sunburst primary, then GPT Image 2.6 Flare after a failed attempt. Each attempt has a 240-second timeout and retains model-specific failure diagnostics.
- The 20-diamond submit is wired to a server-side atomic wallet reservation/settlement flow; it never changes the browser wallet balance directly.
- Player avatar references are sent to the image provider for this generation only. Uploaded avatars do not overwrite the account profile.


## PR #293 — paid photo capture and unified album

- Apply migration `20261202100000_memory_photo_generation_billing.sql` before enabling the photo generation button.
- The Edge Function authenticates the caller, reserves exactly 20 diamonds through the service-role-only idempotent RPC, generates with GPT Image 2.5 Sunburst first and GPT Image 2.6 Flare as fallback, stores the image in private R2, then settles the charge.
- Any caught generation/storage/metadata failure triggers an idempotent 20-diamond refund. A later request also refunds abandoned reservations older than 15 minutes before starting a new generation.
- The player avatar is sent as an OpenRouter Image API `input_references` data URL or HTTPS URL; uploaded avatar files are capped at 4 MB so the base64 request stays within the Edge Function request budget.
- Old test-only Supabase Storage album compatibility has been removed from the generation, signing, deletion and expiry paths. New memory photos are R2-only; old test photos are not migrated or retained.
- Selected character IDs are checked against the single-chat character or the group's persisted member snapshots before generation.
- Verify both the per-chat album overlay and the unified album page, including pagination, signed URLs, download, 90-day expiry, and the 20-diamond ledger entries.
- Keep this PR in Draft until the migration replay, static checks, Edge Function type-check, and TEST environment end-to-end generation/refund checks pass.


## Durable asynchronous generation — implementation in progress

- New migration `20261202120000_memory_photo_async_jobs.sql` adds a private job table and service-role-only RPCs to enqueue, claim, record model attempts, complete, and query a generation job.
- The job record persists the selected character IDs, custom scene, temporary avatar reference key, current model index, per-model attempt diagnostics, and final photo ID. It does not expose job rows to authenticated browser roles.
- The intended worker cadence is one provider attempt per invocation. GPT Image 2.5 Sunburst runs first; only after its failure is GPT Image 2.6 Flare queued as the next attempt. The client should receive a request ID immediately and poll only the authenticated owner's job status.
- The provider attempt timeout will be bounded below Supabase's 150-second request-idle ceiling, leaving time for R2/database writes. This is a platform safety ceiling, not a user-facing short retry window: the overall job can continue across separate scheduled invocations.
- The 20-diamond charge remains reserved while the job is queued or processing. Only the successful completion RPC settles it; final model/storage failure refunds it idempotently. A stale worker lease can be reclaimed without creating a second charge.
- Before enabling this flow, the remaining worker, scheduler, client polling, temporary-reference cleanup, and tests must be completed. Do not apply this migration or deploy any function yet.
