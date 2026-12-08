import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "npm:@aws-sdk/client-s3@3.850.0";
import { getSignedUrl } from "npm:@aws-sdk/s3-request-presigner@3.850.0";

function requiredEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("r2_configuration_missing:" + name);
  return value;
}

let cachedClient: S3Client | null = null;

export function getR2BucketName(): string {
  return requiredEnv("R2_BUCKET_NAME");
}

export function getR2Client(): S3Client {
  if (cachedClient) return cachedClient;
  const accountId = requiredEnv("R2_ACCOUNT_ID");
  const endpoint = requiredEnv("R2_ENDPOINT");
  if (!endpoint.startsWith("https://" + accountId + ".r2.cloudflarestorage.com")) {
    throw new Error("r2_endpoint_account_mismatch");
  }
  cachedClient = new S3Client({
    region: "auto",
    endpoint,
    forcePathStyle: true,
    // R2 does not require optional SDK CRC32 checksums. Avoid the Deno/Node
    // signed-int CRC32 conversion failure when reading uploaded avatar refs.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: requiredEnv("R2_ACCESS_KEY_ID"),
      secretAccessKey: requiredEnv("R2_SECRET_ACCESS_KEY"),
    },
    // Deno's Node-compat Buffer rejects negative signed CRC32 values emitted by
    // the optional AWS checksum middleware. R2 does not require these optional
    // checksums; avoid failing a valid PutObject before the object is uploaded.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return cachedClient;
}

export async function putR2Object(
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<void> {
  await getR2Client().send(new PutObjectCommand({
    Bucket: getR2BucketName(),
    Key: key,
    Body: body,
    ContentType: contentType,
    CacheControl: "private, max-age=300",
  }));
}

export async function signR2ReadUrl(key: string, expiresIn = 300): Promise<string> {
  return await getSignedUrl(
    getR2Client(),
    new GetObjectCommand({ Bucket: getR2BucketName(), Key: key }),
    { expiresIn },
  );
}

export async function deleteR2Object(key: string): Promise<void> {
  await getR2Client().send(new DeleteObjectCommand({
    Bucket: getR2BucketName(),
    Key: key,
  }));
}

export async function r2ObjectExists(key: string): Promise<boolean> {
  try {
    await getR2Client().send(new HeadObjectCommand({
      Bucket: getR2BucketName(),
      Key: key,
    }));
    return true;
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const status = Number((error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode);
    if (name === "NotFound" || status === 404) return false;
    throw error;
  }
}


export async function getR2Object(key: string): Promise<{ body: Uint8Array; contentType: string }> {
  const response = await getR2Client().send(new GetObjectCommand({
    Bucket: getR2BucketName(),
    Key: key,
  }));
  if (!response.Body) throw new Error("r2_object_body_missing");
  const body = new Uint8Array(await response.Body.transformToByteArray());
  return { body, contentType: response.ContentType || "application/octet-stream" };
}
