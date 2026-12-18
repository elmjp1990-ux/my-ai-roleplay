import assert from "node:assert/strict";
import fs from "node:fs";

const html=fs.readFileSync("index.html","utf8");
const app=fs.readFileSync("app.js","utf8");
const appHtml=html+"\n"+app;
const videoRuntime=fs.readFileSync("character-video.js","utf8");
const compressor=fs.readFileSync("image-compression.js","utf8");
const memoryAlbum=fs.readFileSync("memory-album.js","utf8");
const memoryPhotoGeneration=fs.readFileSync("memory-photo-generation.js","utf8");
const memoryPhotoCapture=fs.readFileSync("memory-photo-capture.js","utf8");
const memoryPhotoNoticeMigration=fs.readFileSync("supabase/migrations/20261208100000_memory_photo_album_notice_sync.sql","utf8");
const shellCss=fs.readFileSync("index-shell.css","utf8");
const encounterScene=fs.readFileSync("encounter-scene.js","utf8");
assert.ok(html.includes('<script src="./memory-album.js"></script>'));
const singleBackground = memoryAlbum.slice(memoryAlbum.indexOf('async function applySingleMemoryPhotoBackground'), memoryAlbum.indexOf('async function applyGroupMemoryPhotoBackground'));
assert.match(singleBackground, /singleBackgroundRequests\.get\(panel\)===requestId/, 'Only the newest single-chat background request may update the panel');
assert.match(singleBackground, /String\(session\.background\|\|''\)==='memory-photo:'\+photoId/, 'A stale generated-photo load must not override a newer avatar or other background choice');
assert.ok((singleBackground.match(/if\(!isCurrentRequest\(\)\)return;/g)||[]).length>=2, 'Single-chat background loads must revalidate after each asynchronous fetch');
assert.match(singleBackground, /\$\('view'\)\?\.querySelector\('\.chat-main'\)===panel/, 'Background load must not update a replaced chat panel');

assert.doesNotMatch(html, /<script src=["']\.\/encounter-scene\.js["']><\/script>/,
  "Encounter presentation must not be downloaded during the initial app boot");
assert.match(app, /loadRuntimeModule\('\.\/encounter-scene\.js'\)/,
  "Encounter presentation must load before rendering an Encounter conversation");
assert.match(app, /window\.PoyozzEncounterSceneLoaded = true/);
assert.ok(html.includes('<script src="./image-compression.js"></script>'));
assert.ok(appHtml.includes('data-action="chat-background-save">保存背景</button>'), "chat background overlay must expose an explicit save action");
assert.match(shellCss,/\.chat-settings-overlay\s*\{[^}]*position:\s*absolute[^}]*overflow-y:\s*auto/, "chat settings overlay must be contained by the chat viewport rather than clipped as a fixed descendant");
assert.match(shellCss,/\.chat-settings-overlay \.chat-settings-save-row\s*\{[^}]*position:\s*sticky[^}]*flex:\s*0 0 auto/, "chat background save controls must remain visible at the bottom of the scroll viewport");
assert.ok(compressor.includes("window.PoyozzImageCompression=Object.freeze(api)"));
assert.ok(compressor.includes("async compressSceneAsset(file)"));
assert.ok(compressor.includes("file.size>5*1024*1024"));
assert.ok(compressor.includes("maxEdge:2048,targetBytes:1024*1024,maxOutputBytes:1536*1024"), "scene/map preset must preserve detail with 1 MB target / 1.5 MB hard cap at 2048 px");
assert.ok(compressor.includes("createImageBitmap"));
assert.ok(compressor.includes("URL.revokeObjectURL"));
function block(start,end,source=app){
  const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,"missing source block: "+start);
  return source.slice(a,b);
}

const imageCompressor=block("async function compressUploadImage","/* Chat sessions:",app);
assert.ok(imageCompressor.includes("window.PoyozzImageCompression.compress(file"));
assert.ok(imageCompressor.includes("maxEdge:Number(options.maxEdge)||1440"));
assert.ok(imageCompressor.includes("targetBytes:Number(options.targetBytes)||500*1024"));
assert.ok(imageCompressor.includes("maxOutputBytes:1*1024*1024"));
assert.ok(imageCompressor.includes("maxInputBytes=Number(options.maxInputBytes)||15*1024*1024"));
assert.ok(app.includes("maxEdge:1440,targetBytes:700*1024,maxInputBytes:5*1024*1024,preserveAlpha:true"), "character illustrations must target 700 KB with a 5 MB source limit");
assert.ok(app.includes("角色立繪原始檔不可超過 5 MB"));
assert.ok(app.includes("每張附加立繪原始檔不可超過 5 MB"));
assert.ok(app.includes("blob.size>1*1024*1024"), "uploaded character illustrations must have a 1 MB output hard cap");
assert.ok(imageCompressor.includes("preserveAlpha"));
assert.ok(imageCompressor.includes("return {...result,dataUrl}"));
assert.ok(!app.includes("compressUploadImage(file,{maxEdge:1440,targetBytes:500*1024,preserveAlpha:true})"), "character illustration uploads must not regress to the old 500 KB target");
assert.ok(!app.includes("compressUploadImage(file,{maxEdge:1600,targetBytes:500*1024,preserveAlpha:true})"));
assert.ok(!app.includes("compressUploadImage(file,{maxEdge:1800,targetBytes:700*1024,preserveAlpha:true})"));

