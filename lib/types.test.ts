import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MeetingRecord,
  formatTimestamp,
  getConfidenceBadgeInfo,
  parseGlossaryTerms,
  findActiveTranscriptSegment,
  cleanFilenameToTitle,
  normalizeMeetingRecord,
  createRecordedMeetingRecord,
  collectPriorDecisions,
  mergeConflictsIntoDecisions,
  generateRoomCode,
  normalizeRoomCode,
  getParticipantInitials,
} from './types';
import {
  getAllMeetings,
  saveMeeting,
  deleteMeeting,
  saveMediaBlob,
  getMediaBlob,
  deleteMediaBlob,
} from './db';
import {
  tokenizeForRetrieval,
  retrieveMeetingMemory,
  normalizeChatCitations,
} from './rag';
import {
  slugifyFilename,
  parseDeadlineToIcsDates,
  buildMarkdownReport,
  buildActionItemsIcs,
  buildPrintHtmlDocument,
  formatForSlackOrJira,
} from './exporters';
import {
  isBlockedIpAddress,
  validateWebhookUrlFormat,
  buildWebhookPayload,
} from './webhook';
import {
  getSignalingRoomsMap,
  joinSignalingRoom,
  enqueuePeerSignal,
  updatePeerRoomStatus,
  appendRoomChatMessage,
  leaveSignalingRoom,
  pollSignalingRoom,
  pruneStalePeersAndRooms,
} from './signalingStore';
import fs from 'node:fs';
import {
  isValidUploadId,
  resolveUploadDir,
  writeUploadChunk,
  assembleUploadedChunks,
} from './chunkStorage';
import {
  planUploadStrategy,
  CHUNK_SIZE_BYTES,
  DIRECT_UPLOAD_LIMIT_BYTES,
} from './analyzeClient';

const TEST_MEETING_FIXTURE: MeetingRecord = {
  meetingId: 'mtg-test-fixture-1',
  title: 'Platform Architecture & Budget Sync',
  date: '2026-10-14',
  durationSec: 215,
  status: 'analyzed',
  mediaMimeType: 'video/webm',
  hasLocalRecording: true,
  domainGlossary: ['WhisperX', 'PyAnnote', 'Envoy Proxy'],
  executiveSummary:
    'The platform team reviewed latency metrics and approved the gateway cutover while flagging a Redis budget variance.',
  transcript: [
    {
      id: 'seg-1',
      speaker: 'Sana Zahir',
      startTimeSec: 0,
      endTimeSec: 28,
      text: 'Welcome everyone. Let us review our gateway migration latency metrics.',
    },
    {
      id: 'seg-2',
      speaker: 'Omar Farooq',
      startTimeSec: 28,
      endTimeSec: 64,
      text: 'Slide S1 shows our Envoy Proxy routing layer and gRPC health checks.',
    },
    {
      id: 'seg-3',
      speaker: 'David Chen',
      startTimeSec: 64,
      endTimeSec: 98,
      text: 'We need an extra $14,500 per month for the Redis cluster replication.',
    },
    {
      id: 'seg-4',
      speaker: 'Elena Rostova',
      startTimeSec: 98,
      endTimeSec: 150,
      text: 'Agreed, let us cut over 100% of production traffic by November 15.',
    },
  ],
  visualSlides: [
    {
      slideId: 'S1',
      timestampSec: 18,
      title: 'S1: Envoy Gateway Topology',
      extractedText: 'REST v1 -> Envoy Proxy -> gRPC Microservices',
      visualInsight: 'Architecture diagram of the zero-downtime cutover.',
    },
    {
      slideId: 'S2',
      timestampSec: 72,
      title: 'S2: p99 Latency Benchmark',
      extractedText: 'REST p99: 410ms | gRPC p99: 68ms',
      visualInsight: 'Bar chart showing an 83% latency reduction.',
    },
  ],
  decisions: [
    {
      id: 'dec-1',
      statement:
        'Cut over 100% of production API traffic to the Envoy + gRPC Gateway by November 15.',
      timestampSec: 104,
      slideRef: 'S1',
      confidence: 0.94,
      needsReview: false,
      conflictAlert: null,
    },
    {
      id: 'dec-2',
      statement:
        'Expand the Redis Cluster infrastructure budget by $14,500/month during cutover.',
      timestampSec: 132,
      slideRef: 'S2',
      confidence: 0.89,
      needsReview: false,
      conflictAlert: {
        previousMeetingTitle: 'Q2 Infrastructure Freeze Review',
        previousDate: '2026-08-22',
        reason: 'Contradicts Q2 directive capping net-new caching spend at $0.',
        severity: 'high',
      },
    },
  ],
  actionItems: [
    {
      id: 'act-1',
      task: 'Configure Envoy Proxy canary routing rules for 10% staging traffic.',
      assignee: 'Omar Farooq',
      deadline: '2026-10-24',
      timestampSec: 162,
      confidence: 0.95,
      approved: true,
    },
    {
      id: 'act-2',
      task: 'Publish backwards-compatible protobuf schema checklist.',
      assignee: 'Sana Zahir',
      deadline: '2026-10-28',
      timestampSec: 65,
      confidence: 0.92,
      approved: true,
    },
    {
      id: 'act-3',
      task: 'Submit FinOps variance memo for Redis expansion.',
      assignee: 'David Chen',
      deadline: '2026-10-21',
      timestampSec: 138,
      confidence: 0.88,
      approved: false,
    },
  ],
  openQuestions: [
    'Do enterprise contracts mandate a 30-day deprecation window?',
    'Will the CFO approve the Redis budget exception before October 24?',
  ],
};

