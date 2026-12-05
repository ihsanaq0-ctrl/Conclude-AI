import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type, Schema } from '@google/genai';
import {
  MeetingRecord,
  cleanFilenameToTitle,
  normalizeMeetingRecord,
} from '@/lib/types';
import {
  isValidUploadId,
  assembleUploadedChunks,
  resolveSafeMediaExtension,
  resolveSafeMimeType,
} from '@/lib/chunkStorage';

export const runtime = 'nodejs';
export const maxDuration = 120;

const INLINE_LIMIT_BYTES = 12 * 1024 * 1024; // 12 MB threshold (above this uses Gemini Files API)
const FILES_API_POLL_INTERVAL_MS = 2000;
const FILES_API_MAX_WAIT_MS = 60_000;

function stripMarkdownJsonFences(rawText: string): string {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  return cleaned.trim();
}

function parseGlossaryInput(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

const MEETING_RECORD_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    meetingId: {
      type: Type.STRING,
      description: 'Unique slug identifier for the meeting record.',
    },
    title: {
      type: Type.STRING,
      description: 'Concise, descriptive title of the meeting.',
    },
    date: {
      type: Type.STRING,
      description: 'Date of the meeting in YYYY-MM-DD format.',
    },
    durationSec: {
      type: Type.NUMBER,
      description: 'Total duration of the meeting media in seconds.',
    },
    domainGlossary: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'List of domain glossary terms detected or applied.',
    },
    executiveSummary: {
      type: Type.STRING,
      description:
        'Comprehensive executive summary synthesizing key topics, technical consensus, and outcomes.',
    },
    transcript: {
      type: Type.ARRAY,
      description:
        'Chronological speaker-attributed transcript segments covering the meeting audio.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          speaker: {
            type: Type.STRING,
            description: 'Speaker name or role label (e.g., Speaker 1, Sana Zahir).',
          },
          startTimeSec: {
            type: Type.NUMBER,
            description: 'Segment start timestamp in integer seconds from 0.',
          },
          endTimeSec: {
            type: Type.NUMBER,
            description: 'Segment end timestamp in integer seconds.',
          },
          text: {
            type: Type.STRING,
            description:
              'Accurate transcript text preserving English and any Urdu-English code-switching.',
          },
        },
        required: ['id', 'speaker', 'startTimeSec', 'endTimeSec', 'text'],
      },
    },
    visualSlides: {
      type: Type.ARRAY,
      description:
        'Distinct visual slides, screen shares, charts, architecture diagrams, or tables detected in the video frames (or empty array if audio-only).',
      items: {
        type: Type.OBJECT,
        properties: {
          slideId: {
            type: Type.STRING,
            description: 'Short slide identifier such as S1, S2, S3.',
          },
          timestampSec: {
            type: Type.NUMBER,
            description: 'Timestamp in seconds where the slide or visual frame appears.',
          },
          title: {
            type: Type.STRING,
            description: 'Slide title prefixed with slideId (e.g., S1: System Architecture).',
          },
          extractedText: {
            type: Type.STRING,
            description: 'Key OCR text, metrics, or labels extracted directly from the slide.',
          },
          visualInsight: {
            type: Type.STRING,
            description:
              'Semantic explanation of what the chart, diagram, code, or table communicates.',
          },
        },
        required: ['slideId', 'timestampSec', 'title', 'extractedText', 'visualInsight'],
      },
    },
    decisions: {
      type: Type.ARRAY,
      description: 'Key decisions made during the meeting anchored to exact timestamps.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          statement: {
            type: Type.STRING,
            description: 'Clear, verifiable statement of the decision reached.',
          },
          timestampSec: {
            type: Type.NUMBER,
            description: 'Exact timestamp in seconds where the decision was stated.',
          },
          slideRef: {
            type: Type.STRING,
            description: 'Optional slideId (e.g., S1) referenced during this decision.',
          },
          confidence: {
            type: Type.NUMBER,
            description: 'Calibrated confidence score between 0.0 and 1.0.',
          },
          needsReview: {
            type: Type.BOOLEAN,
            description: 'True if confidence < 0.75 or the decision was tentative.',
          },
        },
        required: ['id', 'statement', 'timestampSec', 'confidence', 'needsReview'],
      },
    },
    actionItems: {
      type: Type.ARRAY,
      description: 'Concrete action items, tasks, assignees, and deadlines extracted.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          task: {
            type: Type.STRING,
            description: 'Actionable task description.',
          },
          assignee: {
            type: Type.STRING,
            description: 'Assigned owner or role.',
          },
          deadline: {
            type: Type.STRING,
            description: 'Stated deadline or target timeframe.',
          },
          timestampSec: {
            type: Type.NUMBER,
            description: 'Exact timestamp in seconds where the task was assigned.',
          },
          confidence: {
            type: Type.NUMBER,
            description: 'Calibrated confidence score between 0.0 and 1.0.',
          },
          approved: {
            type: Type.BOOLEAN,
            description: 'Whether the action item is pre-approved (true if confidence >= 0.85).',
          },
        },
        required: [
          'id',
          'task',
          'assignee',
          'deadline',
          'timestampSec',
          'confidence',
          'approved',
        ],
      },
    },
    openQuestions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Unresolved questions, risks, or follow-up items raised in the meeting.',
    },
  },
  required: [
    'meetingId',
    'title',
    'date',
    'durationSec',
    'domainGlossary',
    'executiveSummary',
    'transcript',
    'visualSlides',
    'decisions',
    'actionItems',
    'openQuestions',
  ],
};