const profileCompressor=block("async function compressProfileImage","// IMG-01:",app);
assert.ok(profileCompressor.includes("compressUploadImage(file,{maxEdge:256,targetBytes:120*1024,maxInputBytes:2*1024*1024,inputTooLargeError:'玩家頭像原始檔不可超過 2 MB。',preserveAlpha:true})"));
assert.ok(profileCompressor.includes("return compressed.dataUrl"));

const memoryAlbumEdge=fs.readFileSync("supabase/functions/memory-album-r2/index.ts","utf8");
const r2Adapter=fs.readFileSync("supabase/functions/_shared/r2-memory-storage.ts","utf8");
const retentionMigration=fs.readFileSync("supabase/migrations/20261201180000_memory_album_r2_and_90_day_retention.sql","utf8");
assert.ok(memoryPhotoCapture.includes('data-action="memory-photo-capture"'));
assert.ok(memoryAlbum.includes('回憶相片將保存 90 天，請記得及時下載保存哦。'), "chat album title must retain the 90-day reminder");
assert.doesNotMatch(memoryAlbum, /memory-album-toolbar/, "chat album must not repeat the 90-day reminder below its title");
assert.ok(memoryPhotoCapture.includes("將目前的畫面保留下來吧。</p>"));
assert.ok(memoryPhotoCapture.includes("可移除或上傳不同頭像，僅用於這次拍照。"));
assert.equal((memoryPhotoCapture.match(/>你的頭像<\/span>/g) || []).length, 1, "USER avatar label must appear once below the circular image");
assert.ok(memoryPhotoCapture.includes('alt="" aria-hidden="true"'), "avatar image alt text must not duplicate the visible label");
assert.ok(memoryPhotoCapture.includes("memory-capture-avatar-preview"));
assert.ok(memoryPhotoCapture.includes('aria-label="移除頭像"'));
assert.ok(memoryPhotoCapture.includes('memory-capture-avatar-label">你的頭像</span>'));
assert.ok(fs.readFileSync("memory-photo-states.css","utf8").includes("#memoryCaptureAvatar.memory-capture-avatar { display:flex!important; flex-direction:column!important; align-items:flex-start!important"), "USER avatar label and preview must align to the left");
assert.ok(memoryAlbum.includes("memoryPhotoPendingCardMarkup"), "album must render a generation placeholder for a queued photo job");
assert.ok(memoryAlbum.includes("watchMemoryPhotoGeneration"), "album must poll generation status without keeping the capture dialog open");
assert.ok(memoryPhotoCapture.includes("setUnread();") && memoryPhotoCapture.indexOf("setUnread();") < memoryPhotoCapture.indexOf("await readCaptureReference(dialog)"), "album cue must appear immediately before slow image preparation");
assert.ok(memoryPhotoCapture.includes("clearUnread();") && memoryAlbum.includes("persistMemoryPhotoAlbumUnread(true)"), "generation submission immediately persists the cross-device unread cue and failed validation clears it");
assert.ok(memoryAlbum.includes("memory_photo_album_notice_state") && memoryAlbum.includes("setInterval") && memoryAlbum.includes("visibilitychange"), "album unread state must sync from the account across devices and refresh while visible");
assert.ok(memoryAlbum.includes("memoryPhotoNoticeWrite=memoryPhotoNoticeWrite.catch") && memoryAlbum.includes("writeVersion!==memoryPhotoNoticeWriteVersion"), "account notice writes must stay ordered and stale reads must not overwrite a newer click");
assert.ok(memoryPhotoNoticeMigration.includes("ENABLE ROW LEVEL SECURITY") && memoryPhotoNoticeMigration.includes("auth.uid() = owner_id"), "cross-device notice state must be protected by owner-scoped RLS");
assert.ok(memoryAlbum.includes("button.appendChild(dot)") && memoryAlbum.includes("document.body.appendChild(hint)"), "purple dot must attach to the album button while hint uses viewport positioning");
assert.ok(appHtml.includes("memory-photo-album-anchor"), "single and group album controls must provide a dedicated positioning anchor");
assert.ok(memoryPhotoGeneration.includes("data-memory-photo-progress-bar") && memoryPhotoGeneration.includes("Math.min(95"), "album placeholder must animate progress until the job succeeds");
assert.ok(fs.readFileSync("memory-photo-states.css","utf8").includes("memory-photo-generating-orbit"), "album generation placeholder must animate while processing");

assert.ok(memoryPhotoCapture.includes("小提醒：圖片會保存在回憶相簿內，最多保存 90 天，請及時下載。"));
assert.doesNotMatch(memoryPhotoCapture, /固定風格：韓系精緻厚塗/, "capture dialog must not display a style prompt");
assert.doesNotMatch(appHtml, /class="chat-announcement"[^>]*data-action="nav"[^>]*data-page="album"/,
  "chat list must not show a second album entry above customer service");
assert.equal((appHtml.match(/data-action="chat-overlay" data-kind="album" aria-label="回憶相簿"/g) || []).length, 2,
  "single and group chat headers must retain their album photo entry");
