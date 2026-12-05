import { NextRequest, NextResponse } from 'next/server';
import {
  isValidUploadId,
  writeUploadChunk,
  MAX_SINGLE_CHUNK_BYTES,
  MAX_TOTAL_CHUNKS,
} from '@/lib/chunkStorage';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();

    const uploadIdRaw = formData.get('uploadId');
    const chunkIndexRaw = formData.get('chunkIndex');
    const totalChunksRaw = formData.get('totalChunks');
    const chunkEntry = formData.get('chunk');

    const uploadId = typeof uploadIdRaw === 'string' ? uploadIdRaw.trim() : '';
    if (!isValidUploadId(uploadId)) {
      return NextResponse.json(
        { error: 'Invalid uploadId format.' },
        { status: 400 }
      );
    }

    const chunkIndex = Number(chunkIndexRaw);
    const totalChunks = Number(totalChunksRaw);

    if (
      !Number.isInteger(chunkIndex) ||
      chunkIndex < 0 ||
      !Number.isInteger(totalChunks) ||
      totalChunks < 1 ||
      totalChunks > MAX_TOTAL_CHUNKS ||
      chunkIndex >= totalChunks
    ) {
      return NextResponse.json(
        { error: 'Invalid chunkIndex or totalChunks parameter.' },
        { status: 400 }
      );
    }

    if (!chunkEntry || !(chunkEntry instanceof Blob) || chunkEntry.size === 0) {
      return NextResponse.json(
        { error: 'Missing or empty chunk file payload.' },
        { status: 400 }
      );
    }

    if (chunkEntry.size > MAX_SINGLE_CHUNK_BYTES) {
      return NextResponse.json(
        { error: 'Individual chunk exceeds the 2.5 MB safety ceiling.' },
        { status: 413 }
      );
    }

    const arrayBuffer = await chunkEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    await writeUploadChunk({
      uploadId,
      chunkIndex,
      totalChunks,
      data: buffer,
    });

    return NextResponse.json(
      { ok: true, uploadId, chunkIndex },
      { status: 200 }
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : 'Unexpected server error while storing upload chunk.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