test('formatTimestamp formats seconds into MM:SS accurately', () => {
  assert.equal(formatTimestamp(0), '00:00');
  assert.equal(formatTimestamp(52), '00:52');
  assert.equal(formatTimestamp(104), '01:44');
  assert.equal(formatTimestamp(215), '03:35');
});

test('getConfidenceBadgeInfo distinguishes high (>= 0.75) and low (< 0.75) confidence', () => {
  const high = getConfidenceBadgeInfo(0.94);
  assert.equal(high.isHigh, true);
  assert.equal(high.percentageText, '94%');
  assert.equal(high.label, 'Verified');

  const threshold = getConfidenceBadgeInfo(0.75);
  assert.equal(threshold.isHigh, true);

  const low = getConfidenceBadgeInfo(0.68);
  assert.equal(low.isHigh, false);
  assert.equal(low.percentageText, '68%');
  assert.equal(low.label, 'Needs Review');
});

test('parseGlossaryTerms splits comma-separated terms and deduplicates case-insensitively', () => {
  const existing = ['WhisperX', 'PyAnnote'];
  const updated = parseGlossaryTerms(
    'Q3 Migration, Sana Zahir, whisperx,  Envoy Proxy ',
    existing
  );
  assert.deepEqual(updated, [
    'WhisperX',
    'PyAnnote',
    'Q3 Migration',
    'Sana Zahir',
    'Envoy Proxy',
  ]);
});

test('findActiveTranscriptSegment matches transcript segment by timestamp range', () => {
  const seg1 = findActiveTranscriptSegment(TEST_MEETING_FIXTURE.transcript, 12);
  assert.equal(seg1?.id, 'seg-1');

  const seg4 = findActiveTranscriptSegment(TEST_MEETING_FIXTURE.transcript, 104);
  assert.equal(seg4?.id, 'seg-4');
});

test('cleanFilenameToTitle strips extension and normalizes separators', () => {
  assert.equal(
    cleanFilenameToTitle('Q3_API_Migration-Review.mp4'),
    'Q3 API Migration Review'
  );
});

test('createRecordedMeetingRecord creates an unanalyzed status=recorded record with local media metadata', () => {
  const rec = createRecordedMeetingRecord({
    title: 'Design Crit Session',
    durationSec: 185,
    mediaMimeType: 'video/webm',
    domainGlossary: ['Figma', 'Design Tokens'],
  });
  assert.equal(rec.status, 'recorded');
  assert.equal(rec.hasLocalRecording, true);
  assert.equal(rec.mediaMimeType, 'video/webm');
  assert.equal(rec.durationSec, 185);
  assert.equal(rec.decisions.length, 0);
  assert.equal(rec.transcript.length, 0);
});

