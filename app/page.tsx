'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Calendar,
  Clock,
  ShieldAlert,
  FileText,
  Video,
  Check,
  Volume2,
  RefreshCw,
  Pencil,
  Share2,
  Download,
  Sparkles,
  Tag,
  ChevronDown,
  ChevronUp,
  Plus,
  X,
  Loader2,
  RotateCcw,
  Radio,
  Layers,
  UploadCloud,
} from 'lucide-react';
import Navbar from '@/components/Navbar';
import UploadPanel from '@/components/UploadPanel';
import MeetingLobby from '@/components/MeetingLobby';
import LiveMeetingRoom from '@/components/LiveMeetingRoom';
import MemoryChat from '@/components/MemoryChat';
import ExportModal from '@/components/ExportModal';
import SyncVideoPlayer, { SyncVideoPlayerHandle } from '@/components/SyncVideoPlayer';
import { StopRecorderResult } from '@/hooks/useMeetingRecorder';
import {
  MeetingRecord,
  MeetingSessionConfig,
  WorkspaceViewMode,
  VisualSlide,
  DetectedConflictItem,
  ChatTurn,
  formatTimestamp,
  getConfidenceBadgeInfo,
  findActiveTranscriptSegment,
  collectPriorDecisions,
  mergeConflictsIntoDecisions,
  parseGlossaryTerms,
  createRecordedMeetingRecord,
  normalizeRoomCode,
} from '@/lib/types';
import {
  getAllMeetings,
  saveMeeting,
  deleteMeeting,
  saveMediaBlob,
  getMediaBlob,
} from '@/lib/db';
import { slugifyFilename } from '@/lib/exporters';
import { analyzeMeetingMedia } from '@/lib/analyzeClient';

type WorkspacePrimaryTab = 'notes' | 'media';

const ON_DEMAND_STAGES = [
  'Loading saved recording from local storage...',
  'Analyzing audio & slides with Gemini...',
  'Extracting verifiable decisions & action items...',
  'Checking against past meetings for decision conflicts...',
];

function getExtensionFromMime(mimeType?: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('mp4')) return 'mp4';
  if (lower.includes('mkv') || lower.includes('matroska')) return 'mkv';
  if (lower.includes('mp3') || lower.includes('mpeg')) return 'mp3';
  if (lower.includes('wav')) return 'wav';
  return 'webm';
}

