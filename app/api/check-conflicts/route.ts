import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type, Schema } from '@google/genai';
import {
  DecisionItem,
  PriorDecisionContext,
  DetectedConflictItem,
} from '@/lib/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

function stripMarkdownJsonFences(rawText: string): string {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  return cleaned.trim();
}

const CHECK_CONFLICTS_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    conflicts: {
      type: Type.ARRAY,
      description:
        'List of genuine decision contradictions detected between newDecisions and priorDecisions.',
      items: {
        type: Type.OBJECT,
        properties: {
          decisionId: {
            type: Type.STRING,
            description: 'The exact id of the conflicting decision from newDecisions.',
          },
          previousMeetingTitle: {
            type: Type.STRING,
            description: 'The exact meetingTitle of the conflicting prior decision.',
          },
          previousDate: {
            type: Type.STRING,
            description: 'The meetingDate of the conflicting prior decision.',
          },
          reason: {
            type: Type.STRING,
            description:
              'Clear, concise explanation of how the new decision contradicts, reverses, delays, or alters the prior commitment.',
          },
          severity: {
            type: Type.STRING,
            description: 'Either "high" or "medium".',
          },
        },
        required: [
          'decisionId',
          'previousMeetingTitle',
          'previousDate',
          'reason',
          'severity',
        ],
      },
    },
  },
  required: ['conflicts'],
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ conflicts: [] }, { status: 200 });
    }

    const newDecisions: DecisionItem[] = Array.isArray(body.newDecisions)
      ? body.newDecisions
      : [];
    const priorDecisions: PriorDecisionContext[] = Array.isArray(body.priorDecisions)
      ? body.priorDecisions
      : [];

    if (newDecisions.length === 0 || priorDecisions.length === 0) {
      return NextResponse.json({ conflicts: [] }, { status: 200 });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      return NextResponse.json(
        {
          error:
            'GEMINI_API_KEY is not configured on the server. Please check the Secrets panel in AI Studio.',
          conflicts: [],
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

    const systemInstruction = [
      'You are an Enterprise Governance & Decision Auditor for Conclude AI.',
      'Your task is to compare every decision in `newDecisions` against the historical log in `priorDecisions`.',
      'Flag a contradiction ONLY when a new decision genuinely conflicts with, reverses, delays, exceeds a budget cap, or alters a prior commitment (for example: budget expansions violating a freeze, deadline shifts, architectural reversals, or SLA window reductions).',
      'Do NOT flag unrelated decisions or complementary progress updates.',
      'For each genuine contradiction found, return the exact `decisionId` from `newDecisions`, the `previousMeetingTitle` and `previousDate` from `priorDecisions`, a clear `reason`, and a `severity` of "high" or "medium".',
      'If no contradictions exist, return `{"conflicts": []}`.',
    ].join('\n');

    const promptPayload = JSON.stringify(
      {
        newDecisions: newDecisions.map((d) => ({
          id: d.id,
          statement: d.statement,
        })),
        priorDecisions,
      },
      null,
      2
    );

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Audit the following new decisions against the prior decisions and return any contradictions in JSON:\n\n${promptPayload}`,
            },
          ],
        },
      ],
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: CHECK_CONFLICTS_SCHEMA,
      },
    });

    const rawText = stripMarkdownJsonFences(response.text ?? '');
    if (!rawText) {
      return NextResponse.json({ conflicts: [] }, { status: 200 });
    }

    const parsed = JSON.parse(rawText) as { conflicts?: DetectedConflictItem[] };
    const conflicts: DetectedConflictItem[] = Array.isArray(parsed?.conflicts)
      ? parsed.conflicts.map((item) => ({
          decisionId: String(item.decisionId || ''),
          previousMeetingTitle: String(item.previousMeetingTitle || 'Prior Meeting'),
          previousDate: String(item.previousDate || ''),
          reason: String(item.reason || ''),
          severity: item.severity === 'high' ? 'high' : 'medium',
        }))
      : [];

    return NextResponse.json({ conflicts }, { status: 200 });
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : 'An unexpected error occurred while checking decision contradictions.';
    return NextResponse.json({ error: message, conflicts: [] }, { status: 500 });
  }
}
