export interface TranscriptSegment {
  id: string;
  speaker: string;
  startTimeSec: number;
  endTimeSec: number;
  text: string;
}

export interface VisualSlide {
  slideId: string;
  timestampSec: number;
  title: string;
  extractedText: string;
  visualInsight: string;
  thumbnailUrl?: string;
}

export interface ConflictAlert {
  previousMeetingTitle: string;
  previousDate: string;
  reason: string;
  severity: 'high' | 'medium';
}

export interface DecisionItem {
  id: string;
  statement: string;
  timestampSec: number;
  slideRef?: string;
  confidence: number;
  needsReview: boolean;
  conflictAlert?: ConflictAlert | null;
}

export interface ActionItem {
  id: string;
  task: string;
  assignee: string;
  deadline: string;
  timestampSec: number;
  confidence: number;
  approved: boolean;
}

export interface MeetingRecord {
  meetingId: string;
  title: string;
  date: string;
  durationSec: number;
  status: 'recorded' | 'analyzed';
  mediaMimeType?: string;
  hasLocalRecording?: boolean;
  domainGlossary: string[];
  executiveSummary: string;
  transcript: TranscriptSegment[];
  visualSlides: VisualSlide[];
  decisions: DecisionItem[];
  actionItems: ActionItem[];
  openQuestions: string[];
}

export interface PriorDecisionContext {
  meetingTitle: string;
  meetingDate: string;
  statement: string;
}

export interface DetectedConflictItem {
  decisionId: string;
  previousMeetingTitle: string;
  previousDate: string;
  reason: string;
  severity: 'high' | 'medium';
}

export interface ChatCitation {
  meetingId: string;
  meetingTitle: string;
  date: string;
  timestampSec: number;
  snippet: string;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: ChatCitation[];
}

export interface SignalMessage {
  from: string;
  to?: string;
  type: 'offer' | 'answer' | 'ice-candidate';
  payload: RTCSessionDescriptionInit | RTCIceCandidateInit | unknown;
}

export interface ActivePeer {
  peerId: string;
  name: string;
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  lastSeen: number;
}

export interface RoomChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: string;
}

export interface RemoteParticipant {
  id: string;
  peerId: string;
  name: string;
  stream?: MediaStream | null;
  isMuted: boolean;
  isCameraOff: boolean;
  isAudioMuted?: boolean;
  isVideoOff?: boolean;
  isScreenSharing: boolean;
  connectionState?: RTCPeerConnectionState;
}

export interface InMeetingChatMessage {
  id: string;
  senderId?: string;
  senderName: string;
  text: string;
  timestampLabel: string;
  isLocal?: boolean;
}

export interface MeetingSessionConfig {
  roomCode: string;
  meetingTitle: string;
  participantName: string;
  autoRecord: boolean;
  initialMicEnabled: boolean;
  initialCamEnabled: boolean;
  initialStream?: MediaStream | null;
}

export type WorkspaceViewMode =
  | 'lobby'
  | 'live'
  | 'upload'
  | 'workspace'
  | 'memory';
export type MoMTabKey = 'summary' | 'decisions' | 'actions' | 'questions';

const ROOM_ALPHA = 'abcdefghjkmnpqrstuvwxyz';

export function generateRoomCode(seed?: number): string {
  const rand = (max: number, offset: number) => {
    if (typeof seed === 'number') {
      return Math.abs(Math.floor(seed * (offset + 17))) % max;
    }
    return Math.floor(Math.random() * max);
  };
  const digits = `${rand(10, 1)}${rand(10, 2)}${rand(10, 3)}`;
  const letters = `${ROOM_ALPHA[rand(ROOM_ALPHA.length, 4)]}${
    ROOM_ALPHA[rand(ROOM_ALPHA.length, 5)]
  }${ROOM_ALPHA[rand(ROOM_ALPHA.length, 6)]}`;
  return `cnd-${digits}-${letters}`;
}

export function normalizeRoomCode(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
}