test('normalizeMeetingRecord defaults status to analyzed and enforces needsReview for confidence < 0.75', () => {
  const raw = {
    title: '',
    durationSec: 120,
    executiveSummary: 'Test summary',
    decisions: [
      {
        id: 'd1',
        statement: 'Low confidence decision',
        timestampSec: 42,
        confidence: 0.65,
        needsReview: false,
      },
      {
        id: 'd2',
        statement: 'High confidence decision',
        timestampSec: 88,
        confidence: 0.91,
        needsReview: false,
      },
    ],
  };

  const normalized = normalizeMeetingRecord(raw, {
    fallbackTitle: 'Fallback Sprint Sync',
    domainGlossary: ['WhisperX'],
  });

  assert.equal(normalized.title, 'Fallback Sprint Sync');
  assert.equal(normalized.status, 'analyzed');
  assert.equal(normalized.decisions[0].needsReview, true);
  assert.equal(normalized.decisions[0].conflictAlert, null);
  assert.equal(normalized.decisions[1].needsReview, false);
});

test('collectPriorDecisions gathers decisions from analyzed meetings and skips recorded or excluded meetings', () => {
  const recordedMeeting = createRecordedMeetingRecord({
    meetingId: 'mtg-recorded-only',
    title: 'Unanalyzed Recording',
    durationSec: 90,
  });
  const secondAnalyzed: MeetingRecord = {
    ...TEST_MEETING_FIXTURE,
    meetingId: 'mtg-second',
    title: 'Second Sync',
    date: '2026-10-15',
  };
  const collected = collectPriorDecisions(
    [TEST_MEETING_FIXTURE, recordedMeeting, secondAnalyzed],
    'mtg-second'
  );
  assert.equal(collected.length, TEST_MEETING_FIXTURE.decisions.length);
  assert.equal(collected[0].meetingTitle, TEST_MEETING_FIXTURE.title);
});

test('mergeConflictsIntoDecisions attaches conflictAlert to matching decisionId', () => {
  const merged = mergeConflictsIntoDecisions(TEST_MEETING_FIXTURE.decisions, [
    {
      decisionId: 'dec-1',
      previousMeetingTitle: 'Prior Architecture Board',
      previousDate: '2026-09-01',
      reason: 'Reverses earlier decision to stay on REST v1 until Q1.',
      severity: 'high',
    },
  ]);

  assert.equal(
    merged[0].conflictAlert?.previousMeetingTitle,
    'Prior Architecture Board'
  );
  assert.equal(merged[0].conflictAlert?.severity, 'high');
});

test('lib/db.ts v2 functions are SSR-safe in Node environment without window', async () => {
  const all = await getAllMeetings();
  assert.deepEqual(all, []);
  await saveMeeting(TEST_MEETING_FIXTURE);
  const blob = new Blob(['test-media'], { type: 'video/webm' });
  await saveMediaBlob(TEST_MEETING_FIXTURE.meetingId, blob, 'video/webm');
  const loadedBlob = await getMediaBlob(TEST_MEETING_FIXTURE.meetingId);
  assert.equal(loadedBlob, null);
  await deleteMediaBlob(TEST_MEETING_FIXTURE.meetingId);
  await deleteMeeting(TEST_MEETING_FIXTURE.meetingId);
});

test('tokenizeForRetrieval lowercases, removes stop words, and keeps meaningful terms', () => {
  const tokens = tokenizeForRetrieval(
    'Are there any budget or timeline conflicts across my Q3 meetings?'
  );
  assert.ok(tokens.includes('budget'));
  assert.ok(tokens.includes('timeline'));
  assert.ok(tokens.includes('conflicts'));
  assert.ok(tokens.includes('q3'));
  assert.ok(!tokens.includes('are'));
});

test('retrieveMeetingMemory prioritizes conflict decisions and action items based on query intent', () => {
  const conflictResult = retrieveMeetingMemory(
    'Are there any budget or timeline conflicts?',
    [TEST_MEETING_FIXTURE],
    5
  );
  assert.equal(conflictResult.meetingSummaries.length, 1);
  assert.ok(conflictResult.topEvidence.length > 0);
  assert.equal(conflictResult.topEvidence[0].kind, 'decision');
  assert.ok(conflictResult.topEvidence[0].text.includes('[CONFLICT'));

  const actionResult = retrieveMeetingMemory(
    'List all action items, owners, and deadlines.',
    [TEST_MEETING_FIXTURE],
    6
  );
  const topKinds = actionResult.topEvidence.slice(0, 3).map((c) => c.kind);
  assert.ok(
    topKinds.filter((k) => k === 'action').length >= 2,
    'Action item query should surface action chunks at the top'
  );
});