assert.ok(memoryPhotoCapture.includes("action:'start',chat_type:type,chat_id:chatId"));
assert.ok(memoryPhotoGeneration.includes("action:'status',request_id:requestId"));
assert.ok(memoryAlbum.includes("action:'list_failed',chat_type:type,chat_id:chatId"), "album must restore failed generation jobs from server history");
assert.ok(memoryAlbum.includes('data-action="memory-photo-failed-delete"'), "failed history cards must expose an explicit delete action");
assert.ok(memoryPhotoGeneration.includes("action:'delete_failed',request_id:requestId"), "failed job deletion must be owner-scoped through the album API");
assert.ok(memoryAlbumEdge.includes('if (action === "list_failed")') && memoryAlbumEdge.includes('if (action === "delete_failed")'), "album API must provide durable failed-job listing and deletion");
assert.ok(memoryAlbumEdge.includes('.eq("owner_id",user.id)') && memoryAlbumEdge.includes('generation_refund_not_confirmed'), "failed-job deletion must verify ownership and completed refund");
assert.ok(memoryPhotoGeneration.includes("charge_status==='refunded'"), "failed card must not claim a refund until the backend confirms settlement");
assert.ok(memoryAlbum.includes("job.charge_status==='refunded'") && memoryPhotoGeneration.includes("statusData.charge_status==='refunded'"), "failed-card deletion must stay unavailable until refund confirmation");
assert.ok(memoryAlbumEdge.includes('select("payment_method,status,cost")'), "generation status must include the refund settlement state");
assert.ok(memoryAlbum.includes("memoryPhotoPendingCardMarkup") && memoryAlbum.includes("watchMemoryPhotoGeneration"), "generation work must continue from the album without holding the capture dialog open");
assert.ok(memoryAlbum.includes("poyozz-memory-photo-pending:"),
  "pending photo request IDs must survive dialog close/reopen and page reload");
assert.ok(memoryPhotoCapture.includes("setPendingMemoryPhotoRequest(dialog,requestId)"));
assert.ok(memoryPhotoCapture.includes("clearPendingMemoryPhotoRequest(dialog)"));
assert.ok(memoryPhotoCapture.includes("if([400,402,403,404].includes(Number(startError.context?.status)))"),
  "ambiguous start errors must preserve the idempotency key");
assert.ok(memoryPhotoGeneration.includes("errorPayload?.error==='generation_job_not_found'"),
  "only an explicit generation_job_not_found response may clear a pending photo request");
assert.ok(memoryPhotoGeneration.includes("statusError.context.clone()"),
  "status polling must inspect the structured error body before treating an HTTP 404 as a missing job");
assert.ok(memoryPhotoGeneration.includes("if(httpStatus===404){console.warn"),
  "unclassified 404 responses must retain the idempotency key and retry instead of telling users to retake a photo");
assert.ok(memoryPhotoGeneration.includes("因安全規範無法生成該圖片，請嘗試修改場景或提示詞。"),
  "provider content-policy HTTP 400 failures must tell users to change the scene prompt");
assert.ok(memoryPhotoGeneration.includes("本次使用的 1 張圖片生成券已退還。") &&
  memoryPhotoGeneration.includes("本次使用的 20 顆鑽石已退還。"),
  "terminal failures must name the exact refunded resource when the payment method is known");
assert.ok(memoryPhotoGeneration.includes("paymentMethodKey=key+':payment-method:'+requestId"),
  "polling must recover the exact payment method saved for this request");
assert.ok(memoryAlbumEdge.includes('.select("payment_method,status,cost").eq("owner_id",userId).eq("request_id",requestId)') &&
  memoryAlbumEdge.includes("payment_method:charge?.payment_method||null"),
  "status API must return the server-confirmed payment method for cross-device refund messaging");
assert.ok(memoryPhotoCapture.includes("payment-method:'+activeRequestId") &&
  memoryPhotoCapture.includes("startData.payment_method"),
  "generation submission must persist the server-confirmed payment method for refund messaging");
assert.ok(memoryPhotoGeneration.includes("if([401,403].includes(httpStatus))throw statusError"),
  "authorization errors must stop polling while retaining the pending request ID");
assert.ok(memoryAlbum.includes("action:'delete',photo_id:photo.id"));
const memoryPhotoWorker=fs.readFileSync("supabase/functions/memory-album-worker/index.ts","utf8");
const asyncJobsMigration=fs.readFileSync("supabase/migrations/20261202120000_memory_photo_async_jobs.sql","utf8");
const memoryPhotoReplay=fs.readFileSync("supabase/drafts/replay-memory-album-billing-and-async-jobs.sql","utf8");
assert.ok(memoryPhotoReplay.includes("IF public.expire_stale_memory_photo_generation_jobs(v_user,v_req1) <> 1"),
  "stale-job replay must call the explicit expiry RPC before enqueuing a replacement job");
assert.ok(memoryPhotoReplay.includes("lease_started_at=now()-interval '5 minutes'"),
  "stale-job replay must simulate an expired worker lease instead of backdating trigger-managed updated_at");
assert.ok(memoryPhotoReplay.includes("v_result := public.get_memory_photo_generation_job(v_user,v_req5)"),
  "status polling replay must independently recover a stalled processing lease");
assert.doesNotMatch(memoryPhotoReplay,/SET updated_at=now\(\)-interval '16 minutes'/,
  "replay must not backdate updated_at when a trigger refreshes it");
