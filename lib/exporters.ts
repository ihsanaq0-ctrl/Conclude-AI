import {
  MeetingRecord,
  formatTimestamp,
  getConfidenceBadgeInfo,
} from './types';

export function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'meeting-notes';
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatDateAsIcsDay(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

/**
 * Parses an action item deadline into RFC 5545 all-day VALUE=DATE strings (YYYYMMDD).
 * Falls back cleanly to tomorrow (UTC) when the deadline is non-standard or unparseable.
 */
export function parseDeadlineToIcsDates(
  deadline: string,
  referenceDate: Date = new Date()
): { dtStart: string; dtEnd: string } {
  const trimmed = (deadline || '').trim();
  let startDate: Date | null = null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const candidate = new Date(Date.UTC(year, month, day));
    if (
      !Number.isNaN(candidate.getTime()) &&
      candidate.getUTCFullYear() === year &&
      candidate.getUTCMonth() === month &&
      candidate.getUTCDate() === day
    ) {
      startDate = candidate;
    }
  } else if (trimmed.length > 0) {
    const parsedMs = Date.parse(trimmed);
    if (!Number.isNaN(parsedMs)) {
      const parsed = new Date(parsedMs);
      startDate = new Date(
        Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())
      );
    }
  }

  if (!startDate) {
    startDate = new Date(
      Date.UTC(
        referenceDate.getUTCFullYear(),
        referenceDate.getUTCMonth(),
        referenceDate.getUTCDate() + 1
      )
    );
  }

  const endDate = new Date(startDate.getTime() + 24 * 60 * 60 * 1000);
  return {
    dtStart: formatDateAsIcsDay(startDate),
    dtEnd: formatDateAsIcsDay(endDate),
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function buildMarkdownReport(meeting: MeetingRecord): string {
  const lines: string[] = [];

  lines.push(`# ${meeting.title}`);
  lines.push('');
  lines.push(
    `**Date:** ${meeting.date}  |  **Duration:** ${formatTimestamp(meeting.durationSec)}`
  );
  lines.push('');
  lines.push('---');
  lines.push('');

  // Executive Summary
  lines.push('## Executive Summary');
  lines.push('');
  lines.push(meeting.executiveSummary);
  lines.push('');

  // Key Decisions
  lines.push(`## Key Decisions (${meeting.decisions.length})`);
  lines.push('');
  if (meeting.decisions.length === 0) {
    lines.push('_No explicit decisions recorded in this meeting._');
  } else {
    for (const dec of meeting.decisions) {
      const badge = getConfidenceBadgeInfo(dec.confidence);
      const statusLabel = badge.isHigh
        ? `Verified (${badge.percentageText})`
        : `Needs Review (${badge.percentageText})`;
      lines.push(
        `- **${dec.statement}** — \`${formatTimestamp(dec.timestampSec)}\` · _${statusLabel}_`
      );
      if (dec.conflictAlert) {
        lines.push(
          `  > **Conflict Alert (${dec.conflictAlert.severity.toUpperCase()}):** Conflicts with *"${dec.conflictAlert.previousMeetingTitle}"* (${dec.conflictAlert.previousDate}) — ${dec.conflictAlert.reason}`
        );
      }
    }
  }
  lines.push('');

  // Action Items Table
  lines.push(`## Action Items (${meeting.actionItems.length})`);
  lines.push('');
  if (meeting.actionItems.length === 0) {
    lines.push('_No action items assigned in this meeting._');
  } else {
    lines.push('| Status | Task | Assignee | Deadline | Timestamp |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const item of meeting.actionItems) {
      const status = item.approved ? 'Approved' : 'Pending';
      lines.push(
        `| ${status} | ${escapeMarkdownCell(item.task)} | ${escapeMarkdownCell(
          item.assignee
        )} | ${escapeMarkdownCell(item.deadline)} | \`${formatTimestamp(
          item.timestampSec
        )}\` |`
      );
    }
  }
  lines.push('');

  // Visual Slide Insights
  lines.push(`## Visual Slide Insights (${meeting.visualSlides.length})`);
  lines.push('');
  if (meeting.visualSlides.length === 0) {
    lines.push('_No visual slides extracted._');
  } else {
    for (const slide of meeting.visualSlides) {
      lines.push(
        `### ${slide.slideId} — ${slide.title} (\`${formatTimestamp(slide.timestampSec)}\`)`
      );
      lines.push('');
      lines.push(`- **Insight:** ${slide.visualInsight}`);
      lines.push(`- **Extracted Text:** ${slide.extractedText}`);
      lines.push('');
    }
  }

  // Open Questions
  lines.push(`## Open Questions (${meeting.openQuestions.length})`);
  lines.push('');
  if (meeting.openQuestions.length === 0) {
    lines.push('_No open questions raised._');
  } else {
    for (const q of meeting.openQuestions) {
      lines.push(`- ${q}`);
    }
  }
  lines.push('');

  return lines.join('\n');
}

export function buildActionItemsIcs(
  meeting: MeetingRecord,
  referenceDate: Date = new Date()
): string {
  const approvedItems = meeting.actionItems.filter((item) => item.approved);
  const targetItems =
    approvedItems.length > 0 ? approvedItems : meeting.actionItems;

  const dtStamp =
    referenceDate
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Conclude AI//Meeting Action Items//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  targetItems.forEach((item, index) => {
    const { dtStart, dtEnd } = parseDeadlineToIcsDates(
      item.deadline,
      referenceDate
    );
    const uid = `${slugifyFilename(meeting.meetingId)}-${slugifyFilename(
      item.id || String(index + 1)
    )}@conclude.ai`;
    const summary = escapeIcsText(`[Action] ${item.task}`);
    const description = escapeIcsText(
      `Assignee: ${item.assignee}\nMeeting: ${meeting.title} (${meeting.date})\nTimestamp: ${formatTimestamp(
        item.timestampSec
      )}\nStatus: ${item.approved ? 'Approved' : 'Pending'}`
    );

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;VALUE=DATE:${dtStart}`);
    lines.push(`DTEND;VALUE=DATE:${dtEnd}`);
    lines.push(`SUMMARY:${summary}`);
    lines.push(`DESCRIPTION:${description}`);
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function formatForSlackOrJira(meeting: MeetingRecord): string {
  const approvedItems = meeting.actionItems.filter((item) => item.approved);
  const actionList =
    approvedItems.length > 0 ? approvedItems : meeting.actionItems;
  const actionHeading =
    approvedItems.length > 0
      ? `Approved Action Items (${approvedItems.length})`
      : `Action Items (${actionList.length})`;

  const lines: string[] = [];
  lines.push(`*${meeting.title}*`);
  lines.push(
    `Date: ${meeting.date} · Duration: ${formatTimestamp(meeting.durationSec)}`
  );
  lines.push('');
  lines.push('*Executive Summary*');
  lines.push(meeting.executiveSummary);
  lines.push('');

  if (meeting.decisions.length > 0) {
    lines.push(`*Key Decisions (${meeting.decisions.length})*`);
    for (const dec of meeting.decisions) {
      const badge = getConfidenceBadgeInfo(dec.confidence);
      const flag = dec.conflictAlert
        ? ` [CONFLICT: ${dec.conflictAlert.previousMeetingTitle}]`
        : '';
      lines.push(
        `• ${dec.statement} (${formatTimestamp(dec.timestampSec)} · ${
          badge.percentageText
        })${flag}`
      );
    }
    lines.push('');
  }

  if (actionList.length > 0) {
    lines.push(`*${actionHeading}*`);
    for (const item of actionList) {
      const box = item.approved ? '[x]' : '[ ]';
      lines.push(
        `${box} ${item.task} — @${item.assignee} (Due: ${item.deadline}, ${formatTimestamp(
          item.timestampSec
        )})`
      );
    }
  }

  return lines.join('\n').trim();
}

export function buildPrintHtmlDocument(meeting: MeetingRecord): string {
  const decisionsHtml =
    meeting.decisions.length === 0
      ? '<p class="muted">No explicit decisions recorded in this meeting.</p>'
      : meeting.decisions
          .map((dec) => {
            const badge = getConfidenceBadgeInfo(dec.confidence);
            const badgeClass = badge.isHigh ? 'badge-verified' : 'badge-review';
            const badgeText = badge.isHigh
              ? `Verified · ${badge.percentageText}`
              : `Needs Review · ${badge.percentageText}`;
            const conflictBlock = dec.conflictAlert
              ? `<div class="conflict-box">
                  <strong>Conflict Alert (${escapeHtml(
                    dec.conflictAlert.previousDate
                  )}):</strong>
                  Conflicts with &ldquo;${escapeHtml(
                    dec.conflictAlert.previousMeetingTitle
                  )}&rdquo; — ${escapeHtml(dec.conflictAlert.reason)}
                </div>`
              : '';
            return `<div class="decision-row">
              <div class="decision-head">
                <span class="decision-text">${escapeHtml(dec.statement)}</span>
                <span class="meta-group">
                  <span class="badge ${badgeClass}">${escapeHtml(badgeText)}</span>
                  <span class="ts">${escapeHtml(
                    formatTimestamp(dec.timestampSec)
                  )}</span>
                </span>
              </div>
              ${conflictBlock}
            </div>`;
          })
          .join('');

  const actionsHtml =
    meeting.actionItems.length === 0
      ? '<p class="muted">No action items assigned in this meeting.</p>'
      : `<table>
          <thead>
            <tr>
              <th style="width: 12%">Status</th>
              <th style="width: 48%">Task</th>
              <th style="width: 18%">Assignee</th>
              <th style="width: 12%">Deadline</th>
              <th style="width: 10%">Time</th>
            </tr>
          </thead>
          <tbody>
            ${meeting.actionItems
              .map(
                (item) => `<tr>
                  <td><span class="badge ${
                    item.approved ? 'badge-verified' : 'badge-neutral'
                  }">${item.approved ? 'Approved' : 'Pending'}</span></td>
                  <td>${escapeHtml(item.task)}</td>
                  <td>${escapeHtml(item.assignee)}</td>
                  <td class="mono">${escapeHtml(item.deadline)}</td>
                  <td class="mono">${escapeHtml(
                    formatTimestamp(item.timestampSec)
                  )}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>`;

  const slidesHtml =
    meeting.visualSlides.length === 0
      ? ''
      : `<section>
          <h2>Visual Slide Insights (${meeting.visualSlides.length})</h2>
          ${meeting.visualSlides
            .map(
              (slide) => `<div class="slide-card">
                <div class="slide-head">
                  <strong>${escapeHtml(slide.slideId)} · ${escapeHtml(
                slide.title
              )}</strong>
                  <span class="ts">${escapeHtml(
                    formatTimestamp(slide.timestampSec)
                  )}</span>
                </div>
                <p>${escapeHtml(slide.visualInsight)}</p>
                <p class="ocr">OCR: ${escapeHtml(slide.extractedText)}</p>
              </div>`
            )
            .join('')}
        </section>`;

  const questionsHtml =
    meeting.openQuestions.length === 0
      ? ''
      : `<section>
          <h2>Open Questions (${meeting.openQuestions.length})</h2>
          <ul>
            ${meeting.openQuestions
              .map((q) => `<li>${escapeHtml(q)}</li>`)
              .join('')}
          </ul>
        </section>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(meeting.title)} — Minutes of Meeting</title>
  <style>
    @page { margin: 18mm 16mm; size: auto; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      color: #111827;
      background: #ffffff;
      margin: 0;
      padding: 0;
      line-height: 1.55;
      font-size: 13px;
    }
    header {
      border-bottom: 2px solid #111827;
      padding-bottom: 14px;
      margin-bottom: 22px;
    }
    .brand {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #2563EB;
      margin-bottom: 6px;
    }
    h1 {
      font-size: 22px;
      margin: 0 0 6px 0;
      letter-spacing: -0.02em;
      color: #111827;
    }
    .meta {
      color: #6B7280;
      font-size: 12px;
    }
    section {
      margin-bottom: 22px;
      page-break-inside: avoid;
    }
    h2 {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: #6B7280;
      border-bottom: 1px solid #E5E7EB;
      padding-bottom: 6px;
      margin: 0 0 12px 0;
    }
    p { margin: 0 0 8px 0; color: #374151; }
    .muted { color: #6B7280; font-style: italic; }
    .decision-row {
      padding: 10px 0;
      border-bottom: 1px solid #F3F4F6;
      page-break-inside: avoid;
    }
    .decision-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    .decision-text {
      font-weight: 600;
      color: #111827;
      flex: 1;
    }
    .meta-group {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 5px;
      font-size: 10px;
      font-weight: 600;
      border: 1px solid transparent;
    }
    .badge-verified { background: #ECFDF5; color: #047857; border-color: #A7F3D0; }
    .badge-review { background: #FFFBEB; color: #B45309; border-color: #FDE68A; }
    .badge-neutral { background: #F3F4F6; color: #4B5563; border-color: #E5E7EB; }
    .ts {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: #2563EB;
      background: #EFF6FF;
      padding: 2px 6px;
      border-radius: 4px;
    }
    .conflict-box {
      margin-top: 8px;
      padding: 8px 10px;
      background: #FEF2F2;
      border: 1px solid #FECACA;
      border-radius: 6px;
      color: #991B1B;
      font-size: 12px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    th, td {
      text-align: left;
      padding: 8px 10px;
      border-bottom: 1px solid #E5E7EB;
      vertical-align: top;
    }
    th {
      background: #F9FAFB;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #6B7280;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      white-space: nowrap;
    }
    .slide-card {
      padding: 10px 12px;
      border: 1px solid #E5E7EB;
      border-radius: 8px;
      margin-bottom: 8px;
      background: #F9FAFB;
    }
    .slide-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 4px;
    }
    .ocr {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: #6B7280;
    }
    ul { margin: 0; padding-left: 18px; color: #374151; }
    li { margin-bottom: 5px; }
    footer {
      margin-top: 28px;
      padding-top: 10px;
      border-top: 1px solid #E5E7EB;
      font-size: 10px;
      color: #9CA3AF;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">Conclude AI · Verified Minutes of Meeting</div>
    <h1>${escapeHtml(meeting.title)}</h1>
    <div class="meta">Date: ${escapeHtml(meeting.date)} &nbsp;·&nbsp; Duration: ${escapeHtml(
      formatTimestamp(meeting.durationSec)
    )} &nbsp;·&nbsp; ${meeting.decisions.length} Decisions &nbsp;·&nbsp; ${
      meeting.actionItems.length
    } Action Items</div>
  </header>

  <section>
    <h2>Executive Summary</h2>
    <p>${escapeHtml(meeting.executiveSummary)}</p>
  </section>

  <section>
    <h2>Key Decisions (${meeting.decisions.length})</h2>
    ${decisionsHtml}
  </section>

  <section>
    <h2>Action Items (${meeting.actionItems.length})</h2>
    ${actionsHtml}
  </section>

  ${slidesHtml}
  ${questionsHtml}

  <footer>
    <span>Generated by Conclude AI</span>
    <span>Audit-Ready Export</span>
  </footer>
</body>
</html>`;
}

function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportToMarkdown(meeting: MeetingRecord): void {
  const markdown = buildMarkdownReport(meeting);
  const filename = `${slugifyFilename(meeting.title)}-mom.md`;
  triggerFileDownload(markdown, filename, 'text/markdown;charset=utf-8');
}

export function exportActionItemsToICS(meeting: MeetingRecord): void {
  const ics = buildActionItemsIcs(meeting);
  const filename = `${slugifyFilename(meeting.title)}-action-items.ics`;
  triggerFileDownload(ics, filename, 'text/calendar;charset=utf-8');
}

/**
 * Renders a publication-grade corporate print document inside a clean hidden iframe
 * and triggers the native Print / Save as PDF dialog without relying on popup windows.
 */
export function exportToPrintPDF(meeting: MeetingRecord): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const html = buildPrintHtmlDocument(meeting);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.srcdoc = html;

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  iframe.onload = () => {
    try {
      const printWindow = iframe.contentWindow;
      if (printWindow) {
        printWindow.focus();
        printWindow.print();
      }
    } finally {
      cleanup();
    }
  };

  document.body.appendChild(iframe);
}