test('normalizeChatCitations clamps timestamps, resolves meetingId by title fallback, and deduplicates', () => {
  const raw = [
    {
      meetingId: 'unknown-id',
      meetingTitle: TEST_MEETING_FIXTURE.title,
      date: '',
      timestampSec: 99999,
      snippet: 'Budget cap approval',
    },
    {
      meetingId: TEST_MEETING_FIXTURE.meetingId,
      meetingTitle: TEST_MEETING_FIXTURE.title,
      date: TEST_MEETING_FIXTURE.date,
      timestampSec: TEST_MEETING_FIXTURE.durationSec,
      snippet: 'Duplicate timestamp should be removed',
    },
    {
      meetingId: TEST_MEETING_FIXTURE.meetingId,
      meetingTitle: TEST_MEETING_FIXTURE.title,
      date: TEST_MEETING_FIXTURE.date,
      timestampSec: -10,
      snippet: 'Negative timestamp clamped to 0',
    },
  ];

  const citations = normalizeChatCitations(raw, [TEST_MEETING_FIXTURE]);
  assert.equal(citations.length, 2);
  assert.equal(citations[0].meetingId, TEST_MEETING_FIXTURE.meetingId);
  assert.equal(citations[0].timestampSec, TEST_MEETING_FIXTURE.durationSec);
  assert.equal(citations[1].timestampSec, 0);
});

test('buildMarkdownReport generates complete MoM markdown with decisions, conflicts, and table', () => {
  const md = buildMarkdownReport(TEST_MEETING_FIXTURE);
  assert.ok(md.includes(`# ${TEST_MEETING_FIXTURE.title}`));
  assert.ok(md.includes('## Executive Summary'));
  assert.ok(md.includes('## Key Decisions (2)'));
  assert.ok(md.includes('Conflict Alert (HIGH)'));
  assert.ok(md.includes('| Status | Task | Assignee | Deadline | Timestamp |'));
  assert.equal(
    slugifyFilename('Platform Architecture & Budget Sync'),
    'platform-architecture-budget-sync'
  );
});

test('parseDeadlineToIcsDates parses ISO dates and falls back to tomorrow for non-standard strings', () => {
  const ref = new Date(Date.UTC(2026, 9, 14));
  const exact = parseDeadlineToIcsDates('2026-10-24', ref);
  assert.deepEqual(exact, { dtStart: '20261024', dtEnd: '20261025' });

  const fallback = parseDeadlineToIcsDates('Next Friday TBD', ref);
  assert.deepEqual(fallback, { dtStart: '20261015', dtEnd: '20261016' });
});

test('buildActionItemsIcs produces valid RFC 5545 VCALENDAR and prioritizes approved items', () => {
  const ref = new Date(Date.UTC(2026, 9, 14));
  const ics = buildActionItemsIcs(TEST_MEETING_FIXTURE, ref);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  const eventCount = (ics.match(/BEGIN:VEVENT/g) || []).length;
  assert.equal(eventCount, 2);
});