const generationSchedule=fs.readFileSync("supabase/operations/schedule-memory-album-generation.sql","utf8");
assert.ok(generationSchedule.includes("personax-memory-album-generation-worker"));
assert.ok(generationSchedule.includes("'*/2 * * * *'"));
assert.ok(generationSchedule.includes("/functions/v1/memory-album-worker"));
assert.ok(generationSchedule.includes("poyozz_service_role_key"));
assert.ok(memoryPhotoWorker.includes('https://openrouter.ai/api/v1/images'));
assert.ok(memoryPhotoWorker.includes("openai/gpt-image-2.5-sunburst"));
assert.ok(memoryPhotoWorker.includes("openai/gpt-image-2.6-flare"));
assert.ok(memoryPhotoWorker.includes("image_provider_transport_error:"),
  "primary network failures must be recorded and sent through the fallback model");
assert.ok(memoryPhotoWorker.includes("符合人物既有設定、並依照目前現有場景產出的場景圖片"), "AI prompt must only require character consistency and current-scene image generation");
assert.equal((memoryPhotoWorker.match(/\.order\("created_at", \{ ascending: false \}\)\.limit\(6\);/g)||[]).length,2, "single and group prompts must use only the latest six chat messages");
assert.doesNotMatch(memoryPhotoWorker,/non-explicit|No lettering|do not depict anyone as a minor|mandatory|Only depict these selected characters/, "worker prompt must not add unsolicited content restrictions");
assert.ok(memoryPhotoWorker.includes("玩家頭像參考圖已提供") && memoryPhotoWorker.includes("body.input_references"), "provided player avatar must be used as a visual reference for image generation");
assert.ok(memoryPhotoWorker.includes("input_references"));
assert.ok(memoryPhotoWorker.includes('response_format: "b64_json"'),
  "image output must be returned inline and copied directly to private R2");
assert.ok(memoryPhotoWorker.includes("const photoId = requestId"), "worker retries must reuse a deterministic photo ID");
assert.ok(memoryPhotoWorker.includes("recovered_existing_photo"),
  "a worker reclaimed after metadata insertion must settle the existing photo instead of generating again");
assert.ok(memoryPhotoWorker.includes("memory_photo_recovery_lookup_failed"));
assert.ok(memoryPhotoWorker.includes('for (const extension of ["png", "jpg", "webp"])'),
  "crash-retried uploads must clean alternate-extension orphan objects");
