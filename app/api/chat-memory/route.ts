import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type, Schema } from '@google/genai';
import { MeetingRecord } from '@/lib/types';
import { retrieveMeetingMemory, normalizeChatCitations } from '@/lib/rag';

export const runtime = 'nodejs';
export const maxDuration = 60;

interface IncomingHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

function stripMarkdownJsonFences(rawText: string): string {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  return cleaned.trim();
}

function formatFriendlyGeminiError(err: unknown): { message: string; status: number } {
  const raw =
    err instanceof Error
      ? err.message
      : 'An unexpected error occurred while searching your meeting memory.';

  try {
    const parsed = JSON.parse(raw) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (parsed?.error?.message) {
      const code = parsed.error.code;
      const status = code === 503 || code === 429 ? code : 500;
      return { message: parsed.error.message, status };
    }
  } catch {
    // Not raw JSON
  }

  return { message: raw, status: 500 };
}

function isTransientGeminiError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : '';
  return raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('429');
}

const CHAT_MEMORY_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    answer: {
      type: Type.STRING,
      description:
        'Clear, concise, well-structured answer grounded strictly in the provided meeting memory. State clearly if no matching record exists.',
    },
    citations: {
      type: Type.ARRAY,
      description:
        'Exact click-to-verify source citations supporting the answer. Empty array if no matching record was found.',
      items: {
        type: Type.OBJECT,
        properties: {
          meetingId: {
            type: Type.STRING,
            description: 'Exact meetingId from the provided context.',
          },
          meetingTitle: {
            type: Type.STRING,
            description: 'Exact meetingTitle from the provided context.',
          },
          date: {
            type: Type.STRING,
            description: 'Meeting date in YYYY-MM-DD format.',
          },
          timestampSec: {
            type: Type.NUMBER,
            description: 'Exact integer timestamp in seconds where the evidence occurred.',
          },
          snippet: {
            type: Type.STRING,
            description: 'Short 1-sentence evidence quote from that meeting.',
          },
        },
        required: ['meetingId', 'meetingTitle', 'date', 'timestampSec', 'snippet'],
      },
    },
  },
  required: ['answer', 'citations'],
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid JSON request payload.' },
        { status: 400 }
      );
    }

    const question =
      typeof body.question === 'string' ? body.question.trim() : '';
    const meetings: MeetingRecord[] = Array.isArray(body.meetings)
      ? body.meetings
      : [];
    const rawHistory: IncomingHistoryTurn[] = Array.isArray(body.history)
      ? body.history
          .filter(
            (h: unknown): h is IncomingHistoryTurn =>
              Boolean(h) &&
              typeof h === 'object' &&
              ((h as IncomingHistoryTurn).role === 'user' ||
                (h as IncomingHistoryTurn).role === 'assistant') &&
              typeof (h as IncomingHistoryTurn).content === 'string'
          )
          .slice(-6)
      : [];

    if (!question) {
      return NextResponse.json(
        { error: 'Please enter a question to search your meeting memory.' },
        { status: 400 }
      );
    }

    if (meetings.length === 0) {
      return NextResponse.json(
        {
          answer:
            'There are no meetings in your workspace yet. Record or upload a meeting first to query your memory.',
          citations: [],
        },
        { status: 200 }
      );
    }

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

    // Perform lightweight Hybrid TF-IDF + Intent Boost retrieval
    const retrievalContext = retrieveMeetingMemory(question, meetings, 20);

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction = [
      'You are Conclude AI Memory — a strictly grounded, hallucination-resistant Cross-Meeting Intelligence Assistant.',
      'Rules:',
      '1. Answer the user question STRICTLY based on the provided `meetingSummaries` and `topEvidence` retrieved from the workspace.',
      '2. NEVER invent facts, dates, people, budgets, or decisions not present in the retrieved records.',
      '3. If the answer does not exist in any of the provided meetings, clearly state that no matching record was found in the workspace meetings and return an empty `citations` array `[]`.',
      '4. Format your `answer` cleanly and concisely (use crisp sentences or short bullet points using plain hyphens `- ` for lists so it reads cleanly in plain text).',
      '5. For every factual claim supported by a meeting, include an accurate entry in `citations` using the EXACT `meetingId`, `meetingTitle`, `date`, and `timestampSec` from the retrieved evidence, along with a short 1-sentence `snippet`.',
    ].join('\n');

    const conversationContext =
      rawHistory.length > 0
        ? `Recent conversation turns:\n${rawHistory
            .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.content}`)
            .join('\n')}\n\n`
        : '';

    const promptText = [
      conversationContext,
      `Retrieved Meeting Memory (${meetings.length} indexed meetings):`,
      JSON.stringify(retrievalContext, null, 2),
      '',
      `User Question: ${question}`,
      '',
      'Return the grounded JSON response matching the schema.',
    ].join('\n');

    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
    let lastErr: unknown = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await ai.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: [
            {
              role: 'user',
              parts: [{ text: promptText }],
            },
          ],
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: CHAT_MEMORY_SCHEMA,
          },
        });
        break;
      } catch (callErr: unknown) {
        lastErr = callErr;
        if (attempt === 0 && isTransientGeminiError(callErr)) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }
        throw callErr;
      }
    }

    if (!response) {
      throw lastErr || new Error('Gemini did not return a response.');
    }

    const rawText = stripMarkdownJsonFences(response.text ?? '');
    if (!rawText) {
      throw new Error('Gemini returned an empty response. Please try again.');
    }

    let parsed: { answer?: string; citations?: unknown };
    try {
      parsed = JSON.parse(rawText) as { answer?: string; citations?: unknown };
    } catch {
      throw new Error('Received malformed JSON from Gemini. Please try asking again.');
    }

    const answer =
      typeof parsed.answer === 'string' && parsed.answer.trim().length > 0
        ? parsed.answer.trim()
        : 'No matching record was found across your indexed meetings.';

    const citations = normalizeChatCitations(parsed.citations, meetings);

    return NextResponse.json({ answer, citations }, { status: 200 });
  } catch (err: unknown) {
    const { message, status } = formatFriendlyGeminiError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
