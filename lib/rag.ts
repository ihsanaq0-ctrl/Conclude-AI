import { MeetingRecord, ChatCitation } from './types';

export interface RetrievedChunk {
  meetingId: string;
  meetingTitle: string;
  date: string;
  kind: 'decision' | 'action' | 'slide' | 'transcript' | 'question';
  timestampSec: number;
  text: string;
  score: number;
}

export interface HybridRetrievalContext {
  meetingSummaries: Array<{
    meetingId: string;
    title: string;
    date: string;
    durationSec: number;
    executiveSummary: string;
    decisionCount: number;
    actionItemCount: number;
  }>;
  topEvidence: RetrievedChunk[];
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'has',
  'have',
  'how',
  'in',
  'is',
  'it',
  'of',
  'on',
  'or',
  'that',
  'the',
  'to',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'with',
  'my',
  'our',
  'we',
  'they',
  'there',
  'any',
  'all',
  'across',
  'about',
  'into',
  'did',
  'do',
  'does',
]);

export function tokenizeForRetrieval(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function buildRawChunks(meetings: MeetingRecord[]): Omit<RetrievedChunk, 'score'>[] {
  const chunks: Omit<RetrievedChunk, 'score'>[] = [];

  for (const mtg of meetings) {
    for (const dec of mtg.decisions) {
      const conflictNote = dec.conflictAlert
        ? ` [CONFLICT with "${dec.conflictAlert.previousMeetingTitle}" (${dec.conflictAlert.previousDate}): ${dec.conflictAlert.reason}]`
        : '';
      const reviewNote = dec.needsReview ? ' [Needs Review]' : ' [Verified]';
      chunks.push({
        meetingId: mtg.meetingId,
        meetingTitle: mtg.title,
        date: mtg.date,
        kind: 'decision',
        timestampSec: dec.timestampSec,
        text: `Decision${reviewNote}: ${dec.statement}${conflictNote}`,
      });
    }

    for (const act of mtg.actionItems) {
      chunks.push({
        meetingId: mtg.meetingId,
        meetingTitle: mtg.title,
        date: mtg.date,
        kind: 'action',
        timestampSec: act.timestampSec,
        text: `Action Item (Owner: ${act.assignee}, Due: ${act.deadline}, Status: ${
          act.approved ? 'Approved' : 'Pending'
        }): ${act.task}`,
      });
    }

    for (const slide of mtg.visualSlides) {
      chunks.push({
        meetingId: mtg.meetingId,
        meetingTitle: mtg.title,
        date: mtg.date,
        kind: 'slide',
        timestampSec: slide.timestampSec,
        text: `Slide ${slide.slideId} (${slide.title}): ${slide.visualInsight} | OCR: ${slide.extractedText}`,
      });
    }

    for (const seg of mtg.transcript) {
      chunks.push({
        meetingId: mtg.meetingId,
        meetingTitle: mtg.title,
        date: mtg.date,
        kind: 'transcript',
        timestampSec: seg.startTimeSec,
        text: `${seg.speaker}: ${seg.text}`,
      });
    }

    for (const q of mtg.openQuestions) {
      chunks.push({
        meetingId: mtg.meetingId,
        meetingTitle: mtg.title,
        date: mtg.date,
        kind: 'question',
        timestampSec: 0,
        text: `Open Question: ${q}`,
      });
    }
  }

  return chunks;
}

/**
 * Lightweight Hybrid TF-IDF + Intent Boost retrieval over all meetings.
 * Returns summaries of all meetings plus top-ranked evidence chunks so prompts stay fast & compact.
 */
export function retrieveMeetingMemory(
  question: string,
  meetings: MeetingRecord[],
  maxChunks = 18
): HybridRetrievalContext {
  const meetingSummaries = meetings.map((m) => ({
    meetingId: m.meetingId,
    title: m.title,
    date: m.date,
    durationSec: m.durationSec,
    executiveSummary: m.executiveSummary,
    decisionCount: m.decisions.length,
    actionItemCount: m.actionItems.length,
  }));

  const rawChunks = buildRawChunks(meetings);
  if (rawChunks.length === 0) {
    return { meetingSummaries, topEvidence: [] };
  }

  const queryTokens = tokenizeForRetrieval(question);
  const lowerQuestion = question.toLowerCase();

  // Compute document frequency across all chunks for TF-IDF weighting
  const docCount = rawChunks.length;
  const docFreq = new Map<string, number>();
  const chunkTokenLists = rawChunks.map((chunk) => {
    const tokens = tokenizeForRetrieval(`${chunk.meetingTitle} ${chunk.text}`);
    const unique = new Set(tokens);
    for (const tok of unique) {
      docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
    }
    return tokens;
  });

  // Structural intent boosts so queries about decisions/actions/conflicts/slides always surface key evidence
  const asksDecisions = /\b(decision|decisions|decided|agree|agreed|approve|approved|cutover)\b/.test(
    lowerQuestion
  );
  const asksActions = /\b(action|actions|task|tasks|owner|owners|assignee|deadline|deadlines|todo|follow)\b/.test(
    lowerQuestion
  );
  const asksConflicts = /\b(conflict|conflicts|contradict|contradiction|budget|timeline|risk|warning|freeze)\b/.test(
    lowerQuestion
  );
  const asksSlides = /\b(slide|slides|chart|diagram|latency|roadmap|table|visual)\b/.test(
    lowerQuestion
  );

  const scored: RetrievedChunk[] = rawChunks.map((chunk, idx) => {
    const tokens = chunkTokenLists[idx];
    const tokenCount = Math.max(1, tokens.length);

    let tfidfScore = 0;
    if (queryTokens.length > 0) {
      const termCounts = new Map<string, number>();
      for (const tok of tokens) {
        termCounts.set(tok, (termCounts.get(tok) || 0) + 1);
      }

      for (const qTok of queryTokens) {
        const tf = (termCounts.get(qTok) || 0) / tokenCount;
        if (tf > 0) {
          const df = docFreq.get(qTok) || 1;
          const idf = Math.log(1 + docCount / df);
          tfidfScore += tf * idf * 10;
        } else {
          // Mild prefix/substring match for partial technical terms
          const partialMatch = tokens.some(
            (t) => t.startsWith(qTok) || qTok.startsWith(t)
          );
          if (partialMatch) {
            tfidfScore += 0.35;
          }
        }
      }
    }

    // Apply small structural prior boosts
    let structuralBoost = 0.05;
    if (chunk.kind === 'decision') structuralBoost += asksDecisions ? 1.5 : 0.25;
    if (chunk.kind === 'action') structuralBoost += asksActions ? 1.5 : 0.2;
    if (chunk.kind === 'slide') structuralBoost += asksSlides ? 1.4 : 0.15;
    if (asksConflicts && chunk.text.includes('[CONFLICT')) {
      structuralBoost += 2.2;
    }

    return {
      ...chunk,
      score: Number((tfidfScore + structuralBoost).toFixed(4)),
    };
  });

  scored.sort((a, b) => b.score - a.score);

  return {
    meetingSummaries,
    topEvidence: scored.slice(0, maxChunks),
  };
}

export function normalizeChatCitations(
  rawCitations: unknown,
  meetings: MeetingRecord[]
): ChatCitation[] {
  if (!Array.isArray(rawCitations)) return [];

  const meetingById = new Map(meetings.map((m) => [m.meetingId, m]));
  const meetingByTitle = new Map(
    meetings.map((m) => [m.title.toLowerCase().trim(), m])
  );

  const normalized: ChatCitation[] = [];
  const seenKeys = new Set<string>();

  for (const item of rawCitations) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawId = typeof rec.meetingId === 'string' ? rec.meetingId.trim() : '';
    const rawTitle =
      typeof rec.meetingTitle === 'string' ? rec.meetingTitle.trim() : '';

    const matchedMeeting =
      meetingById.get(rawId) ||
      meetingByTitle.get(rawTitle.toLowerCase()) ||
      meetings[0];

    if (!matchedMeeting) continue;

    const timestampSec = Math.max(
      0,
      Math.min(
        matchedMeeting.durationSec,
        Math.floor(Number(rec.timestampSec) || 0)
      )
    );
    const snippet =
      typeof rec.snippet === 'string' && rec.snippet.trim().length > 0
        ? rec.snippet.trim()
        : matchedMeeting.executiveSummary.slice(0, 120);

    const dedupeKey = `${matchedMeeting.meetingId}:${timestampSec}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    normalized.push({
      meetingId: matchedMeeting.meetingId,
      meetingTitle: matchedMeeting.title,
      date:
        typeof rec.date === 'string' && rec.date.trim().length > 0
          ? rec.date.trim()
          : matchedMeeting.date,
      timestampSec,
      snippet,
    });
  }

  return normalized;
}