assert.ok(memoryPhotoWorker.includes("if (!retry) await cleanupTemporaryReference(admin,job)"), "temporary references must be cleaned after terminal failure while primary-model retries retain them for fallback");
assert.doesNotMatch(memoryPhotoWorker,/if \(final &&/, "worker cleanup must not reference removed final state");
assert.ok(memoryPhotoWorker.includes("memory_photo_charge_settlement_outcome_unknown"), "unknown settlement outcomes must not delete potentially committed photos");
assert.ok(memoryPhotoWorker.includes("claim_memory_photo_generation_job"));
assert.ok(memoryPhotoWorker.includes("record_memory_photo_generation_attempt"));
assert.ok(memoryPhotoWorker.includes("complete_memory_photo_generation_job"));
assert.ok(memoryPhotoWorker.includes("135_000"), "each provider attempt must fit inside the Edge Function idle ceiling");
assert.ok(memoryPhotoWorker.includes("putR2Object(path"));
assert.ok(memoryAlbumEdge.includes("enqueue_memory_photo_generation"));
assert.ok(memoryAlbumEdge.includes("get_memory_photo_generation_job"));
assert.doesNotMatch(memoryAlbumEdge,/api\/v1\/images|240_000/,
  "the authenticated API must enqueue and report jobs, never synchronously wait for image generation");
assert.ok(asyncJobsMigration.includes("FOR UPDATE SKIP LOCKED"));
assert.ok(asyncJobsMigration.includes("status='queued'"));
assert.ok(asyncJobsMigration.includes("memory_photo_generation_jobs"));
assert.ok(asyncJobsMigration.includes("get_memory_photo_generation_job"));
assert.ok(asyncJobsMigration.includes("expire_stale_memory_photo_generation_jobs"),
  "worker claims and status polling must expire stalled jobs and refund them");
assert.ok(asyncJobsMigration.includes("PERFORM public.expire_stale_memory_photo_generation_jobs(p_user_id,p_request_id)"),
  "a user status poll must recover a stalled job even when the cron worker is offline");
assert.ok(asyncJobsMigration.includes("SELECT * INTO v_job FROM public.memory_photo_generation_jobs WHERE request_id=p_request_id;"),
  "idempotent job replay must resolve the durable job before billing");
assert.ok(asyncJobsMigration.includes("v_job.owner_id<>p_user_id"),
  "a request ID cannot be replayed by another owner");
assert.ok(r2Adapter.includes("R2_ACCOUNT_ID"));
assert.ok(r2Adapter.includes("PutObjectCommand"));
assert.ok(r2Adapter.includes("GetObjectCommand"));
assert.ok(r2Adapter.includes("DeleteObjectCommand"));
assert.ok(r2Adapter.includes('requestChecksumCalculation: "WHEN_REQUIRED"') && r2Adapter.includes('responseChecksumValidation: "WHEN_REQUIRED"'), "R2 uploads must avoid optional AWS CRC32 middleware that can throw signed/unsigned range errors in Deno");
assert.ok(memoryPhotoWorker.includes('stage = "provider_request"') && memoryPhotoWorker.includes('stage = "provider_response"') && memoryPhotoWorker.includes('stage = "r2_upload"'), "generation failures must identify whether OpenRouter was called and whether R2 upload failed");
assert.ok(memoryPhotoWorker.includes('p_attempt: { model: model || "unknown", stage, error: message }'), "provider attempt history must retain the exact failure stage");
assert.ok(retentionMigration.includes("interval '90 days'"));
assert.ok(retentionMigration.includes("generation_cost_usd"));

const chatDeleteWorker=fs.readFileSync("supabase/functions/purge-chat-deletions/index.ts","utf8");
assert.ok(chatDeleteWorker.includes("deleteR2Object(objectPath)"));
assert.ok(chatDeleteWorker.includes("r2_delete_failed"));
assert.doesNotMatch(chatDeleteWorker,/supabase\.storage\.from/,
  "chat deletion must not retain legacy Supabase Storage memory-photo cleanup");

const videoCompressor=block("async function compressCharacterAvatarVideo","async function uploadCharacterAvatarVideo",videoRuntime);
assert.match(videoCompressor,/maxEdge<=960/);
assert.match(videoCompressor,/videoBitsPerSecond:650000/);
assert.match(videoCompressor,/captureStream\(24\)/);
assert.match(videoCompressor,/blob\.size>2\*1024\*1024/);
assert.match(videoCompressor,/new File\(\[blob\]/);
assert.match(videoCompressor,/stream\.getTracks\(\)\.forEach/);
const videoUploader=block("async function uploadCharacterAvatarVideo","// Visible character videos share",videoRuntime);
assert.match(videoUploader,/const optimized=await compressCharacterAvatarVideo\(file\)/);
assert.match(videoUploader,/upload\(path,optimized/);
assert.doesNotMatch(videoUploader,/upload\(path,file/);

// Bound the import contract by the next stable event-listener block; comments may move during UI refactors.
const importFlow=block("async function importCharacter(file)","document.addEventListener('error',event=>{");
assert.match(importFlow,/compressUploadImage\(importedFile/);
assert.match(importFlow,/syncCharacterIllustrations\(character,user\.uid\)/);

const encounterLoader=block("async function hydrateEncounterGalleryIllustration","async function refreshCharacterIllustrationSignedUrl");
assert.match(encounterLoader,/\.eq\('asset_type','gallery'\)/);
assert.match(encounterLoader,/\.limit\(1\)/);
assert.match(encounterLoader,/getCharacterIllustrationSignedUrl\(row\.storage_path\)/);
assert.doesNotMatch(encounterLoader,/loadCharacterIllustrationAssets\(/);
assert.match(encounterLoader,/encounterGalleryIllustrationCache\.get\(key\)/);
assert.match(encounterLoader,/encounterGalleryIllustrationInflight\.has\(key\)/);
assert.match(encounterLoader,/requestUid=currentUser\(\)\?\.uid\|\|null/);

const encounterLifecycle=block("const encounterRenderLifecycle=window.PoyozzChatRenderLifecycle","document.addEventListener('click',event=>{",encounterScene);
assert.match(encounterLifecycle,/register\('afterSingleConversation','encounter\.single-scene'/);
assert.match(encounterLifecycle,/register\('afterMessages','encounter\.progressive-dialogue'/);
assert.match(encounterLifecycle,/if\(!session\?\.encounterMode\|\|!panel\)return/);
assert.match(encounterLifecycle,/panel\.style\.setProperty\('--encounter-scene-photo'/);
assert.match(encounterLifecycle,/void hydrateEncounterGalleryIllustration\(character\.id,selectedIllustrationId\|\|null\)/);
assert.match(encounterLifecycle,/existingSprite\.dataset\.encounterSource!==halfBodyImage/);
assert.match(encounterLifecycle,/defaultSceneImage='\.\/encounter-default-scene\.webp'/);
assert.doesNotMatch(appHtml,/installEncounterRenderWrapper|wrappedRenderConversation|wrappedRenderMessages/);

const groupOpen=block("async function groupOpen(groupId)","async function openGroupBackgroundSettings");
assert.doesNotMatch(groupOpen,/from\('chat_memory_photos'\)/,
  "opening a group must not query or sign unused memory photos");
assert.match(groupOpen,/memoryPhotos:\[\]/);
const groupBackgroundSettings=block("async function openGroupBackgroundSettings","function ");
assert.match(groupBackgroundSettings,/from\('chat_memory_photos'\)/);
assert.match(groupBackgroundSettings,/memoryPhotoSignedUrlManager\.getMany/);
assert.match(appHtml,/memoryPhotoSignedUrlManager\.getMany/);
assert.doesNotMatch(appHtml,/createSignedUrl\([^)]*\.storage_path/,
  "all memory-photo signed URL callsites must use the shared UID/path cache");

assert.match(html,/href="\.\/LOGO_WEBICON\.webp"/);
assert.match(html,/src="\.\/LOGO_WEBLOGO\.webp"/);
assert.match(html,/src="\.\/LOGO_WEBICON\.webp"/);
assert.doesNotMatch(html,/raw\.githubusercontent\.com\/elmjp1990-ux\/my-ai-roleplay\/main\/LOGO_WEB/);


assert.match(videoRuntime,/characterVideoSignedUrlManager=window\.PoyozzSignedUrlManager\.create/);
assert.match(videoRuntime,/cacheTtlMs:270000,refreshSkewMs:30000,maxEntries:100/);
assert.match(appHtml,/getCharacterVideoSignedUrl\(draftVideoPath\)/);
assert.doesNotMatch(appHtml+videoRuntime,/characterVideoSignedUrlCache|characterVideoSignedUrlInflight/);

const memoryUrlAdapter=block("const memoryPhotoSignedUrlManager","const characterIllustrationMetadataInflight");
assert.ok(memoryUrlAdapter.includes("window.PoyozzSignedUrlManager.create"));
assert.ok(memoryUrlAdapter.includes("cacheTtlMs:240000"));
assert.ok(memoryUrlAdapter.includes("refreshSkewMs:15000"));
assert.ok(memoryUrlAdapter.includes("maxEntries:250"));
assert.ok(memoryUrlAdapter.includes("isCurrent:context=>(currentUser()?.uid||null)===(context?.uid||null)"));
assert.ok(memoryUrlAdapter.includes("functions.invoke('memory-album-r2'"));
assert.ok(memoryUrlAdapter.includes("action:'sign'"));
assert.ok(memoryUrlAdapter.includes("storage_paths:paths"));
assert.ok(memoryUrlAdapter.includes("uid+':'+storagePath"));
assert.ok(memoryUrlAdapter.includes("memoryPhotoSignedUrlManager.invalidate(uid+':'+storagePath)"));

function albumBlock(start,end){
  const a=memoryAlbum.indexOf(start),b=memoryAlbum.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,"missing memory album source block: "+start);
  return memoryAlbum.slice(a,b);
}
const albumLoader=albumBlock("async function loadAlbum(type,chatId,options={})","async function applySingleMemoryPhotoBackground");
assert.ok(albumLoader.includes("memoryPhotoSignedUrlManager.getMany"));
assert.doesNotMatch(albumLoader,/if\(!imageUrl\)[^\n]*signedError/);
const photoDelete=albumBlock("if(button.dataset.action==='memory-photo-delete')","if(button.dataset.action==='memory-photo-background')");
assert.ok(photoDelete.includes("invalidateMemoryPhotoSignedUrl(photo.storage_path,uid)"));
assert.ok(photoDelete.includes("functions.invoke('memory-album-r2'"));
assert.ok(photoDelete.includes("action:'delete'"));
const photoDownload=albumBlock("async function downloadCompressedMemoryPhoto","document.addEventListener");
assert.ok(photoDownload.includes("fetchMemoryPhotoDownloadBlob(cached)"), "both album download paths must use the authenticated R2 proxy");
assert.ok(memoryAlbum.includes("action:'download'"), "downloads must not depend on browser R2 CORS");
assert.ok(app.includes("get_my_memory_photo_transaction_chat_names"), "wallet ledger resolves photo transactions to their chat");
assert.ok(app.includes("memory_photo_generation_charge: '生成拍照'"), "photo charge uses a Chinese ledger label");

const profileCompressorUpdated=block("async function compressProfileImage","// IMG-01:");
assert.ok(profileCompressorUpdated.includes("compressUploadImage(file,{maxEdge:256,targetBytes:120*1024,maxInputBytes:2*1024*1024,inputTooLargeError:'玩家頭像原始檔不可超過 2 MB。',preserveAlpha:true})"));

const illustrationUploader=block("async function uploadCharacterIllustrationDataUrl","async function syncCharacterIllustrations");
assert.match(illustrationUploader,/blob\.size>1\*1024\*1024/);
assert.equal([...(appHtml+videoRuntime).matchAll(/\.upload\(/g)].length,2,
  "main application upload paths must stay covered by the image/video compression checks");
assert.equal([...memoryAlbum.matchAll(/\.upload\(/g)].length,0,
  "memory photos must be AI-generated server-side and stored directly in private R2");

const wordmarkBytes=fs.statSync("LOGO_WEBLOGO.webp").size;
const iconBytes=fs.statSync("LOGO_WEBICON.webp").size;
const encounterSceneBytes=fs.statSync("encounter-default-scene.webp").size;
assert.ok(wordmarkBytes<30*1024, "optimized wordmark should remain below 30 KB");
assert.ok(iconBytes<20*1024, "optimized icon should remain below 20 KB");
assert.ok(encounterSceneBytes<300*1024, "optimized encounter scene should remain below 300 KB");

console.log("Mobile image standards, video transcode, encounter-only media, and lazy memory-photo checks passed.");

const memoryPhotoBilling=fs.readFileSync("supabase/migrations/20261202100000_memory_photo_generation_billing.sql","utf8");
assert.ok(memoryPhotoCapture.includes('data-action="memory-photo-generate-submit"'));
assert.ok(memoryPhotoCapture.includes("showCaptureValidation('請先描述想要的場景構圖，再開始生成。'"), "empty custom scene must show an inline validation message inside the capture dialog");
assert.ok(memoryPhotoCapture.includes("captureStatus.classList.add('is-validation-error')"), "capture validation must use the visible dialog status instead of a global toast hidden behind showModal()");
assert.ok(memoryPhotoCapture.includes("dialog.querySelector('#memoryCaptureDescription'));return;}"), "empty custom scene must stop before the generation request");
assert.ok(fs.readFileSync("memory-photo-states.css","utf8").includes("[data-capture-status].is-validation-error"), "capture validation message must have visible dialog-level styling");
assert.ok(memoryPhotoCapture.includes("selected_character_ids:selectedIds"));
assert.ok(memoryPhotoCapture.includes("user_reference:reference"));
assert.ok(memoryPhotoCapture.includes("window.PoyozzImageCompression"));
assert.ok(memoryPhotoCapture.includes("maxEdge:1024,targetBytes:700*1024,maxOutputBytes:700*1024,minScale:.2,scaleFactor:.8"), "AI avatar references must progressively downscale to force a 700 KB output");
assert.ok(memoryPhotoCapture.includes(".86,.80,.74,.68,.62,.56,.50,.44,.38,.32,.26,.20"), "AI avatar references must include aggressive fallback quality steps");
assert.ok(memoryPhotoCapture.includes("file.size>2*1024*1024"), "uploaded AI avatar references must have a 2 MB source limit");
assert.ok(memoryAlbum.includes("compressor.compress(sourceFile,{maxEdge:2048,targetBytes:500*1024,maxOutputBytes:1024*1024"), "AI-generated photos must be compressed to 500 KB target / 1 MB hard cap for download");
assert.ok(memoryPhotoCapture.includes("readAsDataURL(optimized.blob)"), "player-uploaded reference images must be compressed before base64 encoding");
assert.ok(memoryPhotoCapture.includes("URL.revokeObjectURL(previous)"), "temporary avatar preview URLs must be revoked when removed or the dialog closes");
assert.ok(memoryPhotoCapture.includes("原始檔不可超過 2 MB，系統會自動壓縮至 700 KB 內再提供給 AI。"));
assert.ok(memoryPhotoCapture.includes("return image?.src||''"), "account avatar URL should remain a URL and not be downloaded/re-uploaded");
assert.ok(memoryAlbumEdge.includes("asText(body.user_reference,1024*1024)"));
assert.ok(memoryAlbumEdge.includes("bytes.byteLength>750*1024"), "API must reject uncompressed/oversized reference payloads");
assert.ok(memoryPhotoWorker.includes("reference.body.byteLength > 750 * 1024"));
assert.ok(memoryPhotoWorker.includes("cleanupTerminalTemporaryReferences"), "terminal temporary references must be swept after crashes or stale-job expiry");
assert.ok(memoryPhotoWorker.includes("temporary_reference_cleanup_lookup_failed"));
assert.ok(memoryPhotoWorker.includes("account-avatar URLs are only dereferenced"), "account avatar URLs must be cleared from terminal jobs without downloading or deleting the remote image");
assert.ok(asyncJobsMigration.includes("user_reference_path IS NULL"), "terminal jobs with uncleaned temporary references must not be pruned before R2 cleanup");
assert.ok(!asyncJobsMigration.includes("user_reference_path=NULL"), "terminal/stale job transitions must retain the temporary reference key until R2 cleanup succeeds");
assert.ok(memoryPhotoWorker.includes("await cleanupTemporaryReference(admin,job)"), "successful and terminal jobs must attempt temporary R2 cleanup");

assert.ok(memoryAlbum.includes("loadAllMemoryPhotos"));
// The global album route remains implemented, but its chat-list announcement entry is intentionally removed.
assert.ok(memoryPhotoWorker.includes("input_references"));
assert.ok(memoryPhotoBilling.includes("begin_memory_photo_generation"));
assert.ok(memoryPhotoBilling.includes("finish_memory_photo_generation"));
assert.ok(memoryPhotoBilling.includes("refund_memory_photo_generation"));
assert.doesNotMatch(memoryAlbumEdge,/personax-memory-photos|admin\.storage\.from/,
  "new memory albums must not retain legacy Supabase Storage compatibility");
const expiryWorker=fs.readFileSync("supabase/functions/expire-memory-album-photos/index.ts","utf8");
assert.ok(expiryWorker.includes("deleteR2Object(photo.storage_path)"));
assert.doesNotMatch(expiryWorker,/personax-memory-photos|supabase\.storage\.from/,
  "memory photo expiry must only clean private R2 objects");
assert.ok(memoryPhotoWorker.includes("selected_character_not_in_chat"));
assert.ok(memoryPhotoWorker.includes("group.world_background"), "group photo prompts must include world context");
assert.ok(memoryPhotoWorker.includes("group.story_time"), "group photo prompts must include story time");
assert.ok(memoryPhotoWorker.includes("group.story_location"), "group photo prompts must include story location");
assert.ok(memoryPhotoWorker.includes("data.story_time"), "single photo prompts must include story time");
assert.ok(memoryPhotoBilling.includes("UNIQUE(request_id)"), "charge request IDs must be globally unique across owners");
assert.ok(memoryPhotoBilling.includes("public.memory_photo_generation_jobs"), "stale-charge recovery must inspect durable async jobs");
assert.ok(memoryPhotoBilling.includes("v_job_active"), "active queued/processing jobs must not be auto-refunded");
assert.ok(memoryPhotoBilling.includes("status IN (''queued'',''processing'')"), "billing recovery must leave async jobs to the job-first recovery RPC");
assert.doesNotMatch(memoryPhotoBilling,/UPDATE public\.memory_photo_generation_jobs/,
  "billing recovery must not lock/update job rows after locking charge rows");
assert.ok(asyncJobsMigration.includes("generation_job_stalled"), "jobs silent for 15 minutes must be terminated before refund");
assert.ok(asyncJobsMigration.includes("worker_claim_count integer NOT NULL DEFAULT 0"), "worker claims must be counted durably");
assert.ok(asyncJobsMigration.includes("worker_claim_count=worker_claim_count+1"), "each worker lease must increment its claim count");
assert.ok(asyncJobsMigration.includes("worker_claim_count >= 3"), "repeated crashed worker leases must reach a terminal guard");
assert.ok(asyncJobsMigration.includes("generation_worker_crash_limit"), "crash-limit refunds must preserve a diagnostic");
assert.ok(memoryPhotoReplay.includes("Repeated worker crashes must not refresh the lease forever"), "SQL replay must cover repeated worker crashes");
assert.ok(memoryPhotoReplay.includes("generation_worker_crash_limit"), "SQL replay must verify crash-limit diagnostics");
assert.ok(asyncJobsMigration.includes("updated_at < now()-interval '15 minutes'"), "stale job recovery must use the 15-minute inactivity threshold");
assert.ok(memoryPhotoBilling.includes("diamonds=diamonds-20"));
assert.ok(memoryPhotoBilling.includes("memory_photo_generation_refund"));
assert.ok(memoryPhotoBilling.includes("REVOKE ALL ON FUNCTION public.begin_memory_photo_generation"));

assert.ok(memoryPhotoCapture.includes("data-fixed=\"true\""), "single-chat capture character must stay locked");
assert.ok(memoryAlbum.includes("loadAllMemoryPhotos({loadMore:true})"), "unified album must support pagination");
assert.ok(memoryAlbum.includes("const pageSize=20;"), "unified album page size must match the signed URL batch limit");
assert.ok(memoryAlbum.includes('data-action="memory-photo-open-all"'), "unified album image cards must expose an open action");
assert.ok(memoryAlbum.includes('data-action="memory-photo-download-all"'), "unified album image cards must expose a download action");
assert.ok(memoryAlbum.includes('data-action="memory-photo-open-all"'), "unified album image cards must expose an open action");
assert.ok(memoryAlbum.includes("if(action==='memory-photo-open')"), "normalized unified album open action must enter the image viewer branch");
assert.ok(memoryAlbum.includes('data-action="memory-photo-download-all"'), "unified album image cards must expose a download action");
assert.ok(memoryPhotoCapture.includes("await refreshWalletBalance()"), "photo generation success and failure must refresh the visible wallet balance");
assert.ok(memoryPhotoCapture.includes("setUnread();"), "photo generation submit must immediately show an unread cue");
assert.ok(memoryAlbum.includes("clearMemoryPhotoAlbumUnread()"), "opening the chat album must clear the unread cue");
assert.ok(memoryPhotoCapture.indexOf("dialog.close();") < memoryPhotoCapture.indexOf("await readCaptureReference(dialog)"), "capture dialog must close before slow image preparation");
assert.ok(memoryAlbum.includes("button.appendChild(dot)"), "purple unread dot must be anchored directly to the album button");
assert.ok(memoryAlbum.includes("document.body.appendChild(hint)"), "album hint must escape chat header stacking and overflow contexts");
assert.ok(memoryAlbum.includes("getBoundingClientRect()") && memoryAlbum.includes("positionMemoryPhotoAlbumHint"), "album hint must follow the actual album button viewport position");
assert.ok(memoryAlbum.includes("repositionMemoryPhotoAlbumHints") && memoryAlbum.includes("addEventListener('resize'") && memoryAlbum.includes("addEventListener('scroll'"), "album hint must reposition after viewport resize and scrolling");
assert.ok(fs.readFileSync("memory-photo-states.css","utf8").includes("position:fixed") && fs.readFileSync("memory-photo-states.css","utf8").includes("--memory-photo-pointer-offset"), "album hint pointer must align to the button even when the hint is clamped near viewport edges");
assert.ok(memoryAlbum.includes("hint.textContent='前往此處確認圖片生成'"), "album unread hint copy must be attached to the album button");
assert.ok(appHtml.includes('data-action="chat-overlay" data-kind="album" aria-label="回憶相簿"'), "single and group chat album buttons must remain the notice anchor");
const albumNoticeCss=fs.readFileSync("memory-photo-states.css","utf8");
assert.ok(albumNoticeCss.includes(".memory-photo-unread-dot") && albumNoticeCss.includes("background:#a879d8"), "unread album cue must show a POYOZZ purple dot");
assert.ok(albumNoticeCss.includes(".memory-photo-unread-hint") && albumNoticeCss.includes("position:fixed") && albumNoticeCss.includes("content:\"👆\"") && memoryAlbum.includes("hint.textContent='前往此處確認圖片生成'") && memoryAlbum.includes("rect.bottom+12"), "unread album cue must float below the actual album icon with an upward hand pointer");
assert.ok(albumNoticeCss.includes("#memoryCaptureAvatar > *"), "USER avatar image/upload control must be forced to the left edge");