async function waitForGeminiFileActive(
  ai: GoogleGenAI,
  fileName: string
): Promise<{ uri: string; mimeType?: string }> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < FILES_API_MAX_WAIT_MS) {
    const fileInfo = await ai.files.get({ name: fileName });
    const state = String(fileInfo.state || '').toUpperCase();
    if (state === 'ACTIVE') {
      if (!fileInfo.uri) {
        throw new Error('Gemini file became ACTIVE without a file URI.');
      }
      return {
        uri: fileInfo.uri,
        mimeType: fileInfo.mimeType,
      };
    }
    if (state === 'FAILED') {
      throw new Error(
        'Gemini Files API failed while processing this recording. Please try converting or re-recording.'
      );
    }
    await new Promise((resolve) =>
      setTimeout(resolve, FILES_API_POLL_INTERVAL_MS)
    );
  }
  throw new Error(
    'Timed out waiting for Gemini Files API to finish processing the recording.'
  );
}

export async function POST(req: NextRequest) {
  let cleanupPath: string | null = null;
  let uploadedGeminiFileName: string | null = null;
  let aiClient: GoogleGenAI | null = null;

  try {
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      return NextResponse.json(
        {
          error:
            'GEMINI_API_KEY is not configured on the server. Please check the Secrets panel in AI Studio.',
        },
        { status: 500 }
      );
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    aiClient = ai;

    const contentType = (req.headers.get('content-type') || '').toLowerCase();

    let domainGlossary: string[] = [];
    let fallbackTitle = 'Analyzed Meeting Recording';
    let resolvedMimeType = 'video/webm';
    let totalBytes = 0;
    let inlineBuffer: Buffer | null = null;
    let tempFilePath: string | null = null;

    if (contentType.includes('application/json')) {
      // Mode 2: Chunked upload finalization
      const body = (await req.json()) as {
        uploadId?: string;
        totalChunks?: number;
        fileName?: string;
        mimeType?: string;
        glossary?: unknown;
        meetingTitle?: string;
        title?: string;
      };

      const uploadId = typeof body.uploadId === 'string' ? body.uploadId.trim() : '';
      const totalChunks = Number(body.totalChunks);

      if (!isValidUploadId(uploadId)) {
        return NextResponse.json(
          { error: 'Invalid uploadId provided for chunked analysis.' },
          { status: 400 }
        );
      }

      if (!Number.isInteger(totalChunks) || totalChunks < 1) {
        return NextResponse.json(
          { error: 'Invalid totalChunks provided for chunked analysis.' },
          { status: 400 }
        );
      }

      const fileName =
        typeof body.fileName === 'string' && body.fileName.trim()
          ? body.fileName.trim()
          : 'meeting-recording.webm';

      resolvedMimeType = resolveSafeMimeType(fileName, body.mimeType);
      domainGlossary = parseGlossaryInput(body.glossary);

      const rawTitle = body.meetingTitle || body.title;
      fallbackTitle =
        typeof rawTitle === 'string' && rawTitle.trim().length > 0
          ? rawTitle.trim()
          : cleanFilenameToTitle(fileName);

      const assembled = await assembleUploadedChunks({
        uploadId,
        totalChunks,
        fileName,
        mimeType: resolvedMimeType,
      });

      cleanupPath = assembled.uploadDir;
      tempFilePath = assembled.assembledPath;
      totalBytes = assembled.totalBytes;

      if (totalBytes === 0) {
        return NextResponse.json(
          { error: 'Assembled recording file is empty.' },
          { status: 400 }
        );
      }

      if (totalBytes <= INLINE_LIMIT_BYTES) {
        inlineBuffer = await fs.promises.readFile(tempFilePath);
      }
    } else {
      // Mode 1: Direct small multipart/form-data upload
      const formData = await req.formData();
      const fileEntry = formData.get('file');

      if (!fileEntry || !(fileEntry instanceof File) || fileEntry.size === 0) {
        return NextResponse.json(
          { error: 'No valid audio or video file was provided in the request.' },
          { status: 400 }
        );
      }

      domainGlossary = parseGlossaryInput(formData.get('glossary'));

      const titleRaw = formData.get('title') || formData.get('meetingTitle');
      fallbackTitle =
        typeof titleRaw === 'string' && titleRaw.trim().length > 0
          ? titleRaw.trim()
          : cleanFilenameToTitle(fileEntry.name);

      resolvedMimeType = resolveSafeMimeType(fileEntry.name, fileEntry.type);
      const bytes = await fileEntry.arrayBuffer();
      const buffer = Buffer.from(bytes);
      totalBytes = buffer.byteLength;

      if (totalBytes <= INLINE_LIMIT_BYTES) {
        inlineBuffer = buffer;
      } else {
        // Direct upload exceeded 12 MB -> persist to /tmp for Gemini Files API
        const ext = resolveSafeMediaExtension(fileEntry.name, resolvedMimeType);
        const directDir = path.resolve(
          os.tmpdir(),
          'conclude-ai-uploads',
          `direct-${crypto.randomUUID()}`
        );
        await fs.promises.mkdir(directDir, { recursive: true });
        tempFilePath = path.resolve(directDir, `assembled.${ext}`);
        await fs.promises.writeFile(tempFilePath, buffer);
        cleanupPath = directDir;
      }
    }

    // Build media part using inlineData (<= 12 MB) or Gemini Files API (> 12 MB)
    let mediaPart:
      | { inlineData: { data: string; mimeType: string } }
      | { fileData: { fileUri: string; mimeType: string } };

    if (totalBytes <= INLINE_LIMIT_BYTES && inlineBuffer) {
      mediaPart = {
        inlineData: {
          data: inlineBuffer.toString('base64'),
          mimeType: resolvedMimeType,
        },
      };
    } else {
      if (!tempFilePath) {
        throw new Error('Failed to stage large recording file for upload.');
      }
      const uploadedFile = await ai.files.upload({
        file: tempFilePath,
        config: {
          mimeType: resolvedMimeType,
        },
      });

      if (!uploadedFile.name) {
        throw new Error('Gemini Files API did not return a valid file identifier.');
      }
      uploadedGeminiFileName = uploadedFile.name;

      const activeFile = await waitForGeminiFileActive(ai, uploadedFile.name);
      mediaPart = {
        fileData: {
          fileUri: activeFile.uri,
          mimeType: activeFile.mimeType || resolvedMimeType,
        },
      };
    }

    const glossaryInstruction =
      domainGlossary.length > 0
        ? `Bias your transcription spelling, technical acronyms, and speaker/entity names toward this Custom Domain Glossary: ${domainGlossary.join(', ')}.`
        : 'Preserve all domain-specific technical terminology accurately.';

    const systemInstruction = [
      'You are an expert Multimodal Meeting Analyst for Conclude AI.',
      'Your task is to analyze the provided meeting video or audio recording and produce a verifiable, structured Minutes of the Meeting (MoM) JSON record.',
      'Follow these strict requirements:',
      '1. Perform multilingual speech-to-text with speaker diarization. Accurately transcribe English and any Urdu-English code-switching (Roman Urdu mixed with technical English).',
      `2. ${glossaryInstruction}`,
      '3. Visually inspect the video frames to detect distinct slides, charts, architecture diagrams, code, or tables. For each visual slide/frame (S1, S2, S3...), extract both `extractedText` (key OCR text/metrics) and `visualInsight` (semantic explanation of what the chart, diagram, or table shows). If the file is audio-only and has no video frames, return an empty array `[]` for `visualSlides` or synthesize key topical segments if visual references are mentioned.',
      '4. Extract a concise `executiveSummary`, `decisions`, `actionItems`, and `openQuestions`.',
      '5. Anchor every decision and action item to the exact `timestampSec` (in integer seconds from the start of the recording) where it was stated, plus a calibrated `confidence` score between 0.0 and 1.0.',
      '6. Automatically set `needsReview: true` if `confidence < 0.75` (and `false` if `confidence >= 0.75`).',
    ].join('\n');

    const promptText = `Analyze this meeting recording ("${fallbackTitle}"). Today's date is ${
      new Date().toISOString().split('T')[0]
    }. Return the complete MeetingRecord JSON matching the schema.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [
        {
          role: 'user',
          parts: [mediaPart, { text: promptText }],
        },
      ],
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: MEETING_RECORD_SCHEMA,
      },
    });

    const rawText = stripMarkdownJsonFences(response.text ?? '');
    if (!rawText) {
      throw new Error(
        'Gemini returned an empty analysis response. Please try again.'
      );
    }

    let parsedJson: Partial<MeetingRecord>;
    try {
      parsedJson = JSON.parse(rawText) as Partial<MeetingRecord>;
    } catch {
      throw new Error(
        'Gemini returned malformed JSON output. Please try analyzing again.'
      );
    }

    const meetingRecord = normalizeMeetingRecord(parsedJson, {
      fallbackTitle,
      domainGlossary,
    });

    return NextResponse.json(meetingRecord, { status: 200 });
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : 'An unexpected server error occurred during multimodal meeting analysis.';
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    // Guaranteed cleanup of temporary local chunk directory and remote Gemini Files API asset
    if (cleanupPath) {
      await fs.promises
        .rm(cleanupPath, { recursive: true, force: true })
        .catch(() => {});
    }
    if (uploadedGeminiFileName && aiClient) {
      await aiClient.files
        .delete({ name: uploadedGeminiFileName })
        .catch(() => {});
    }
  }
}
