import type { S3Client } from '@aws-sdk/client-s3';

export type KoperasiStorageFolder =
  | 'koperasi-logos'
  | 'koperasi-products'
  | 'koperasi-qris'
  | 'koperasi-avatars'
  | 'koperasi-payment-proofs'
  | 'koperasi-agreements'
  | 'koperasi-reports'
  | 'koperasi-backups';

export const KOPERASI_PUBLIC_FOLDERS: ReadonlySet<KoperasiStorageFolder> = new Set([
  'koperasi-logos',
  'koperasi-products',
  'koperasi-qris',
  'koperasi-avatars',
]);

export function isKoperasiR2Configured(): boolean {
  return Boolean(
    process.env.KOPERASI_R2_ACCOUNT_ID?.trim() &&
      process.env.KOPERASI_R2_ACCESS_KEY_ID?.trim() &&
      process.env.KOPERASI_R2_SECRET_ACCESS_KEY?.trim() &&
      process.env.KOPERASI_R2_BUCKET_NAME?.trim()
  );
}

async function getKoperasiR2Client(): Promise<S3Client> {
  const accountId = process.env.KOPERASI_R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.KOPERASI_R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.KOPERASI_R2_SECRET_ACCESS_KEY?.trim();

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error('Cloudflare R2 Koperasi belum dikonfigurasi pada environment variables.');
  }

  const { S3Client: Client } = await import('@aws-sdk/client-s3');
  return new Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

export function toKoperasiMediaProxyUrl(objectKey: string | null | undefined): string {
  const clean = (objectKey || '').trim().replace(/^\/+/, '');
  if (!clean) return '';
  if (clean.startsWith('http://') || clean.startsWith('https://') || clean.startsWith('/api/')) {
    return clean;
  }
  return `/api/koperasi/media/${clean
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')}`;
}

export async function uploadBufferToKoperasiR2(params: {
  folder: KoperasiStorageFolder;
  fileName: string;
  contentType: string;
  body: Buffer | Uint8Array;
}): Promise<{ objectKey: string; proxyUrl: string }> {
  const bucket = process.env.KOPERASI_R2_BUCKET_NAME?.trim();
  if (!bucket) {
    throw new Error('KOPERASI_R2_BUCKET_NAME belum dikonfigurasi.');
  }

  const sanitizedName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const objectKey = `${params.folder}/${Date.now()}-${sanitizedName}`;

  const client = await getKoperasiR2Client();
  const { PutObjectCommand } = await import('@aws-sdk/client-s3');
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: params.contentType,
      Body: params.body,
    })
  );

  return {
    objectKey,
    proxyUrl: toKoperasiMediaProxyUrl(objectKey),
  };
}

export async function getKoperasiR2Object(objectKey: string): Promise<{
  body: Uint8Array;
  contentType: string;
}> {
  const bucket = process.env.KOPERASI_R2_BUCKET_NAME?.trim();
  if (!bucket) {
    throw new Error('KOPERASI_R2_BUCKET_NAME belum dikonfigurasi.');
  }

  const client = await getKoperasiR2Client();
  const { GetObjectCommand } = await import('@aws-sdk/client-s3');
  const res = await client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: objectKey,
    })
  );

  if (!res.Body) {
    throw new Error('Objek media Koperasi tidak ditemukan di R2.');
  }

  const bytes = await res.Body.transformToByteArray();
  return {
    body: bytes,
    contentType: res.ContentType || 'application/octet-stream',
  };
}

export async function deleteKoperasiR2Object(objectKey: string): Promise<void> {
  const bucket = process.env.KOPERASI_R2_BUCKET_NAME?.trim();
  if (!bucket || !objectKey) return;

  const client = await getKoperasiR2Client();
  const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
  await client.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: objectKey,
    })
  );
}
