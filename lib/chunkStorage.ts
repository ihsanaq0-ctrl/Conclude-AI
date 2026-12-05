import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export const UPLOAD_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;
export const MAX_SINGLE_CHUNK_BYTES = Math.floor(2.6 * 1024 * 1024); // ~2.6 MB ceiling for 2 MB chunks
export const MAX_TOTAL_CHUNKS = 250; // Up to ~500 MB total recording

export function isValidUploadId(uploadId: string): boolean {
  return typeof uploadId === 'string' && UPLOAD_ID_REGEX.test(uploadId);
}

export function getUploadsBaseDir(): string {
  return path.resolve(os.tmpdir(), 'conclude-ai-uploads');
}

/**
 * Resolves and confines an upload directory strictly inside os.tmpdir()/conclude-ai-uploads/.
 */
export function resolveUploadDir(uploadId: string): string {
  if (!isValidUploadId(uploadId)) {
    throw new Error('Invalid uploadId format.');
  }
  const baseDir = getUploadsBaseDir();
  const targetDir = path.resolve(baseDir, uploadId);
  if (!targetDir.startsWith(baseDir + path.sep)) {
    throw new Error('Upload path escapes base temporary directory.');
  }
  return targetDir;
}

export function formatChunkFilename(chunkIndex: number): string {
  return `part-${String(chunkIndex).padStart(5, '0')}`;
}

export function resolveSafeMediaExtension(
  fileName?: string,
  mimeType?: string
): string {
  const lowerName = (fileName || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();

  if (lowerName.endsWith('.webm') || lowerMime.includes('webm')) return 'webm';
  if (lowerName.endsWith('.mp4') || lowerMime.includes('mp4')) return 'mp4';
  if (lowerName.endsWith('.mkv') || lowerMime.includes('matroska')) return 'mkv';
  if (lowerName.endsWith('.mp3') || lowerMime.includes('mpeg') || lowerMime.includes('mp3'))
    return 'mp3';
  if (lowerName.endsWith('.wav') || lowerMime.includes('wav')) return 'wav';
  return 'webm';
}

export function resolveSafeMimeType(
  fileName?: string,
  rawMimeType?: string
): string {
  if (
    rawMimeType &&
    rawMimeType.trim().length > 0 &&
    rawMimeType !== 'application/octet-stream'
  ) {
    // Strip codec parameters if overly verbose for Gemini Files API compatibility while preserving base mime
    const baseMime = rawMimeType.split(';')[0].trim().toLowerCase();
    if (baseMime.startsWith('video/') || baseMime.startsWith('audio/')) {
      return baseMime;
    }
  }
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.mp3')) return 'audio/mp3';
  if (lower.endsWith('.wav')) return 'audio/wav';
  return 'video/webm';
}

export async function writeUploadChunk(params: {
  uploadId: string;
  chunkIndex: number;
  totalChunks: number;
  data: Buffer;
}): Promise<string> {
  const { uploadId, chunkIndex, totalChunks, data } = params;

  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    throw new Error('chunkIndex must be a non-negative integer.');
  }
  if (
    !Number.isInteger(totalChunks) ||
    totalChunks < 1 ||
    totalChunks > MAX_TOTAL_CHUNKS
  ) {
    throw new Error(`totalChunks must be between 1 and ${MAX_TOTAL_CHUNKS}.`);
  }
  if (chunkIndex >= totalChunks) {
    throw new Error('chunkIndex must be less than totalChunks.');
  }
  if (data.byteLength === 0 || data.byteLength > MAX_SINGLE_CHUNK_BYTES) {
    throw new Error('Chunk payload size is out of allowed bounds.');
  }

  const uploadDir = resolveUploadDir(uploadId);
  await fs.promises.mkdir(uploadDir, { recursive: true });

  const chunkPath = path.resolve(uploadDir, formatChunkFilename(chunkIndex));
  if (!chunkPath.startsWith(uploadDir + path.sep)) {
    throw new Error('Chunk path escapes upload directory.');
  }

  await fs.promises.writeFile(chunkPath, data);
  return chunkPath;
}

/**
 * Verifies all chunks exist and stream-concatenates them in exact order into assembled.<ext>.
 */
export async function assembleUploadedChunks(params: {
  uploadId: string;
  totalChunks: number;
  fileName?: string;
  mimeType?: string;
}): Promise<{ assembledPath: string; totalBytes: number; uploadDir: string }> {
  const { uploadId, totalChunks, fileName, mimeType } = params;

  if (
    !Number.isInteger(totalChunks) ||
    totalChunks < 1 ||
    totalChunks > MAX_TOTAL_CHUNKS
  ) {
    throw new Error(`Invalid totalChunks value (${totalChunks}).`);
  }

  const uploadDir = resolveUploadDir(uploadId);
  const chunkPaths: string[] = [];

  for (let i = 0; i < totalChunks; i++) {
    const partPath = path.resolve(uploadDir, formatChunkFilename(i));
    if (!partPath.startsWith(uploadDir + path.sep)) {
      throw new Error('Chunk path validation failed.');
    }
    try {
      await fs.promises.access(partPath, fs.constants.R_OK);
    } catch {
      throw new Error(
        `Missing uploaded chunk ${i + 1} of ${totalChunks}. Please retry analysis.`
      );
    }
    chunkPaths.push(partPath);
  }

  const ext = resolveSafeMediaExtension(fileName, mimeType);
  const assembledPath = path.resolve(uploadDir, `assembled.${ext}`);
  if (!assembledPath.startsWith(uploadDir + path.sep)) {
    throw new Error('Assembled output path validation failed.');
  }

  const writeStream = fs.createWriteStream(assembledPath);

  await new Promise<void>((resolve, reject) => {
    writeStream.on('error', reject);

    (async () => {
      try {
        for (const partPath of chunkPaths) {
          await new Promise<void>((resPart, rejPart) => {
            const readStream = fs.createReadStream(partPath);
            readStream.on('error', rejPart);
            readStream.on('end', () => resPart());
            readStream.pipe(writeStream, { end: false });
          });
        }
        writeStream.end(() => resolve());
      } catch (err) {
        writeStream.destroy();
        reject(err);
      }
    })();
  });

  const stat = await fs.promises.stat(assembledPath);
  return {
    assembledPath,
    totalBytes: stat.size,
    uploadDir,
  };
}
