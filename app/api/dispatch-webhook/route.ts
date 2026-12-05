import { NextRequest, NextResponse } from 'next/server';
import dns from 'node:dns/promises';
import { ActionItem, DecisionItem } from '@/lib/types';
import {
  validateWebhookUrlFormat,
  isBlockedIpAddress,
  buildWebhookPayload,
} from '@/lib/webhook';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { ok: false, error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const webhookUrl =
      typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : '';
    const meetingTitle =
      typeof body.meetingTitle === 'string' && body.meetingTitle.trim()
        ? body.meetingTitle.trim()
        : 'Meeting Notes';
    const meetingDate =
      typeof body.meetingDate === 'string' && body.meetingDate.trim()
        ? body.meetingDate.trim()
        : new Date().toISOString().slice(0, 10);
    const actionItems: ActionItem[] = Array.isArray(body.actionItems)
      ? body.actionItems
      : [];
    const decisions: DecisionItem[] = Array.isArray(body.decisions)
      ? body.decisions
      : [];

    // 1. Validate URL syntax, protocol (http/https), and literal hostnames
    const validation = validateWebhookUrlFormat(webhookUrl);
    if (!validation.valid || !validation.url) {
      return NextResponse.json(
        { ok: false, error: validation.error || 'Invalid webhook URL.' },
        { status: 400 }
      );
    }

    // 2. Resolve DNS to prevent hostnames pointing to private, loopback, or metadata IPs
    try {
      const addresses = await dns.lookup(validation.url.hostname, {
        all: true,
        verbatim: true,
      });
      if (
        !addresses.length ||
        addresses.some((entry) => isBlockedIpAddress(entry.address))
      ) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'Webhook destination resolves to a private or restricted network address.',
          },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Could not resolve webhook hostname. Please double-check the URL.',
        },
        { status: 400 }
      );
    }

    // 3. Build multi-platform payload (Slack / Discord / Zapier / Make)
    const payload = buildWebhookPayload({
      meetingTitle,
      meetingDate,
      actionItems,
      decisions,
    });

    // 4. Dispatch server-side (CORS-safe) with timeout and redirect protection
    const res = await fetch(validation.url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ConcludeAI-Webhook/1.0',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          status: res.status,
          error: `Webhook endpoint rejected the payload with HTTP ${res.status}.`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true, status: res.status }, { status: 200 });
  } catch (err: unknown) {
    const rawMsg =
      err instanceof Error
        ? err.message
        : 'An unexpected error occurred while dispatching the webhook.';
    const friendlyMsg =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Webhook request timed out after 10 seconds.'
        : rawMsg;

    return NextResponse.json(
      { ok: false, error: friendlyMsg },
      { status: 500 }
    );
  }
}