test('buildPrintHtmlDocument escapes HTML/script characters safely', () => {
  const unsafeMeeting = {
    ...TEST_MEETING_FIXTURE,
    title: 'Security <script>alert(1)</script> Review',
  };
  const html = buildPrintHtmlDocument(unsafeMeeting);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('formatForSlackOrJira produces concise pasteable summary', () => {
  const summary = formatForSlackOrJira(TEST_MEETING_FIXTURE);
  assert.ok(summary.includes(`*${TEST_MEETING_FIXTURE.title}*`));
  assert.ok(summary.includes('*Key Decisions (2)*'));
  assert.ok(summary.includes('Approved Action Items (2)'));
});

test('validateWebhookUrlFormat blocks loopback/private/metadata URLs and allows public HTTPS webhooks', () => {
  assert.equal(validateWebhookUrlFormat('').valid, false);
  assert.equal(validateWebhookUrlFormat('http://localhost:3000/hook').valid, false);
  assert.equal(
    validateWebhookUrlFormat('http://169.254.169.254/latest/meta-data').valid,
    false
  );
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);

  const ok = validateWebhookUrlFormat(
    'https://hooks.slack.com/services/T00000/B00000/XXXXXXXX'
  );
  assert.equal(ok.valid, true);

  const payload = buildWebhookPayload({
    meetingTitle: TEST_MEETING_FIXTURE.title,
    meetingDate: TEST_MEETING_FIXTURE.date,
    decisions: TEST_MEETING_FIXTURE.decisions,
    actionItems: TEST_MEETING_FIXTURE.actionItems.slice(0, 2),
  });
  assert.ok(payload.text.includes(TEST_MEETING_FIXTURE.title));
  assert.equal(payload.metadata.actionItems.length, 2);
});

test('generateRoomCode, normalizeRoomCode, and getParticipantInitials format room & user metadata cleanly', () => {
  const code = generateRoomCode(42);
  assert.match(code, /^cnd-\d{3}-[a-z]{3}$/);
  assert.equal(normalizeRoomCode('  CND-492-XKP!! '), 'cnd-492-xkp');
  assert.equal(getParticipantInitials('Sana Zahir'), 'SZ');
  assert.equal(getParticipantInitials('Host'), 'HO');
  assert.equal(getParticipantInitials(''), 'HO');
});

test('signalingStore registers peers, queues and drains SDP/ICE signals, and updates status flags', () => {
  getSignalingRoomsMap().clear();
  const t0 = 1_700_000_000_000;

  const joinedA = joinSignalingRoom({
    roomId: 'cnd-111-aaa',
    peerId: 'peer-a',
    name: 'Sana Zahir',
    isMuted: false,
    isCameraOff: true,
    isScreenSharing: false,
    nowMs: t0,
  });
  assert.equal(joinedA.peers.length, 1);

  const joinedB = joinSignalingRoom({
    roomId: 'cnd-111-aaa',
    peerId: 'peer-b',
    name: 'Omar Farooq',
    isMuted: true,
    isCameraOff: true,
    isScreenSharing: false,
    nowMs: t0 + 100,
  });
  assert.equal(joinedB.peers.length, 2);

  // Enqueue offer from peer-a to peer-b
  const delivered = enqueuePeerSignal({
    roomId: 'cnd-111-aaa',
    from: 'peer-a',
    to: 'peer-b',
    type: 'offer',
    payload: { type: 'offer', sdp: 'v=0...' },
    nowMs: t0 + 200,
  });
  assert.equal(delivered, true);

  // Poll peer-b -> receives signal once and drains inbox
  const poll1 = pollSignalingRoom({
    roomId: 'cnd-111-aaa',
    peerId: 'peer-b',
    nowMs: t0 + 300,
  });
  assert.equal(poll1.signals.length, 1);
  assert.equal(poll1.signals[0].from, 'peer-a');
  assert.equal(poll1.signals[0].type, 'offer');

  const poll2 = pollSignalingRoom({
    roomId: 'cnd-111-aaa',
    peerId: 'peer-b',
    nowMs: t0 + 400,
  });
  assert.equal(poll2.signals.length, 0);

  // Update status (screen sharing ON)
  const updated = updatePeerRoomStatus({
    roomId: 'cnd-111-aaa',
    peerId: 'peer-b',
    isScreenSharing: true,
    nowMs: t0 + 500,
  });
  assert.equal(updated?.isScreenSharing, true);
});

test('signalingStore appends idempotent chat messages capped at 200 and prunes stale peers after 15s and empty rooms after 10m', () => {
  getSignalingRoomsMap().clear();
  const t0 = 1_700_000_000_000;

  joinSignalingRoom({
    roomId: 'cnd-222-bbb',
    peerId: 'peer-1',
    name: 'Alice',
    nowMs: t0,
  });
  joinSignalingRoom({
    roomId: 'cnd-222-bbb',
    peerId: 'peer-2',
    name: 'Bob',
    nowMs: t0,
  });

  // Idempotent chat append
  const m1 = appendRoomChatMessage({
    roomId: 'cnd-222-bbb',
    id: 'msg-fixed-1',
    senderId: 'peer-1',
    senderName: 'Alice',
    text: 'Hello room!',
    nowMs: t0 + 50,
  });
  const m1Dup = appendRoomChatMessage({
    roomId: 'cnd-222-bbb',
    id: 'msg-fixed-1',
    senderId: 'peer-1',
    senderName: 'Alice',
    text: 'Hello room!',
    nowMs: t0 + 60,
  });
  assert.equal(m1?.id, m1Dup?.id);

  // Append 205 messages to verify 200 cap
  for (let i = 0; i < 205; i++) {
    appendRoomChatMessage({
      roomId: 'cnd-222-bbb',
      id: `msg-bulk-${i}`,
      senderId: 'peer-1',
      senderName: 'Alice',
      text: `Message ${i}`,
      nowMs: t0 + 100 + i,
    });
  }

  const pollChat = pollSignalingRoom({
    roomId: 'cnd-222-bbb',
    peerId: 'peer-1',
    nowMs: t0 + 1000,
  });
  assert.equal(pollChat.totalMessageCount, 200);

  // peer-1 refreshed lastSeen at t0 + 1000; peer-2 is still at t0.
  // At t0 + 15_500, peer-2 (> 15s old) is pruned while peer-1 remains active!
  const pollAfter15s = pollSignalingRoom({
    roomId: 'cnd-222-bbb',
    peerId: 'peer-1',
    nowMs: t0 + 15_500,
  });
  assert.equal(pollAfter15s.peers.length, 1);
  assert.equal(pollAfter15s.peers[0].peerId, 'peer-1');

  // Leave room explicitly
  leaveSignalingRoom({
    roomId: 'cnd-222-bbb',
    peerId: 'peer-1',
    nowMs: t0 + 16_000,
  });
  assert.equal(
    getSignalingRoomsMap().get('cnd-222-bbb')?.peers.size,
    0
  );

  // Empty room is deleted after 10 minutes (600_000 ms) of inactivity
  pruneStalePeersAndRooms(t0 + 16_000 + 600_001);
  assert.equal(getSignalingRoomsMap().has('cnd-222-bbb'), false);
});

test('chunkStorage validates uploadId against path traversal and reassembles chunks in exact order', async () => {
  assert.equal(isValidUploadId('../etc/passwd'), false);
  assert.equal(isValidUploadId('short'), false);
  assert.equal(isValidUploadId('valid_upload-12345678'), true);
  assert.throws(() => resolveUploadDir('../../escape'));

  const uploadId = `test_chunk_${Date.now()}`;
  const part0 = Buffer.from('CONCLUDE_PART_0_');
  const part1 = Buffer.from('CONCLUDE_PART_1_');
  const part2 = Buffer.from('END');

  try {
    await writeUploadChunk({ uploadId, chunkIndex: 0, totalChunks: 3, data: part0 });
    await writeUploadChunk({ uploadId, chunkIndex: 1, totalChunks: 3, data: part1 });
    await writeUploadChunk({ uploadId, chunkIndex: 2, totalChunks: 3, data: part2 });

    const { assembledPath, totalBytes, uploadDir } = await assembleUploadedChunks({
      uploadId,
      totalChunks: 3,
      fileName: 'sprint-review.webm',
      mimeType: 'video/webm',
    });

    const content = await fs.promises.readFile(assembledPath, 'utf8');
    assert.equal(content, 'CONCLUDE_PART_0_CONCLUDE_PART_1_END');
    assert.equal(totalBytes, part0.byteLength + part1.byteLength + part2.byteLength);
    await fs.promises.rm(uploadDir, { recursive: true, force: true });
  } catch (err) {
    const dir = resolveUploadDir(uploadId);
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
});

test('planUploadStrategy switches from direct to 2 MB chunked mode above 3.5 MB', () => {
  const small = planUploadStrategy(2 * 1024 * 1024);
  assert.deepEqual(small, { mode: 'direct', totalChunks: 1 });

  const boundary = planUploadStrategy(DIRECT_UPLOAD_LIMIT_BYTES);
  assert.deepEqual(boundary, { mode: 'direct', totalChunks: 1 });

  const large = planUploadStrategy(9 * 1024 * 1024);
  assert.equal(large.mode, 'chunked');
  assert.equal(large.totalChunks, Math.ceil((9 * 1024 * 1024) / CHUNK_SIZE_BYTES));
});