export function getParticipantInitials(name: string): string {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'HO';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatTimestamp(seconds: number): string {
  const safeSec = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function getConfidenceBadgeInfo(confidence: number): {
  isHigh: boolean;
  percentageText: string;
  label: string;
} {
  const isHigh = confidence >= 0.75;
  const percentageText = `${Math.round(confidence * 100)}%`;
  return {
    isHigh,
    percentageText,
    label: isHigh ? 'Verified' : 'Needs Review',
  };
}

export function parseGlossaryTerms(input: string, existing: string[]): string[] {
  const rawParts = input
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const next = [...existing];
  for (const part of rawParts) {
    if (!next.some((item) => item.toLowerCase() === part.toLowerCase())) {
      next.push(part);
    }
  }
  return next;
}

export function findActiveTranscriptSegment(
  segments: TranscriptSegment[],
  currentTimeSec: number
): TranscriptSegment | undefined {
  return segments.find(
    (seg) => currentTimeSec >= seg.startTimeSec && currentTimeSec < seg.endTimeSec
  );
}

export function cleanFilenameToTitle(filename: string): string {
  const withoutExt = filename.replace(/\.[^/.]+$/, '');
  const cleaned = withoutExt.replace(/[_-]+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : 'Analyzed Meeting Recording';
}

export function collectPriorDecisions(
  meetings: MeetingRecord[],
  excludeMeetingId?: string
): PriorDecisionContext[] {
  const prior: PriorDecisionContext[] = [];
  for (const mtg of meetings) {
    if (excludeMeetingId && mtg.meetingId === excludeMeetingId) continue;
    if (mtg.status === 'recorded') continue;
    for (const dec of mtg.decisions) {
      if (dec.statement && dec.statement.trim().length > 0) {
        prior.push({
          meetingTitle: mtg.title,
          meetingDate: mtg.date,
          statement: dec.statement.trim(),
        });
      }
    }
  }
  return prior;
}

export function mergeConflictsIntoDecisions(
  decisions: DecisionItem[],
  conflicts: DetectedConflictItem[]
): DecisionItem[] {
  if (!Array.isArray(conflicts) || conflicts.length === 0) {
    return decisions;
  }
  const conflictMap = new Map<string, DetectedConflictItem>();
  for (const c of conflicts) {
    if (c && c.decisionId) {
      conflictMap.set(c.decisionId, c);
    }
  }
  return decisions.map((dec) => {
    const match = conflictMap.get(dec.id);
    if (!match) return dec;
    return {
      ...dec,
      conflictAlert: {
        previousMeetingTitle: match.previousMeetingTitle,
        previousDate: match.previousDate,
        reason: match.reason,
        severity: match.severity === 'high' ? 'high' : 'medium',
      },
    };
  });
}

export function createRecordedMeetingRecord(options: {
  meetingId?: string;
  title: string;
  durationSec?: number;
  mediaMimeType?: string;
  domainGlossary?: string[];
}): MeetingRecord {
  const todayIso = new Date().toISOString().split('T')[0];
  return {
    meetingId: options.meetingId || `mtg-${Date.now()}`,
    title: options.title.trim() || 'Recorded Meeting',
    date: todayIso,
    durationSec: Math.max(1, Math.floor(options.durationSec || 0)),
    status: 'recorded',
    mediaMimeType: options.mediaMimeType || 'video/webm',
    hasLocalRecording: true,
    domainGlossary: options.domainGlossary || [],
    executiveSummary: '',
    transcript: [],
    visualSlides: [],
    decisions: [],
    actionItems: [],
    openQuestions: [],
  };
}

export function normalizeMeetingRecord(
  raw: Partial<MeetingRecord>,
  options: {
    fallbackTitle: string;
    domainGlossary: string[];
    status?: 'recorded' | 'analyzed';
    mediaMimeType?: string;
    hasLocalRecording?: boolean;
  }
): MeetingRecord {
  const todayIso = new Date().toISOString().split('T')[0];

  const transcript: TranscriptSegment[] = Array.isArray(raw.transcript)
    ? raw.transcript.map((seg, idx) => {
        const start = Math.max(0, Math.floor(Number(seg?.startTimeSec) || 0));
        const end = Math.max(
          start + 1,
          Math.floor(Number(seg?.endTimeSec) || start + 10)
        );
        return {
          id: seg?.id ? String(seg.id) : `seg-${idx + 1}`,
          speaker: seg?.speaker ? String(seg.speaker) : `Speaker ${idx + 1}`,
          startTimeSec: start,
          endTimeSec: end,
          text: seg?.text ? String(seg.text) : '',
        };
      })
    : [];

  const visualSlides: VisualSlide[] = Array.isArray(raw.visualSlides)
    ? raw.visualSlides.map((slide, idx) => ({
        slideId: slide?.slideId ? String(slide.slideId) : `S${idx + 1}`,
        timestampSec: Math.max(0, Math.floor(Number(slide?.timestampSec) || 0)),
        title: slide?.title ? String(slide.title) : `S${idx + 1}: Visual Frame`,
        extractedText: slide?.extractedText ? String(slide.extractedText) : '',
        visualInsight: slide?.visualInsight ? String(slide.visualInsight) : '',
        ...(slide?.thumbnailUrl ? { thumbnailUrl: String(slide.thumbnailUrl) } : {}),
      }))
    : [];

  const decisions: DecisionItem[] = Array.isArray(raw.decisions)
    ? raw.decisions.map((dec, idx) => {
        const rawConf = Number(dec?.confidence);
        const confidence = Number.isFinite(rawConf)
          ? Math.max(0, Math.min(1, rawConf))
          : 0.8;
        return {
          id: dec?.id ? String(dec.id) : `dec-${idx + 1}`,
          statement: dec?.statement ? String(dec.statement) : '',
          timestampSec: Math.max(0, Math.floor(Number(dec?.timestampSec) || 0)),
          ...(dec?.slideRef ? { slideRef: String(dec.slideRef) } : {}),
          confidence,
          needsReview: confidence < 0.75 ? true : Boolean(dec?.needsReview),
          conflictAlert: null,
        };
      })
    : [];

  const actionItems: ActionItem[] = Array.isArray(raw.actionItems)
    ? raw.actionItems.map((act, idx) => {
        const rawConf = Number(act?.confidence);
        const confidence = Number.isFinite(rawConf)
          ? Math.max(0, Math.min(1, rawConf))
          : 0.85;
        return {
          id: act?.id ? String(act.id) : `act-${idx + 1}`,
          task: act?.task ? String(act.task) : '',
          assignee: act?.assignee ? String(act.assignee) : 'Unassigned',
          deadline: act?.deadline ? String(act.deadline) : 'TBD',
          timestampSec: Math.max(0, Math.floor(Number(act?.timestampSec) || 0)),
          confidence,
          approved: Boolean(act?.approved),
        };
      })
    : [];

  const openQuestions: string[] = Array.isArray(raw.openQuestions)
    ? raw.openQuestions.map((q) => String(q)).filter((q) => q.trim().length > 0)
    : [];

  const maxTranscriptEnd = transcript.reduce(
    (max, seg) => Math.max(max, seg.endTimeSec),
    0
  );
  const rawDuration = Math.floor(Number(raw.durationSec) || 0);
  const durationSec = Math.max(rawDuration, maxTranscriptEnd, 30);

  return {
    meetingId: raw.meetingId ? String(raw.meetingId) : `mtg-${Date.now()}`,
    title:
      raw.title && String(raw.title).trim().length > 0
        ? String(raw.title).trim()
        : options.fallbackTitle,
    date:
      raw.date && String(raw.date).trim().length > 0
        ? String(raw.date).trim()
        : todayIso,
    durationSec,
    status: options.status || (raw.status === 'recorded' ? 'recorded' : 'analyzed'),
    ...(options.mediaMimeType || raw.mediaMimeType
      ? { mediaMimeType: options.mediaMimeType || raw.mediaMimeType }
      : {}),
    ...(typeof options.hasLocalRecording === 'boolean'
      ? { hasLocalRecording: options.hasLocalRecording }
      : typeof raw.hasLocalRecording === 'boolean'
      ? { hasLocalRecording: raw.hasLocalRecording }
      : {}),
    domainGlossary: options.domainGlossary,
    executiveSummary:
      raw.executiveSummary && String(raw.executiveSummary).trim().length > 0
        ? String(raw.executiveSummary).trim()
        : 'Meeting analyzed successfully.',
    transcript,
    visualSlides,
    decisions,
    actionItems,
    openQuestions,
  };
}
