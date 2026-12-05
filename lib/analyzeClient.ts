import { MeetingRecord } from '@/lib/types';

export const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB per chunk
export const DIRECT_UPLOAD_LIMIT_BYTES = Math.floor(3.5 * 1024 * 1024); // 3.5 MB direct threshold

export interface AnalyzeMeetingMediaParams {
  file: File;
  glossary: string[];
  meetingTitle: string;
  onProgress?: (statusText: string, percent?: number) => void;
}

export function planUploadStrategy(fileSizeBytes: number): {
  mode: 'direct' | 'chunked';
  totalChunks: number;
} {
  if (fileSizeBytes <= DIRECT_UPLOAD_LIMIT_BYTES) {
    return { mode: 'direct', totalChunks: 1 };
  }
  const totalChunks = Math.max(1, Math.ceil(fileSizeBytes / CHUNK_SIZE_BYTES));
  return { mode: 'chunked', totalChunks };
}

function generateSafeUploadId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `upl_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

async function parseJsonResponseSafely<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    const rawText = await res.text();
    const plainSnippet = rawText
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    throw new Error(
      `HTTP ${res.status} (${res.statusText || 'Non-JSON response'}). ${
        plainSnippet || 'Unexpected server response.'
      }`
    );
  }

  const payload = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(
      payload?.error || `HTTP ${res.status}: Request failed on server.`
    );
  }
  return payload;
}

export async function analyzeMeetingMedia({
  file,
  glossary,
  meetingTitle,
  onProgress,
}: AnalyzeMeetingMediaParams): Promise<MeetingRecord> {
  const strategy = planUploadStrategy(file.size);

  if (strategy.mode === 'direct') {
    onProgress?.('Analyzing recording with Gemini AI...', 45);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('glossary', JSON.stringify(glossary));
    formData.append('title', meetingTitle);

    const res = await fetch('/api/analyze-meeting', {
      method: 'POST',
      body: formData,
    });

    const record = await parseJsonResponseSafely<MeetingRecord>(res);
    onProgress?.('Analysis complete!', 95);
    return record;
  }

  // Chunked upload flow (> 3.5 MB) — stays safely below Cloud Run / proxy HTTP 413 limits
  const uploadId = generateSafeUploadId();
  const { totalChunks } = strategy;

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    const chunkBlob = file.slice(start, end);

    const pctBefore = Math.max(
      5,
      Math.round((chunkIndex / totalChunks) * 65)
    );
    onProgress?.(
      `Uploading recording... ${Math.round(
        ((chunkIndex + 1) / totalChunks) * 100
      )}% (${chunkIndex + 1}/${totalChunks})`,
      pctBefore
    );

    const chunkForm = new FormData();
    chunkForm.append('uploadId', uploadId);
    chunkForm.append('chunkIndex', String(chunkIndex));
    chunkForm.append('totalChunks', String(totalChunks));
    chunkForm.append('chunk', chunkBlob, `part-${chunkIndex}`);

    const chunkRes = await fetch('/api/analyze-meeting/upload-chunk', {
      method: 'POST',
      body: chunkForm,
    });

    await parseJsonResponseSafely<{ ok: boolean }>(chunkRes);

    const pctAfter = Math.round(((chunkIndex + 1) / totalChunks) * 65);
    onProgress?.(
      `Uploading recording... ${Math.round(
        ((chunkIndex + 1) / totalChunks) * 100
      )}% (${chunkIndex + 1}/${totalChunks})`,
      pctAfter
    );
  }

  onProgress?.('Analyzing audio & visual slides with Gemini AI...', 78);

  const finalizeRes = await fetch('/api/analyze-meeting', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      uploadId,
      totalChunks,
      fileName: file.name || 'meeting-recording.webm',
      mimeType: file.type || 'video/webm',
      glossary,
      meetingTitle,
    }),
  });

  const record = await parseJsonResponseSafely<MeetingRecord>(finalizeRes);
  onProgress?.('Analysis complete!', 95);
  return record;
}