export default function ConcludeWorkspacePage() {
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [isDbLoaded, setIsDbLoaded] = useState<boolean>(false);
  const [activeMeetingId, setActiveMeetingId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceViewMode>('workspace');
  const [workspaceTab, setWorkspaceTab] = useState<WorkspacePrimaryTab>('notes');

  // Map meetingId -> Blob (populated from session uploads/recordings AND lazily loaded from IndexedDB mediaBlobs)
  const [meetingBlobs, setMeetingBlobs] = useState<Record<string, Blob>>({});
  const [recordingMeetingIds, setRecordingMeetingIds] = useState<string[]>([]);
  const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null);
  const [newMeetingGlossary, setNewMeetingGlossary] = useState<string[]>([]);

  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [showMiniPlayer, setShowMiniPlayer] = useState<boolean>(false);
  const [activeSlideId, setActiveSlideId] = useState<string | null>(null);

  const [isCheckingConflicts, setIsCheckingConflicts] = useState<boolean>(false);
  const [conflictStatusMessage, setConflictStatusMessage] = useState<string | null>(null);
  const [memoryMessages, setMemoryMessages] = useState<ChatTurn[]>([]);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const [editActionDraft, setEditActionDraft] = useState<{
    task: string;
    assignee: string;
    deadline: string;
  }>({ task: '', assignee: '', deadline: '' });

  // On-Demand Analysis state for status === 'recorded' meetings
  const [showRecordedGlossary, setShowRecordedGlossary] = useState<boolean>(false);
  const [recordedGlossaryInput, setRecordedGlossaryInput] = useState<string>('');
  const [isAnalyzingRecorded, setIsAnalyzingRecorded] = useState<boolean>(false);
  const [onDemandStageIndex, setOnDemandStageIndex] = useState<number>(0);
  const [onDemandProgressText, setOnDemandProgressText] = useState<string>(
    ON_DEMAND_STAGES[0]
  );
  const [onDemandProgressPercent, setOnDemandProgressPercent] =
    useState<number>(15);
  const [onDemandError, setOnDemandError] = useState<string | null>(null);

  // Live Meeting Lobby & Active Room Session state
  const [initialRoomCodeFromUrl, setInitialRoomCodeFromUrl] = useState<
    string | null
  >(null);
  const [activeLiveSession, setActiveLiveSession] =
    useState<MeetingSessionConfig | null>(null);

  const playerRef = useRef<SyncVideoPlayerHandle | null>(null);

  // Load persisted meetings from IndexedDB on initial mount & check ?room=<code> query param
  useEffect(() => {
    let mounted = true;
    const rawSearch =
      typeof window !== 'undefined' ? window.location.search : '';
    const roomParam = new URLSearchParams(rawSearch).get('room');
    const normalizedRoom = roomParam ? normalizeRoomCode(roomParam) : '';

    getAllMeetings()
      .then((saved) => {
        if (!mounted) return;
        setMeetings(saved);
        if (saved.length > 0) {
          setActiveMeetingId(saved[0].meetingId);
          setActiveSlideId(saved[0].visualSlides[0]?.slideId || null);
        }
        if (normalizedRoom) {
          setInitialRoomCodeFromUrl(normalizedRoom);
          setActiveView('lobby');
        }
        setIsDbLoaded(true);
      })
      .catch(() => {
        if (mounted) {
          if (normalizedRoom) {
            setInitialRoomCodeFromUrl(normalizedRoom);
            setActiveView('lobby');
          }
          setIsDbLoaded(true);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  const meeting = useMemo(
    () =>
      meetings.find((m) => m.meetingId === activeMeetingId) ||
      meetings[0] ||
      null,
    [meetings, activeMeetingId]
  );

  // Automatically load the persisted mediaBlob from IndexedDB whenever an active meeting is selected
  useEffect(() => {
    if (!meeting) return;
    const targetId = meeting.meetingId;
    if (meetingBlobs[targetId]) return;

    let mounted = true;
    getMediaBlob(targetId)
      .then((blob) => {
        if (!mounted || !blob) return;
        setMeetingBlobs((prev) => {
          if (prev[targetId]) return prev;
          return { ...prev, [targetId]: blob };
        });
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, [meeting, meetingBlobs]);

  const activeBlob = meeting ? meetingBlobs[meeting.meetingId] || null : null;

  // Create & revoke object URL cleanly for the active meeting's media blob
  const mediaObjectUrl = useMemo(() => {
    if (!activeBlob || typeof URL === 'undefined') return null;
    return URL.createObjectURL(activeBlob);
  }, [activeBlob]);

  useEffect(() => {
    return () => {
      if (mediaObjectUrl) {
        URL.revokeObjectURL(mediaObjectUrl);
      }
    };
  }, [mediaObjectUrl]);

  const handleSelectMeeting = (meetingId: string) => {
    const target = meetings.find((m) => m.meetingId === meetingId);
    setActiveMeetingId(meetingId);
    setActiveView('workspace');
    setCurrentTimeSec(0);
    setShowMiniPlayer(false);
    setConflictStatusMessage(null);
    setEditingActionId(null);
    setOnDemandError(null);
    setActiveSlideId(target?.visualSlides[0]?.slideId || null);
  };

  const handleDeleteMeeting = async (meetingId: string) => {
    await deleteMeeting(meetingId);
    setMeetingBlobs((prev) => {
      const next = { ...prev };
      delete next[meetingId];
      return next;
    });

    const remaining = meetings.filter((m) => m.meetingId !== meetingId);
    setMeetings(remaining);

    if (activeMeetingId === meetingId) {
      const nextActive = remaining[0] || null;
      setActiveMeetingId(nextActive ? nextActive.meetingId : null);
      setCurrentTimeSec(0);
      setShowMiniPlayer(false);
      setActiveSlideId(nextActive?.visualSlides[0]?.slideId || null);
    }
  };

  const handleStartJoinMeetingClick = () => {
    setConflictStatusMessage(null);
    setOnDemandError(null);
    setActiveView('lobby');
  };

  const handleUploadRecordingClick = () => {
    setPendingUploadFile(null);
    setConflictStatusMessage(null);
    setOnDemandError(null);
    setActiveView('upload');
  };

  const handleAskMemoryClick = () => {
    setConflictStatusMessage(null);
    setOnDemandError(null);
    setActiveView('memory');
  };

  const handleJoinLiveMeeting = (config: MeetingSessionConfig) => {
    setActiveLiveSession(config);
    setActiveView('live');
  };

  const handleEndLiveMeeting = async (
    recordingResult: StopRecorderResult | null
  ) => {
    const currentSession = activeLiveSession;
    setActiveLiveSession(null);

    if (
      currentSession &&
      recordingResult &&
      recordingResult.blob &&
      recordingResult.blob.size > 0
    ) {
      const uniqueId = `mtg-${Date.now()}`;
      const mimeType =
        recordingResult.mimeType ||
        recordingResult.blob.type ||
        'video/webm';

      const recordedRecord = createRecordedMeetingRecord({
        meetingId: uniqueId,
        title: currentSession.meetingTitle,
        durationSec: Math.max(1, recordingResult.durationSec),
        mediaMimeType: mimeType,
        domainGlossary: newMeetingGlossary,
      });

      await saveMediaBlob(uniqueId, recordingResult.blob, mimeType);
      await saveMeeting(recordedRecord);

      setMeetingBlobs((prev) => ({
        ...prev,
        [uniqueId]: recordingResult.blob,
      }));
      setMeetings((prev) => [recordedRecord, ...prev]);
      setRecordingMeetingIds((prev) => [...prev, uniqueId]);
      setActiveMeetingId(uniqueId);
      setCurrentTimeSec(0);
      setShowMiniPlayer(false);
      setConflictStatusMessage(null);
      setOnDemandError(null);
      setActiveSlideId(null);
      setWorkspaceTab('notes');
      setActiveView('workspace');
      return;
    }

    setActiveView('workspace');
  };

  const handleNavigateToCitation = (targetMeetingId: string, timestampSec: number) => {
    const target =
      meetings.find((m) => m.meetingId === targetMeetingId) || meeting;
    if (!target) return;

    const clampedSec = Math.max(
      0,
      Math.min(target.durationSec, Math.floor(timestampSec))
    );

    setActiveMeetingId(target.meetingId);
    setActiveView('workspace');
    setWorkspaceTab('notes');
    setShowMiniPlayer(true);
    setCurrentTimeSec(clampedSec);
    setConflictStatusMessage(null);

    const matchingSlide =
      [...target.visualSlides]
        .reverse()
        .find((s) => clampedSec >= s.timestampSec) || target.visualSlides[0];
    setActiveSlideId(matchingSlide?.slideId || null);

    setTimeout(() => {
      playerRef.current?.seekTo(clampedSec);
    }, 50);
  };

  const handleSeekTo = (seconds: number, slideRefId?: string) => {
    if (!meeting) return;
    setCurrentTimeSec(seconds);
    if (workspaceTab === 'notes') {
      setShowMiniPlayer(true);
    }
    if (slideRefId) {
      setActiveSlideId(slideRefId);
    } else {
      const matchingSlide = [...meeting.visualSlides]
        .reverse()
        .find((s) => seconds >= s.timestampSec);
      if (matchingSlide) {
        setActiveSlideId(matchingSlide.slideId);
      }
    }
    setTimeout(() => {
      playerRef.current?.seekTo(seconds);
    }, 20);
  };

  const handleSelectSlide = (slide: VisualSlide) => {
    setActiveSlideId(slide.slideId);
  };

  const handleToggleActionApproval = (actionId: string) => {
    if (!meeting) return;
    let updatedMeetingToSave: MeetingRecord | null = null;

    setMeetings((prev) =>
      prev.map((m) => {
        if (m.meetingId !== meeting.meetingId) return m;
        const updated: MeetingRecord = {
          ...m,
          actionItems: m.actionItems.map((item) =>
            item.id === actionId ? { ...item, approved: !item.approved } : item
          ),
        };
        updatedMeetingToSave = updated;
        return updated;
      })
    );

    if (updatedMeetingToSave) {
      void saveMeeting(updatedMeetingToSave);
    }
  };

  const handleStartEditAction = (action: {
    id: string;
    task: string;
    assignee: string;
    deadline: string;
  }) => {
    setEditingActionId(action.id);
    setEditActionDraft({
      task: action.task,
      assignee: action.assignee,
      deadline: action.deadline,
    });
  };

  const handleCancelEditAction = () => {
    setEditingActionId(null);
  };

  const handleSaveEditAction = (actionId: string) => {
    if (!meeting) return;
    const trimmedTask = editActionDraft.task.trim();
    const trimmedAssignee = editActionDraft.assignee.trim();
    const trimmedDeadline = editActionDraft.deadline.trim();
    if (!trimmedTask) return;

    let updatedMeetingToSave: MeetingRecord | null = null;
    setMeetings((prev) =>
      prev.map((m) => {
        if (m.meetingId !== meeting.meetingId) return m;
        const updated: MeetingRecord = {
          ...m,
          actionItems: m.actionItems.map((item) =>
            item.id === actionId
              ? {
                  ...item,
                  task: trimmedTask,
                  assignee: trimmedAssignee || item.assignee,
                  deadline: trimmedDeadline || item.deadline,
                }
              : item
          ),
        };
        updatedMeetingToSave = updated;
        return updated;
      })
    );

    if (updatedMeetingToSave) {
      void saveMeeting(updatedMeetingToSave);
    }
    setEditingActionId(null);
  };

  const handleUpdateActiveMeetingGlossary = (newTerms: string[]) => {
    if (!meeting) return;
    let updatedMeetingToSave: MeetingRecord | null = null;
    setMeetings((prev) =>
      prev.map((m) => {
        if (m.meetingId !== meeting.meetingId) return m;
        const updated = { ...m, domainGlossary: newTerms };
        updatedMeetingToSave = updated;
        return updated;
      })
    );
    if (updatedMeetingToSave) {
      void saveMeeting(updatedMeetingToSave);
    }
  };

  const handleDownloadRecording = () => {
    if (!meeting || !mediaObjectUrl || typeof document === 'undefined') return;
    const ext = getExtensionFromMime(
      meeting.mediaMimeType || activeBlob?.type
    );
    const filename = `${slugifyFilename(meeting.title)}.${ext}`;
    const anchor = document.createElement('a');
    anchor.href = mediaObjectUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const handleAnalyzeRecordedMeeting = async () => {
    if (!meeting || isAnalyzingRecorded) return;
    setOnDemandError(null);

    let blobToAnalyze: Blob | null = activeBlob;
    if (!blobToAnalyze) {
      blobToAnalyze = await getMediaBlob(meeting.meetingId);
    }

    if (!blobToAnalyze) {
      setOnDemandError(
        'Could not locate the media recording in browser storage. Please upload the file again.'
      );
      return;
    }

    setIsAnalyzingRecorded(true);
    setOnDemandStageIndex(0);
    setOnDemandProgressText('Loading saved recording from local storage...');
    setOnDemandProgressPercent(10);

    try {
      const mimeType =
        meeting.mediaMimeType || blobToAnalyze.type || 'video/webm';
      const ext = getExtensionFromMime(mimeType);
      const fileForApi =
        blobToAnalyze instanceof File
          ? blobToAnalyze
          : new File(
              [blobToAnalyze],
              `${slugifyFilename(meeting.title)}.${ext}`,
              { type: mimeType }
            );

      const payload = await analyzeMeetingMedia({
        file: fileForApi,
        glossary: meeting.domainGlossary,
        meetingTitle: meeting.title,
        onProgress: (statusText, pct) => {
          setOnDemandProgressText(statusText);
          if (typeof pct === 'number') {
            setOnDemandProgressPercent(pct);
          }
          setOnDemandStageIndex(1);
        },
      });

      let analyzedRecord: MeetingRecord = {
        ...payload,
        meetingId: meeting.meetingId, // Keep exact meetingId so IndexedDB mediaBlob stays linked
        title:
          payload?.title && String(payload.title).trim().length > 0
            ? String(payload.title).trim()
            : meeting.title,
        date: meeting.date,
        status: 'analyzed',
        mediaMimeType: mimeType,
        hasLocalRecording: true,
        domainGlossary: meeting.domainGlossary,
      };

      // Stage 4: Cross-Meeting Contradiction Check against other analyzed meetings
      setOnDemandStageIndex(3);
      setOnDemandProgressText(
        'Checking against past meetings for decision conflicts...'
      );
      setOnDemandProgressPercent(92);
      const priorDecisions = collectPriorDecisions(meetings, meeting.meetingId);
      if (analyzedRecord.decisions.length > 0 && priorDecisions.length > 0) {
        try {
          const conflictRes = await fetch('/api/check-conflicts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              newDecisions: analyzedRecord.decisions,
              priorDecisions,
            }),
          });
          const conflictType = conflictRes.headers.get('content-type') || '';
          if (conflictRes.ok && conflictType.includes('application/json')) {
            const conflictData = (await conflictRes.json()) as {
              conflicts?: DetectedConflictItem[];
            };
            if (
              Array.isArray(conflictData.conflicts) &&
              conflictData.conflicts.length > 0
            ) {
              analyzedRecord = {
                ...analyzedRecord,
                decisions: mergeConflictsIntoDecisions(
                  analyzedRecord.decisions,
                  conflictData.conflicts
                ),
              };
            }
          }
        } catch {
          // Non-fatal
        }
      }

      setOnDemandProgressPercent(100);
      await saveMeeting(analyzedRecord);
      setMeetings((prev) =>
        prev.map((m) => (m.meetingId === meeting.meetingId ? analyzedRecord : m))
      );
      setActiveSlideId(analyzedRecord.visualSlides[0]?.slideId || null);
      setWorkspaceTab('notes');
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to analyze meeting recording. Please try again.';
      setOnDemandError(msg);
    } finally {
      setIsAnalyzingRecorded(false);
    }
  };

  const handleManualCheckConflicts = async () => {
    if (!meeting || isCheckingConflicts || meeting.decisions.length === 0) return;
    setIsCheckingConflicts(true);
    setConflictStatusMessage(null);

    try {
      const priorDecisions = collectPriorDecisions(meetings, meeting.meetingId);
      if (priorDecisions.length === 0) {
        setConflictStatusMessage(
          'No other analyzed meetings in history to compare against yet.'
        );
        return;
      }

      const res = await fetch('/api/check-conflicts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newDecisions: meeting.decisions,
          priorDecisions,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(`HTTP ${res.status}: Failed to check conflicts.`);
      }

      const data = (await res.json()) as {
        conflicts?: DetectedConflictItem[];
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'Could not complete conflict check.');
      }

      const detected = Array.isArray(data.conflicts) ? data.conflicts : [];
      if (detected.length > 0) {
        const updatedRecord: MeetingRecord = {
          ...meeting,
          decisions: mergeConflictsIntoDecisions(meeting.decisions, detected),
        };
        setMeetings((prev) =>
          prev.map((m) => (m.meetingId === meeting.meetingId ? updatedRecord : m))
        );
        await saveMeeting(updatedRecord);
        setConflictStatusMessage(
          `Found ${detected.length} contradiction${detected.length > 1 ? 's' : ''} against past meetings.`
        );
      } else {
        setConflictStatusMessage('Audit complete · 0 new contradictions found.');
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Conflict audit encountered an error.';
      setConflictStatusMessage(msg);
    } finally {
      setIsCheckingConflicts(false);
    }
  };

  const activeSegment = meeting
    ? findActiveTranscriptSegment(meeting.transcript, currentTimeSec)
    : undefined;
  const allPriorDecisionsForNewMeeting = useMemo(
    () => collectPriorDecisions(meetings),
    [meetings]
  );

  const persistNewMeetingAndMedia = async (
    incomingRecord: MeetingRecord,
    sourceFile: File,
    isLiveRecording?: boolean
  ) => {
    const uniqueId =
      incomingRecord.meetingId &&
      !meetings.some((m) => m.meetingId === incomingRecord.meetingId)
        ? incomingRecord.meetingId
        : `mtg-${Date.now()}`;

    const mimeType =
      sourceFile.type || incomingRecord.mediaMimeType || 'video/webm';

    const recordWithId: MeetingRecord = {
      ...incomingRecord,
      meetingId: uniqueId,
      mediaMimeType: mimeType,
      hasLocalRecording: true,
    };

    await saveMediaBlob(uniqueId, sourceFile, mimeType);
    await saveMeeting(recordWithId);

    setMeetingBlobs((prev) => ({
      ...prev,
      [uniqueId]: sourceFile,
    }));
    setMeetings((prev) => [recordWithId, ...prev]);

    if (isLiveRecording) {
      setRecordingMeetingIds((prev) => [...prev, uniqueId]);
    }

    setActiveMeetingId(uniqueId);
    setCurrentTimeSec(0);
    setShowMiniPlayer(false);
    setConflictStatusMessage(null);
    setOnDemandError(null);
    setActiveSlideId(recordWithId.visualSlides[0]?.slideId || null);
    setWorkspaceTab('notes');
    setActiveView('workspace');
  };

  // Full-Screen Distraction-Free Live Meeting Room (Hides Sidebar)
  if (activeView === 'live' && activeLiveSession) {
    return (
      <LiveMeetingRoom
        session={activeLiveSession}
        onEndMeeting={handleEndLiveMeeting}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F0F4F9] text-[#1F1F1F]">
      {/* Left Sidebar (borderless against #F0F4F9 shell on desktop, collapsible drawer on mobile) */}
      <Navbar
        meetings={meetings}
        activeMeetingId={meeting?.meetingId || null}
        activeView={activeView}
        onSelectMeeting={handleSelectMeeting}
        onDeleteMeeting={handleDeleteMeeting}
        onStartJoinMeetingClick={handleStartJoinMeetingClick}
        onUploadRecordingClick={handleUploadRecordingClick}
        onAskMemoryClick={handleAskMemoryClick}
        recordingMeetingIds={recordingMeetingIds}
      />

      {/* Framed Main Content Sheet (Google Workspace / Drive M3 framing) */}
      <div className="flex-1 min-w-0 lg:p-2.5 lg:pl-0 flex flex-col">
        <main className="flex-1 min-w-0 bg-white lg:rounded-3xl lg:border lg:border-[#E1E7F0]/80 lg:shadow-[0_1px_3px_rgba(0,0,0,0.03)] overflow-hidden">
          {activeView === 'lobby' ? (
            <MeetingLobby
              initialRoomCodeFromUrl={initialRoomCodeFromUrl}
              onJoinMeeting={handleJoinLiveMeeting}
            />
          ) : activeView === 'upload' ? (
            <UploadPanel
              glossaryTerms={
                meeting ? meeting.domainGlossary : newMeetingGlossary
              }
              onGlossaryChange={(terms) => {
                if (meeting) {
                  handleUpdateActiveMeetingGlossary(terms);
                } else {
                  setNewMeetingGlossary(terms);
                }
              }}
              selectedFile={pendingUploadFile}
              onFileSelect={setPendingUploadFile}
              priorDecisions={allPriorDecisionsForNewMeeting}
              onSaveRecordingOnly={(recordedRecord, sourceFile, isLiveRecording) => {
                void persistNewMeetingAndMedia(
                  recordedRecord,
                  sourceFile,
                  isLiveRecording
                );
              }}
              onAnalyzeSuccess={(analyzedRecord, sourceFile, isLiveRecording) => {
                void persistNewMeetingAndMedia(
                  analyzedRecord,
                  sourceFile,
                  isLiveRecording
                );
              }}
            />
          ) : activeView === 'memory' ? (
            <MemoryChat
              meetings={meetings}
              messages={memoryMessages}
              onMessagesChange={setMemoryMessages}
              onNavigateToCitation={handleNavigateToCitation}
            />
          ) : !meeting ? (
            /* Clean Welcome / Empty Workspace Screen when 0 meetings exist */
            <div className="max-w-2xl mx-auto px-4 sm:px-8 py-20 text-center space-y-6">
              <div className="w-14 h-14 rounded-2xl bg-[#F0F4F9] border border-[#DDE3EA] flex items-center justify-center text-[#0B57D0] mx-auto shadow-2xs">
                <Layers className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1F1F1F] font-display">
                  {isDbLoaded ? 'Welcome to Conclude AI' : 'Loading workspace...'}
                </h1>
                <p className="text-sm sm:text-base text-[#444746] max-w-md mx-auto leading-relaxed">
                  Start a live Google Meet–style session with automatic local recording,
                  or upload an existing video/audio recording for on-demand multimodal AI
                  analysis.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleStartJoinMeetingClick}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl text-xs sm:text-sm font-medium bg-[#C2E7FF] hover:bg-[#B3DDF8] text-[#001D35] shadow-sm hover:shadow-md transition-all cursor-pointer"
                >
                  <Video className="w-4 h-4" />
                  Start / Join Meeting
                </button>
                <button
                  type="button"
                  onClick={handleUploadRecordingClick}
                  className="inline-flex items-center gap-2 px-4 py-3 rounded-full text-xs sm:text-sm font-medium bg-[#F0F4F9] hover:bg-[#D3E3FD] text-[#041E49] transition-colors cursor-pointer"
                >
                  <UploadCloud className="w-4 h-4 text-[#0B57D0]" />
                  Upload Recording
                </button>
                <button
                  type="button"
                  onClick={handleAskMemoryClick}
                  className="inline-flex items-center gap-2 px-4 py-3 rounded-full text-xs sm:text-sm font-medium bg-[#F0F4F9] hover:bg-[#D3E3FD] text-[#041E49] transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-[#4F46E5]" />
                  Ask Memory
                </button>
              </div>
            </div>
          ) : meeting.status === 'recorded' ? (
            /* RECORDED (UNANALYZED) MEETING VIEW — Permanent Player + Download + On-Demand Analysis */
            <div className="max-w-4xl mx-auto px-4 sm:px-8 py-8 space-y-8">
              <header className="border-b border-[#DDE3EA] pb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1F1F1F] font-display">
                      {meeting.title}
                    </h1>
                    <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-medium bg-[#FEF7E0] text-[#B06000]">
                      <Radio className="w-3 h-3 text-[#B06000]" />
                      Recorded
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#5F6368]">
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <Calendar className="w-3.5 h-3.5 text-[#5F6368]" />
                      {meeting.date}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-[#5F6368]" />
                      {formatTimestamp(meeting.durationSec)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 self-start sm:self-auto shrink-0">
                  <button
                    type="button"
                    disabled={!mediaObjectUrl}
                    onClick={handleDownloadRecording}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#F0F4F9] hover:bg-[#D3E3FD] disabled:opacity-50 text-[#041E49] transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#0B57D0]" />
                    Download Recording
                  </button>
                </div>
              </header>

              {/* Saved Recording Media Player */}
              <section className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368]">
                  Saved Meeting Recording
                </h2>
                <div className="border border-[#E1E7F0] rounded-3xl overflow-hidden bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
                  {mediaObjectUrl ? (
                    (meeting.mediaMimeType || activeBlob?.type || '').startsWith(
                      'audio/'
                    ) ? (
                      <div className="p-6 bg-[#F8FAFD] flex flex-col items-center justify-center space-y-4">
                        <audio
                          src={mediaObjectUrl}
                          controls
                          className="w-full max-w-xl"
                        />
                        <p className="text-xs text-[#5F6368]">
                          Audio recording stored locally in your browser IndexedDB.
                        </p>
                      </div>
                    ) : (
                      <div className="aspect-video w-full bg-slate-950 flex items-center justify-center">
                        <video
                          src={mediaObjectUrl}
                          controls
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )
                  ) : (
                    <div className="p-10 text-center text-xs text-[#5F6368] bg-[#F8FAFD]">
                      Loading saved recording from local storage...
                    </div>
                  )}
                </div>
              </section>

              {/* Prominent Calm "Ready to Analyze" M3 Tonal Card */}
              <section className="bg-[#F8FAFD] border border-[#DDE3EA] rounded-3xl p-6 sm:p-8 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B57D0]">
                      <Sparkles className="w-4 h-4 text-[#4F46E5]" />
                      <span>Ready to Analyze</span>
                    </div>
                    <h2 className="text-lg font-bold text-[#1F1F1F] font-display">
                      Generate Verifiable Meeting Notes &amp; Decisions
                    </h2>
                    <p className="text-xs sm:text-sm text-[#444746] leading-relaxed max-w-2xl">
                      Run multimodal AI analysis on this saved recording to extract the
                      speaker transcript, visual slide insights, timestamp-verified
                      decisions, action items, and cross-meeting contradiction alerts.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={isAnalyzingRecorded || !mediaObjectUrl}
                    onClick={() => void handleAnalyzeRecordedMeeting()}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full text-xs sm:text-sm font-semibold bg-gradient-to-r from-[#0B57D0] to-[#4F46E5] hover:from-[#0842A0] hover:to-[#4338CA] disabled:opacity-50 text-white shadow-sm hover:shadow-md transition-all cursor-pointer shrink-0"
                  >
                    {isAnalyzingRecorded ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Analyzing Recording...
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        Analyze Meeting with Conclude AI
                      </>
                    )}
                  </button>
                </div>

                {/* Analysis Progress Indicator */}
                {isAnalyzingRecorded && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="bg-[#D3E3FD]/50 border border-[#D3E3FD] rounded-2xl p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between text-xs font-medium text-[#041E49]">
                      <span className="flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin text-[#0B57D0] shrink-0" />
                        <span>
                          {onDemandProgressText || ON_DEMAND_STAGES[onDemandStageIndex]}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums">
                        {Math.min(100, Math.max(0, onDemandProgressPercent))}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-white rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0B57D0] transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.max(5, onDemandProgressPercent))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Error Banner */}
                {onDemandError && (
                  <div
                    role="alert"
                    className="p-4 rounded-2xl bg-[#FCE8E6]/70 border border-[#F5C2C0] text-[#B3261E] space-y-2.5"
                  >
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="w-4 h-4 text-[#B3261E] shrink-0 mt-0.5" />
                      <p className="text-xs leading-relaxed">{onDemandError}</p>
                    </div>
                    {!isAnalyzingRecorded && (
                      <button
                        type="button"
                        onClick={() => void handleAnalyzeRecordedMeeting()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white hover:bg-[#FCE8E6] text-[#B3261E] border border-[#F5C2C0] transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Try Again
                      </button>
                    )}
                  </div>
                )}

                {/* Optional Collapsible Custom Domain Glossary */}
                <div className="pt-4 border-t border-[#DDE3EA]">
                  <button
                    type="button"
                    onClick={() => setShowRecordedGlossary((prev) => !prev)}
                    className="w-full flex items-center justify-between text-xs font-medium text-[#5F6368] hover:text-[#1F1F1F] transition-colors cursor-pointer py-1"
                  >
                    <span className="flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5 text-[#5F6368]" />
                      Optional: Custom Domain Glossary ({meeting.domainGlossary.length})
                    </span>
                    {showRecordedGlossary ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>

                  {showRecordedGlossary && (
                    <div className="mt-3 pt-3 border-t border-[#DDE3EA] space-y-3">
                      <p className="text-xs text-[#5F6368]">
                        Add domain acronyms, product names, or speaker names before
                        running analysis.
                      </p>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!recordedGlossaryInput.trim()) return;
                          const updated = parseGlossaryTerms(
                            recordedGlossaryInput,
                            meeting.domainGlossary
                          );
                          handleUpdateActiveMeetingGlossary(updated);
                          setRecordedGlossaryInput('');
                        }}
                        className="flex gap-2"
                      >
                        <input
                          type="text"
                          value={recordedGlossaryInput}
                          onChange={(e) => setRecordedGlossaryInput(e.target.value)}
                          placeholder="e.g., Envoy Proxy, FinOps, Sana Zahir"
                          className="flex-1 bg-white border border-[#DDE3EA] focus:border-[#0B57D0] focus:ring-2 focus:ring-[#D3E3FD] focus:outline-hidden rounded-xl px-3.5 py-2 text-xs text-[#1F1F1F] placeholder:text-[#5F6368]"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1 px-4 py-2 rounded-full text-xs font-medium bg-[#F0F4F9] hover:bg-[#D3E3FD] text-[#041E49] transition-colors shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      </form>

                      {meeting.domainGlossary.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {meeting.domainGlossary.map((term) => (
                            <span
                              key={term}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs text-[#444746] bg-white border border-[#DDE3EA]"
                            >
                              <span>{term}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateActiveMeetingGlossary(
                                    meeting.domainGlossary.filter((t) => t !== term)
                                  )
                                }
                                aria-label={`Remove ${term} from glossary`}
                                className="text-[#5F6368] hover:text-[#B3261E] transition-colors cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </div>
          ) : (
            /* ANALYZED MEETING WORKSPACE */
            <div className="max-w-5xl mx-auto px-4 sm:px-8 py-8 space-y-8">
              {/* Clean Workspace Header + Simple M3 Pill 2-Tab Switcher */}
              <header className="border-b border-[#DDE3EA] pb-5 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1F1F1F] font-display">
                        {meeting.title}
                      </h1>
                      <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-medium bg-[#E6F4EA] text-[#137333]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#137333] inline-block" />
                        Analyzed
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#5F6368]">
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                        <Calendar className="w-3.5 h-3.5 text-[#5F6368]" />
                        {meeting.date}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                        <Clock className="w-3.5 h-3.5 text-[#5F6368]" />
                        {formatTimestamp(meeting.durationSec)}
                      </span>
                      {!showMiniPlayer && workspaceTab === 'notes' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => setShowMiniPlayer(true)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#0B57D0] hover:underline cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            Show Audio/Video Player
                          </button>
                        </>
                      )}
                      {mediaObjectUrl && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={handleDownloadRecording}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#444746] hover:text-[#0B57D0] hover:underline cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download Recording
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Right Controls: Check Conflicts + Export & Dispatch + Pill 2-Tab Switcher */}
                  <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto shrink-0">
                    <button
                      type="button"
                      disabled={isCheckingConflicts || meeting.decisions.length === 0}
                      onClick={handleManualCheckConflicts}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-[#F0F4F9] hover:bg-[#D3E3FD] disabled:opacity-50 text-[#041E49] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 text-[#0B57D0] ${
                          isCheckingConflicts ? 'animate-spin' : ''
                        }`}
                      />
                      {isCheckingConflicts ? 'Checking Conflicts...' : 'Check Conflicts'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsExportModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#0B57D0] hover:bg-[#0842A0] text-white shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Export &amp; Dispatch
                    </button>

                    <div
                      role="tablist"
                      aria-label="Meeting workspace views"
                      className="inline-flex items-center p-1 rounded-full bg-[#F0F4F9]"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={workspaceTab === 'notes'}
                        onClick={() => setWorkspaceTab('notes')}
                        className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                          workspaceTab === 'notes'
                            ? 'bg-white text-[#041E49] shadow-2xs'
                            : 'text-[#444746] hover:text-[#1F1F1F]'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Meeting Notes
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={workspaceTab === 'media'}
                        onClick={() => setWorkspaceTab('media')}
                        className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                          workspaceTab === 'media'
                            ? 'bg-white text-[#041E49] shadow-2xs'
                            : 'text-[#444746] hover:text-[#1F1F1F]'
                        }`}
                      >
                        <Video className="w-3.5 h-3.5" />
                        Video, Slides &amp; Transcript
                      </button>
                    </div>
                  </div>
                </div>

                {conflictStatusMessage && (
                  <p
                    role="status"
                    className="text-xs text-[#444746] bg-[#F8FAFD] border border-[#DDE3EA] rounded-2xl px-4 py-2.5"
                  >
                    {conflictStatusMessage}
                  </p>
                )}
              </header>

              {/* TAB 1: MEETING NOTES (Default — reads like a clean Google Doc) */}
              {workspaceTab === 'notes' && (
                <div className="max-w-3xl space-y-10">
                  {/* Compact, collapsible mini audio/video bar when a timestamp is clicked */}
                  {showMiniPlayer && (
                    <SyncVideoPlayer
                      ref={playerRef}
                      compact
                      onCloseCompact={() => setShowMiniPlayer(false)}
                      mediaUrl={mediaObjectUrl}
                      mediaFileName={meeting.title}
                      durationSec={meeting.durationSec}
                      currentTimeSec={currentTimeSec}
                      onTimeUpdate={setCurrentTimeSec}
                      visualSlides={meeting.visualSlides}
                      activeSlideId={activeSlideId}
                      onSelectSlide={handleSelectSlide}
                    />
                  )}

                  {/* Executive Summary */}
                  <section className="space-y-2.5">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368]">
                      Executive Summary
                    </h2>
                    <p className="text-base text-[#444746] leading-relaxed">
                      {meeting.executiveSummary}
                    </p>
                  </section>

                  {/* Key Decisions */}
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-[#DDE3EA] pb-2">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368]">
                        Key Decisions ({meeting.decisions.length})
                      </h2>
                      <span className="text-xs text-[#5F6368]">
                        Click timestamp to verify
                      </span>
                    </div>

                    {meeting.decisions.length === 0 ? (
                      <p className="text-sm text-[#5F6368]">
                        No explicit decisions recorded in this meeting.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#DDE3EA]/70">
                        {meeting.decisions.map((decision) => {
                          const badge = getConfidenceBadgeInfo(decision.confidence);
                          return (
                            <div key={decision.id} className="py-4 space-y-2.5">
                              <div className="flex items-start justify-between gap-4">
                                <p className="text-sm sm:text-base font-medium text-[#1F1F1F] leading-relaxed flex-1">
                                  {decision.statement}
                                </p>

                                <div className="flex items-center gap-2.5 shrink-0 pt-0.5">
                                  {badge.isHigh ? (
                                    <span
                                      title={`Verified (${badge.percentageText} confidence)`}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#E6F4EA] text-[#137333]"
                                    >
                                      <span className="w-1.5 h-1.5 rounded-full bg-[#137333] inline-block" />
                                      <span className="hidden sm:inline">Verified</span>
                                    </span>
                                  ) : (
                                    <span className="text-xs font-medium bg-[#FEF7E0] text-[#B06000] px-2.5 py-0.5 rounded-full">
                                      Needs Review
                                    </span>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSeekTo(
                                        decision.timestampSec,
                                        decision.slideRef
                                      )
                                    }
                                    aria-label={`Verify decision at ${formatTimestamp(
                                      decision.timestampSec
                                    )}`}
                                    className="inline-flex items-center gap-1 rounded-full bg-[#F0F4F9] hover:bg-[#D3E3FD] text-[#0B57D0] font-mono text-xs font-medium px-2.5 py-1 transition-colors cursor-pointer tabular-nums"
                                  >
                                    ▶ {formatTimestamp(decision.timestampSec)}
                                  </button>
                                </div>
                              </div>

                              {decision.conflictAlert && (
                                <div
                                  role="alert"
                                  className="p-4 rounded-2xl bg-[#FCE8E6]/70 border border-[#F5C2C0] text-[#8C1D18] space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                                    <span className="flex items-center gap-1.5">
                                      <ShieldAlert className="w-4 h-4 text-[#B3261E] shrink-0" />
                                      Conflicts with &ldquo;
                                      {decision.conflictAlert.previousMeetingTitle}
                                      &rdquo;
                                    </span>
                                    <span className="font-mono text-[#B3261E] tabular-nums">
                                      {decision.conflictAlert.previousDate}
                                    </span>
                                  </div>
                                  <p className="text-xs text-[#8C1D18] leading-relaxed">
                                    {decision.conflictAlert.reason}
                                  </p>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Action Items */}
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-[#DDE3EA] pb-2">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368]">
                        Action Items ({meeting.actionItems.length})
                      </h2>
                    </div>

                    {meeting.actionItems.length === 0 ? (
                      <p className="text-sm text-[#5F6368]">
                        No action items assigned in this meeting.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#DDE3EA]/70">
                        {meeting.actionItems.map((action) => {
                          const isEditing = editingActionId === action.id;

                          if (isEditing) {
                            return (
                              <div
                                key={action.id}
                                className="py-4 bg-[#F8FAFD] -mx-3 px-4 rounded-2xl border border-[#DDE3EA] my-2 space-y-3"
                              >
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`edit-task-${action.id}`}
                                    className="text-[11px] font-semibold uppercase tracking-wider text-[#5F6368]"
                                  >
                                    Task
                                  </label>
                                  <input
                                    id={`edit-task-${action.id}`}
                                    type="text"
                                    value={editActionDraft.task}
                                    onChange={(e) =>
                                      setEditActionDraft((prev) => ({
                                        ...prev,
                                        task: e.target.value,
                                      }))
                                    }
                                    className="w-full bg-white border border-[#DDE3EA] focus:border-[#0B57D0] focus:ring-2 focus:ring-[#D3E3FD] focus:outline-hidden rounded-xl px-3.5 py-2 text-sm text-[#1F1F1F]"
                                  />
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <div className="space-y-1">
                                    <label
                                      htmlFor={`edit-assignee-${action.id}`}
                                      className="text-[11px] font-semibold uppercase tracking-wider text-[#5F6368]"
                                    >
                                      Assignee
                                    </label>
                                    <input
                                      id={`edit-assignee-${action.id}`}
                                      type="text"
                                      value={editActionDraft.assignee}
                                      onChange={(e) =>
                                        setEditActionDraft((prev) => ({
                                          ...prev,
                                          assignee: e.target.value,
                                        }))
                                      }
                                      className="w-full bg-white border border-[#DDE3EA] focus:border-[#0B57D0] focus:ring-2 focus:ring-[#D3E3FD] focus:outline-hidden rounded-xl px-3.5 py-2 text-xs text-[#1F1F1F]"
                                    />
                                  </div>

                                  <div className="space-y-1">
                                    <label
                                      htmlFor={`edit-deadline-${action.id}`}
                                      className="text-[11px] font-semibold uppercase tracking-wider text-[#5F6368]"
                                    >
                                      Deadline
                                    </label>
                                    <input
                                      id={`edit-deadline-${action.id}`}
                                      type="text"
                                      value={editActionDraft.deadline}
                                      onChange={(e) =>
                                        setEditActionDraft((prev) => ({
                                          ...prev,
                                          deadline: e.target.value,
                                        }))
                                      }
                                      placeholder="YYYY-MM-DD"
                                      className="w-full bg-white border border-[#DDE3EA] focus:border-[#0B57D0] focus:ring-2 focus:ring-[#D3E3FD] focus:outline-hidden rounded-xl px-3.5 py-2 text-xs font-mono text-[#1F1F1F]"
                                    />
                                  </div>
                                </div>

                                <div className="flex items-center justify-end gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={handleCancelEditAction}
                                    className="px-4 py-1.5 rounded-full text-xs font-medium bg-white hover:bg-[#F0F4F9] text-[#444746] border border-[#DDE3EA] transition-colors cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!editActionDraft.task.trim()}
                                    onClick={() => handleSaveEditAction(action.id)}
                                    className="px-4 py-1.5 rounded-full text-xs font-semibold bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-45 text-white transition-colors cursor-pointer"
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <div
                              key={action.id}
                              className="py-3.5 -mx-3 px-3 rounded-2xl hover:bg-[#F8FAFD] flex items-start justify-between gap-4 group transition-colors"
                            >
                              <div className="flex items-start gap-3 min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() => handleToggleActionApproval(action.id)}
                                  aria-label={`Toggle completion for ${action.task}`}
                                  className={`mt-1 w-4 h-4 rounded border flex items-center justify-center transition-colors shrink-0 cursor-pointer accent-[#0B57D0] ${
                                    action.approved
                                      ? 'bg-[#0B57D0] border-[#0B57D0] text-white'
                                      : 'bg-white border-[#5F6368] hover:border-[#0B57D0]'
                                  }`}
                                >
                                  {action.approved && <Check className="w-3 h-3" />}
                                </button>

                                <div className="space-y-1.5 min-w-0 flex-1">
                                  <p
                                    className={`text-sm sm:text-base leading-relaxed ${
                                      action.approved
                                        ? 'text-[#444746]'
                                        : 'text-[#1F1F1F] font-medium'
                                    }`}
                                  >
                                    {action.task}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#5F6368]">
                                    <span className="px-2.5 py-0.5 rounded-full bg-[#F0F4F9] font-medium text-[#041E49]">
                                      {action.assignee}
                                    </span>
                                    <span className="px-2.5 py-0.5 rounded-full bg-[#F8FAFD] border border-[#DDE3EA] font-mono tabular-nums text-[#444746]">
                                      Due {action.deadline}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleStartEditAction(action)}
                                  aria-label={`Edit action item: ${action.task}`}
                                  title="Edit action item"
                                  className="p-1.5 rounded-full text-[#5F6368] hover:text-[#1F1F1F] hover:bg-[#F0F4F9] transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleSeekTo(action.timestampSec)}
                                  aria-label={`Verify action item at ${formatTimestamp(
                                    action.timestampSec
                                  )}`}
                                  className="inline-flex items-center gap-1 rounded-full bg-[#F0F4F9] hover:bg-[#D3E3FD] text-[#0B57D0] font-mono text-xs font-medium px-2.5 py-1 transition-colors cursor-pointer tabular-nums"
                                >
                                  ▶ {formatTimestamp(action.timestampSec)}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Open Questions */}
                  <section className="space-y-3 pb-8">
                    <div className="border-b border-[#DDE3EA] pb-2">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368]">
                        Open Questions ({meeting.openQuestions.length})
                      </h2>
                    </div>

                    {meeting.openQuestions.length === 0 ? (
                      <p className="text-sm text-[#5F6368]">No open questions raised.</p>
                    ) : (
                      <ul className="space-y-2.5 list-disc list-inside text-sm sm:text-base text-[#444746]">
                        {meeting.openQuestions.map((question, index) => (
                          <li key={index} className="leading-relaxed">
                            {question}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              )}

              {/* TAB 2: VIDEO, SLIDES & TRANSCRIPT (Clean 2-Column Layout) */}
              {workspaceTab === 'media' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                  <div className="lg:col-span-6 space-y-4 min-w-0">
                    <SyncVideoPlayer
                      ref={playerRef}
                      mediaUrl={mediaObjectUrl}
                      mediaFileName={meeting.title}
                      durationSec={meeting.durationSec}
                      currentTimeSec={currentTimeSec}
                      onTimeUpdate={setCurrentTimeSec}
                      visualSlides={meeting.visualSlides}
                      activeSlideId={activeSlideId}
                      onSelectSlide={handleSelectSlide}
                    />
                  </div>

                  <div className="lg:col-span-6 min-w-0 border border-[#E1E7F0] rounded-3xl bg-white overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
                    <div className="px-5 py-3.5 border-b border-[#DDE3EA] flex items-center justify-between bg-[#F8FAFD]">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-[#444746]">
                        Speaker Transcript ({meeting.transcript.length})
                      </h2>
                      <span className="text-xs text-[#5F6368]">
                        Click line to seek player
                      </span>
                    </div>

                    <div
                      className="divide-y divide-[#DDE3EA]/70 max-h-[540px] overflow-y-auto"
                      aria-label="Meeting transcript segments"
                    >
                      {meeting.transcript.map((segment) => {
                        const isActive = activeSegment?.id === segment.id;
                        return (
                          <button
                            key={segment.id}
                            type="button"
                            onClick={() => handleSeekTo(segment.startTimeSec)}
                            className={`w-full text-left px-5 py-4 transition-colors cursor-pointer block ${
                              isActive ? 'bg-[#D3E3FD]/40' : 'hover:bg-[#F8FAFD]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-bold text-[#1F1F1F]">
                                {segment.speaker}
                              </span>
                              <span
                                className={`text-xs font-mono px-2.5 py-0.5 rounded-full tabular-nums ${
                                  isActive
                                    ? 'bg-[#0B57D0] text-white'
                                    : 'text-[#0B57D0] bg-[#F0F4F9]'
                                }`}
                              >
                                {formatTimestamp(segment.startTimeSec)}
                              </span>
                            </div>
                            <p className="text-sm text-[#444746] leading-relaxed">
                              {segment.text}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Material Design 3 Export & Dispatch Modal */}
              <ExportModal
                isOpen={isExportModalOpen}
                onClose={() => setIsExportModalOpen(false)}
                meeting={meeting}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
