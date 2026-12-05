import { ActionItem, DecisionItem, formatTimestamp } from './types';

export interface WebhookValidationResult {
  valid: boolean;
  url?: URL;
  error?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  '0.0.0.0',
  '127.0.0.1',
  '::1',
  'metadata.google.internal',
  'metadata',
]);

/**
 * Checks whether an IPv4 or IPv6 literal belongs to loopback, private,
 * link-local, or cloud metadata address ranges.
 */
export function isBlockedIpAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  const ipv4Candidate = normalized.startsWith('::ffff:')
    ? normalized.slice(7)
    : normalized;

  const ipv4Parts = ipv4Candidate.split('.');
  if (
    ipv4Parts.length === 4 &&
    ipv4Parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)
  ) {
    const [a, b] = ipv4Parts.map(Number);
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    return false;
  }

  // IPv6 private/loopback/link-local ranges
  if (normalized.includes(':')) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fe80:')) return true; // link-local
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // unique local fc00::/7
  }

  return false;
}

export function validateWebhookUrlFormat(rawUrl: string): WebhookValidationResult {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Please enter a valid webhook URL.' };
  }

  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) {
    return {
      valid: false,
      error: 'Webhook URL must start with https:// or http://.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'The provided webhook URL is malformed.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      error: 'Only http:// and https:// webhook URLs are supported.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      error: 'Webhook URL must not include embedded credentials.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    isBlockedIpAddress(host)
  ) {
    return {
      valid: false,
      error:
        'Private, loopback, and local network webhook destinations are not permitted.',
    };
  }

  return { valid: true, url: parsed };
}

export interface WebhookPayloadInput {
  meetingTitle: string;
  meetingDate: string;
  actionItems: ActionItem[];
  decisions: DecisionItem[];
}

export function buildWebhookPayload(input: WebhookPayloadInput) {
  const summaryLines: string[] = [
    `*Conclude AI · Meeting Summary: ${input.meetingTitle}* (${input.meetingDate})`,
  ];

  if (input.decisions.length > 0) {
    summaryLines.push('');
    summaryLines.push(`*Key Decisions (${input.decisions.length}):*`);
    for (const dec of input.decisions) {
      const conflictNote = dec.conflictAlert
        ? ` [CONFLICT: ${dec.conflictAlert.previousMeetingTitle}]`
        : '';
      summaryLines.push(
        `• ${dec.statement} (${formatTimestamp(dec.timestampSec)})${conflictNote}`
      );
    }
  }

  if (input.actionItems.length > 0) {
    summaryLines.push('');
    summaryLines.push(`*Action Items (${input.actionItems.length}):*`);
    for (const item of input.actionItems) {
      const statusMark = item.approved ? '[x]' : '[ ]';
      summaryLines.push(
        `${statusMark} ${item.task} — ${item.assignee} (Due ${item.deadline})`
      );
    }
  }

  const formattedText = summaryLines.join('\n');

  const blocks = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `Meeting Notes: ${input.meetingTitle}`.slice(0, 150),
      },
    },
    {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `Date: *${input.meetingDate}* · ${input.decisions.length} Decisions · ${input.actionItems.length} Action Items`,
        },
      ],
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: formattedText.slice(0, 2900),
      },
    },
  ];

  return {
    text: formattedText,
    content: formattedText.slice(0, 1900), // Discord webhook compatibility
    blocks, // Slack Block Kit compatibility
    metadata: {
      source: 'conclude-ai',
      meetingTitle: input.meetingTitle,
      meetingDate: input.meetingDate,
      decisions: input.decisions.map((d) => ({
        id: d.id,
        statement: d.statement,
        timestampSec: d.timestampSec,
        confidence: d.confidence,
        hasConflict: Boolean(d.conflictAlert),
      })),
      actionItems: input.actionItems.map((a) => ({
        id: a.id,
        task: a.task,
        assignee: a.assignee,
        deadline: a.deadline,
        timestampSec: a.timestampSec,
        approved: a.approved,
      })),
    },
  };
}
