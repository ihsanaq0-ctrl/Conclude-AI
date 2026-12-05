'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  UploadCloud,
  FileVideo,
  FileAudio,
  Tag,
  X,
  Plus,
  Sparkles,
  Loader2,
  ShieldAlert,
  RotateCcw,
  Mic,
  Monitor,
  Square,
  ChevronDown,
  ChevronUp,
  Save,
} from 'lucide-react';
import {
  MeetingRecord,
  PriorDecisionContext,
  DetectedConflictItem,
  parseGlossaryTerms,
  cleanFilenameToTitle,
  formatTimestamp,
  mergeConflictsIntoDecisions,
  createRecordedMeetingRecord,
} from '@/lib/types';
import { analyzeMeetingMedia } from '@/lib/analyzeClient';

interface UploadPanelProps {
  glossaryTerms: string[];
  onGlossaryChange: (terms: string[]) => void;
  selectedFile: File | null;
  onFileSelect: (file: File | null) => void;
  priorDecisions: PriorDecisionContext[];
  onSaveRecordingOnly: (
    record: MeetingRecord,
    sourceFile: File,
    isLiveRecording?: boolean
  ) => void;
  onAnalyzeSuccess: (
    record: MeetingRecord,
    sourceFile: File,
    isLiveRecording?: boolean
  ) => void;
}

type NewMeetingTab = 'record' | 'upload';
type CaptureSourceMode = 'mic' | 'screen';

const ACCEPTED_EXTENSIONS = ['.mp4', '.mkv', '.webm', '.mp3', '.wav'];

const ANALYSIS_STAGES = [
  'Uploading media...',
  'Analyzing audio & slides with Gemini...',
  'Extracting verifiable decisions...',
  'Checking against past meetings for decision conflicts...',
];

function probeMediaDurationSec(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof URL === 'undefined') {
      resolve(60);
      return;
    }

    const tempUrl = URL.createObjectURL(blob);
    const isAudio = (blob.type || '').startsWith('audio/');
    const mediaEl = document.createElement(isAudio ? 'audio' : 'video');
    mediaEl.preload = 'metadata';

    let settled = false;
    const finish = (sec: number) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(tempUrl);
      resolve(Math.max(1, Math.round(sec)));
    };

    const timeout = setTimeout(() => finish(60), 1500);

    mediaEl.onloadedmetadata = () => {
      clearTimeout(timeout);
      const dur = mediaEl.duration;
      if (Number.isFinite(dur) && dur > 0) {
        finish(dur);
      } else {
        finish(60);
      }
    };

    mediaEl.onerror = () => {
      clearTimeout(timeout);
      finish(60);
    };

    mediaEl.src = tempUrl;
  });
}

export default function UploadPanel({
  glossaryTerms,
  onGlossaryChange,
  selectedFile,
  onFileSelect,
  priorDecisions,
  onSaveRecordingOnly,
  onAnalyzeSuccess,
}: UploadPanelProps) {
  const [activeTab, setActiveTab] = useState<NewMeetingTab>('upload');
  const [captureMode, setCaptureMode] = useState<CaptureSourceMode>('mic');
  const [meetingTitleInput, setMeetingTitleInput] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const [isDragging, setIsDragging] = useState(false);
  const [showGlossary, setShowGlossary] = useState(false);
  const [glossaryInput, setGlossaryInput] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSavingOnly, setIsSavingOnly] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [progressText, setProgressText] = useState<string>(ANALYSIS_STAGES[0]);
  const [progressPercent, setProgressPercent] = useState<number>(15);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const stopActionModeRef = useRef<'save_only' | 'analyze'>('analyze');

  // Timer during live recording
  useEffect(() => {
    if (!isRecording) return;
    const interval = setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isRecording]);

  // Cleanup active streams on unmount
  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const stopAllTracks = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  };

  const validateAndSetFile = (file: File) => {
    setFileError(null);
    setApiError(null);
    const lowerName = file.name.toLowerCase();
    const isValid = ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
    if (!isValid) {
      setFileError(
        `Unsupported file format "${file.name}". Please upload ${ACCEPTED_EXTENSIONS.join(', ')}.`
      );
      return;
    }
    onFileSelect(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      validateAndSetFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      validateAndSetFile(e.target.files[0]);
    }
  };

  const handleAddGlossaryTerms = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!glossaryInput.trim()) return;
    const updated = parseGlossaryTerms(glossaryInput, glossaryTerms);
    onGlossaryChange(updated);
    setGlossaryInput('');
  };

  const handleGlossaryKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      handleAddGlossaryTerms();
    }
  };

  const handleRemoveTerm = (termToRemove: string) => {
    onGlossaryChange(glossaryTerms.filter((t) => t !== termToRemove));
  };

  const saveFileAsRecordedMeeting = async (
    fileToSave: File,
    knownDurationSec?: number,
    isLive = false
  ) => {
    setIsSavingOnly(true);
    setApiError(null);
    setFileError(null);
    try {
      const durationSec =
        knownDurationSec && knownDurationSec > 0
          ? knownDurationSec
          : await probeMediaDurationSec(fileToSave);
      const customTitle =
        meetingTitleInput.trim().length > 0
          ? meetingTitleInput.trim()
          : cleanFilenameToTitle(fileToSave.name);

      const recordedRecord = createRecordedMeetingRecord({
        title: customTitle,
        durationSec,
        mediaMimeType: fileToSave.type || 'video/mp4',
        domainGlossary: glossaryTerms,
      });

      onFileSelect(fileToSave);
      onSaveRecordingOnly(recordedRecord, fileToSave, isLive);
    } finally {
      setIsSavingOnly(false);
    }
  };

  const runGeminiAnalysis = async (fileToAnalyze: File, isLive = false) => {
    if (isAnalyzing) return;
    setApiError(null);
    setFileError(null);
    setIsAnalyzing(true);
    setStageIndex(0);
    setProgressText('Preparing recording for analysis...');
    setProgressPercent(10);

    try {
      const customTitle =
        meetingTitleInput.trim().length > 0
          ? meetingTitleInput.trim()
          : cleanFilenameToTitle(fileToAnalyze.name);

      const payload = await analyzeMeetingMedia({
        file: fileToAnalyze,
        glossary: glossaryTerms,
        meetingTitle: customTitle,
        onProgress: (statusText, pct) => {
          setProgressText(statusText);
          if (typeof pct === 'number') {
            setProgressPercent(pct);
          }
          setStageIndex(1);
        },
      });

      let analyzedRecord: MeetingRecord = {
        ...payload,
        status: 'analyzed',
        mediaMimeType: fileToAnalyze.type || 'video/mp4',
        hasLocalRecording: true,
      };

      // Stage 4: Automatic Cross-Meeting Contradiction Check
      setStageIndex(3);
      setProgressText('Checking against past meetings for decision conflicts...');
      setProgressPercent(92);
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
            if (Array.isArray(conflictData.conflicts) && conflictData.conflicts.length > 0) {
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
          // Non-fatal: proceed with analyzed meeting even if conflict check skips
        }
      }

      setProgressPercent(100);
      onFileSelect(fileToAnalyze);
      onAnalyzeSuccess(analyzedRecord, fileToAnalyze, isLive);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to analyze meeting media. Please try again.';
      setApiError(msg);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleStartLiveRecording = async () => {
    setApiError(null);
    setFileError(null);
    recordedChunksRef.current = [];
    setRecordingSeconds(0);

    try {
      let combinedStream: MediaStream;

      if (captureMode === 'screen') {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });

        let micStream: MediaStream | null = null;
        try {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
          // Proceed with display stream only if mic is unavailable
        }

        const tracks = [
          ...displayStream.getVideoTracks(),
          ...displayStream.getAudioTracks(),
          ...(micStream ? micStream.getAudioTracks() : []),
        ];
        combinedStream = new MediaStream(tracks);
      } else {
        combinedStream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false,
        });
      }

      mediaStreamRef.current = combinedStream;

      const preferredMimeType =
        captureMode === 'screen'
          ? MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
            ? 'video/webm;codecs=vp8,opus'
            : 'video/webm'
          : MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm';

      const recorder = new MediaRecorder(combinedStream, {
        mimeType: MediaRecorder.isTypeSupported(preferredMimeType)
          ? preferredMimeType
          : undefined,
      });

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        stopAllTracks();
        setIsRecording(false);
        const mimeType =
          recorder.mimeType || (captureMode === 'screen' ? 'video/webm' : 'audio/webm');
        const blob = new Blob(recordedChunksRef.current, { type: mimeType });

        if (blob.size === 0) {
          setApiError('Recording was empty. Please record for at least a few seconds.');
          return;
        }

        const timestampLabel = new Date()
          .toISOString()
          .slice(0, 16)
          .replace('T', '_');
        const defaultName =
          meetingTitleInput.trim().length > 0
            ? `${meetingTitleInput.trim().replace(/\s+/g, '_')}.webm`
            : `Live_Meeting_${timestampLabel}.webm`;

        const recordedFile = new File([blob], defaultName, { type: mimeType });
        onFileSelect(recordedFile);

        if (stopActionModeRef.current === 'save_only') {
          void saveFileAsRecordedMeeting(
            recordedFile,
            Math.max(1, recordingSeconds),
            true
          );
        } else {
          void runGeminiAnalysis(recordedFile, true);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
    } catch (err: unknown) {
      stopAllTracks();
      setIsRecording(false);
      const message =
        err instanceof Error
          ? err.message
          : 'Could not access microphone or screen recording permissions.';
      setApiError(
        `Recording permission error: ${message}. You can also switch to the "Upload Recording" tab to upload a file.`
      );
    }
  };

  const handleStopRecording = (mode: 'save_only' | 'analyze') => {
    stopActionModeRef.current = mode;
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSaveUploadedFileOnly = () => {
    if (!selectedFile) {
      setApiError(
        'Please choose a video or audio recording (.mp4, .mkv, .webm, .mp3, .wav) first.'
      );
      return;
    }
    void saveFileAsRecordedMeeting(selectedFile, undefined, false);
  };

  const handleAnalyzeUploadedFile = () => {
    if (!selectedFile) {
      setApiError(
        'Please choose a video or audio recording (.mp4, .mkv, .webm, .mp3, .wav) first.'
      );
      return;
    }
    void runGeminiAnalysis(selectedFile, false);
  };

  const isAudioFile =
    selectedFile &&
    (selectedFile.name.toLowerCase().endsWith('.mp3') ||
      selectedFile.name.toLowerCase().endsWith('.wav'));

  return (
    <section className="max-w-2xl mx-auto px-4 sm:px-6 py-12">
      {/* Clean Centered Heading */}
      <div className="text-center mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
          New Meeting
        </h1>
        <p className="mt-2 text-sm text-[#6B7280]">
          Record a live conversation or upload a recording to save permanently in your
          browser and analyze with Conclude AI whenever you are ready.
        </p>
      </div>

      {/* Optional Meeting Title Input */}
      <div className="mb-5">
        <label
          htmlFor="new-meeting-title"
          className="block text-xs font-medium text-[#374151] mb-1.5"
        >
          Meeting Title <span className="text-[#6B7280] font-normal">(optional)</span>
        </label>
        <input
          id="new-meeting-title"
          type="text"
          value={meetingTitleInput}
          onChange={(e) => setMeetingTitleInput(e.target.value)}
          placeholder="e.g., Weekly Product Sync or Architecture Review"
          disabled={isAnalyzing || isRecording || isSavingOnly}
          className="w-full bg-white border border-gray-200 focus:border-[#111827] focus:outline-hidden rounded-lg px-3.5 py-2 text-sm text-[#111827] placeholder:text-gray-400 transition-colors"
        />
      </div>

      {/* Two Clear, Simple Tabs: Record Meeting (Live) | Upload Recording */}
      <div
        role="tablist"
        aria-label="New meeting input method"
        className="grid grid-cols-2 p-1 bg-[#F9FAFB] border border-gray-200 rounded-xl mb-6"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'record'}
          disabled={isAnalyzing || isRecording || isSavingOnly}
          onClick={() => {
            setActiveTab('record');
            setApiError(null);
          }}
          className={`inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
            activeTab === 'record'
              ? 'bg-white text-[#111827] shadow-2xs border border-gray-200/80'
              : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          <Mic className="w-3.5 h-3.5" />
          Record Meeting (Live)
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'upload'}
          disabled={isAnalyzing || isRecording || isSavingOnly}
          onClick={() => {
            setActiveTab('upload');
            setApiError(null);
          }}
          className={`inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
            activeTab === 'upload'
              ? 'bg-white text-[#111827] shadow-2xs border border-gray-200/80'
              : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          <UploadCloud className="w-3.5 h-3.5" />
          Upload Recording
        </button>
      </div>

      {/* Main Surface */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 shadow-2xs space-y-6">
        {/* TAB 1: RECORD MEETING (LIVE) */}
        {activeTab === 'record' && (
          <div className="text-center space-y-6 py-2">
            {/* Capture Source Selector */}
            {!isRecording && !isAnalyzing && (
              <div className="inline-flex items-center gap-2 p-1 rounded-lg bg-[#F9FAFB] border border-gray-200">
                <button
                  type="button"
                  onClick={() => setCaptureMode('mic')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    captureMode === 'mic'
                      ? 'bg-white text-[#111827] shadow-2xs border border-gray-200/70'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" />
                  Microphone Audio
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureMode('screen')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    captureMode === 'screen'
                      ? 'bg-white text-[#111827] shadow-2xs border border-gray-200/70'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  Screen + Audio (Slides)
                </button>
              </div>
            )}

            {/* Timer & Status Display */}
            <div className="flex flex-col items-center justify-center space-y-3">
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center border transition-colors ${
                  isRecording
                    ? 'bg-red-50 border-red-200 text-red-600'
                    : 'bg-gray-50 border-gray-200 text-[#111827]'
                }`}
              >
                {captureMode === 'screen' ? (
                  <Monitor className="w-7 h-7" />
                ) : (
                  <Mic className="w-7 h-7" />
                )}
              </div>

              <div className="space-y-1">
                <div
                  data-testid="live-recording-timer"
                  className="text-3xl font-mono font-bold tracking-tight text-[#111827] tabular-nums"
                >
                  {formatTimestamp(recordingSeconds)}
                </div>
                <p className="text-xs text-[#6B7280]">
                  {isRecording
                    ? 'Recording live... Choose whether to save the recording or analyze immediately when done.'
                    : captureMode === 'screen'
                    ? 'Captures your browser/window screen share and audio.'
                    : 'Captures live voice from your microphone directly in the browser.'}
                </p>
              </div>
            </div>

            {/* Record / Stop CTA */}
            <div>
              {!isRecording ? (
                <button
                  type="button"
                  disabled={isAnalyzing || isSavingOnly}
                  onClick={handleStartLiveRecording}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold bg-[#111827] hover:bg-gray-800 disabled:opacity-50 text-white shadow-xs transition-colors cursor-pointer"
                >
                  <Mic className="w-4 h-4" />
                  Start Recording
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleStopRecording('save_only')}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs font-semibold bg-white hover:bg-gray-50 text-[#111827] border border-gray-200 shadow-2xs transition-colors cursor-pointer"
                  >
                    <Save className="w-4 h-4 text-[#2563EB]" />
                    Stop &amp; Save Recording Only
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStopRecording('analyze')}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-700 text-white shadow-xs transition-colors cursor-pointer"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    Stop &amp; Analyze Now
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: UPLOAD RECORDING */}
        {activeTab === 'upload' && (
          <div className="space-y-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`relative border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
                isDragging
                  ? 'border-[#2563EB] bg-blue-50/40'
                  : selectedFile
                  ? 'border-emerald-300 bg-emerald-50/30'
                  : 'border-gray-200 hover:border-gray-300 bg-[#F9FAFB]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp4,.mkv,.webm,.mp3,.wav,video/*,audio/*"
                onChange={handleFileInputChange}
                className="sr-only"
                id="meeting-media-upload"
                aria-label="Upload meeting video or audio file"
              />

              {selectedFile ? (
                <div className="flex flex-col items-center">
                  <div className="w-11 h-11 rounded-full bg-emerald-100 border border-emerald-200 flex items-center justify-center text-emerald-700 mb-3">
                    {isAudioFile ? (
                      <FileAudio className="w-5 h-5" />
                    ) : (
                      <FileVideo className="w-5 h-5" />
                    )}
                  </div>
                  <p className="text-sm font-semibold text-[#111827] break-all">
                    {selectedFile.name}
                  </p>
                  <p className="text-xs font-mono text-[#6B7280] mt-1 tabular-nums">
                    {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                  </p>
                  <div className="mt-4 flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={isAnalyzing || isSavingOnly}
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-gray-50 text-[#374151] border border-gray-200 transition-colors cursor-pointer"
                    >
                      Replace File
                    </button>
                    <button
                      type="button"
                      disabled={isAnalyzing || isSavingOnly}
                      onClick={() => {
                        onFileSelect(null);
                        setApiError(null);
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center">
                  <div className="w-11 h-11 rounded-full bg-white border border-gray-200 flex items-center justify-center text-[#111827] mb-3 shadow-2xs">
                    <UploadCloud className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-medium text-[#111827]">
                    Drop your meeting recording here, or browse
                  </p>
                  <p className="text-xs text-[#6B7280] mt-1">
                    Supports .mp4, .mkv, .webm, .mp3, and .wav
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 px-4 py-2 rounded-lg text-xs font-semibold bg-white hover:bg-gray-50 text-[#111827] border border-gray-200 shadow-2xs transition-colors cursor-pointer"
                  >
                    Choose File
                  </button>
                </div>
              )}
            </div>

            {fileError && (
              <p role="alert" className="text-xs text-red-600 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                {fileError}
              </p>
            )}

            {/* Two Clear On-Demand Action Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={isAnalyzing || isSavingOnly}
                onClick={handleSaveUploadedFileOnly}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-xs sm:text-sm font-semibold bg-white hover:bg-gray-50 disabled:opacity-50 text-[#111827] border border-gray-200 shadow-2xs transition-colors cursor-pointer"
              >
                <Save className="w-4 h-4 text-[#2563EB]" />
                {isSavingOnly ? 'Saving Recording...' : 'Save Recording Only'}
              </button>

              <button
                type="button"
                disabled={isAnalyzing || isSavingOnly}
                onClick={handleAnalyzeUploadedFile}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-xs sm:text-sm font-semibold bg-[#111827] hover:bg-gray-800 disabled:opacity-50 text-white shadow-xs transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {isAnalyzing ? 'Analyzing Recording...' : 'Save & Analyze Now'}
              </button>
            </div>
          </div>
        )}

        {/* Analysis Progress Bar */}
        {isAnalyzing && (
          <div
            role="status"
            aria-live="polite"
            className="bg-blue-50/60 border border-blue-200 rounded-xl p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between text-xs font-medium text-blue-800">
              <span className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] shrink-0" />
                <span>{progressText || ANALYSIS_STAGES[stageIndex]}</span>
              </span>
              <span className="font-mono tabular-nums">
                {Math.min(100, Math.max(0, progressPercent))}%
              </span>
            </div>
            <div className="w-full h-1.5 bg-blue-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#2563EB] transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.max(5, progressPercent))}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Inline Error Banner with Try Again */}
        {apiError && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 space-y-2.5"
          >
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <p className="text-xs leading-relaxed">{apiError}</p>
            </div>
            {selectedFile && !isAnalyzing && (
              <button
                type="button"
                onClick={() => void runGeminiAnalysis(selectedFile, false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-red-50 text-red-700 border border-red-200 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Try Again
              </button>
            )}
          </div>
        )}

        {/* Collapsed Optional Custom Glossary Toggle */}
        <div className="pt-4 border-t border-gray-100">
          <button
            type="button"
            onClick={() => setShowGlossary((prev) => !prev)}
            className="w-full flex items-center justify-between text-xs font-medium text-[#6B7280] hover:text-[#111827] transition-colors cursor-pointer py-1"
          >
            <span className="flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-gray-400" />
              Optional: Add custom terms or names ({glossaryTerms.length})
            </span>
            {showGlossary ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          {showGlossary && (
            <div className="mt-3 pt-3 border-t border-gray-100 space-y-3">
              <p className="text-xs text-[#6B7280]">
                Help Gemini spell domain acronyms, technical terms, or teammate names
                accurately.
              </p>
              <form onSubmit={handleAddGlossaryTerms} className="flex gap-2">
                <input
                  id="domain-glossary-input"
                  type="text"
                  value={glossaryInput}
                  onChange={(e) => setGlossaryInput(e.target.value)}
                  onKeyDown={handleGlossaryKeyDown}
                  placeholder="e.g., Envoy Proxy, FinOps, Q4 Roadmap, Sana Zahir"
                  className="flex-1 bg-[#F9FAFB] border border-gray-200 focus:border-[#111827] focus:bg-white focus:outline-hidden rounded-lg px-3 py-1.5 text-xs text-[#111827] placeholder:text-gray-400"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-100 hover:bg-gray-200 text-[#374151] border border-gray-200 transition-colors shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add
                </button>
              </form>

              <div
                className="flex flex-wrap gap-1.5"
                aria-label="Custom domain glossary tags"
              >
                {glossaryTerms.map((term) => (
                  <span
                    key={term}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs text-[#374151] bg-[#F9FAFB] border border-gray-200"
                  >
                    <span>{term}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTerm(term)}
                      aria-label={`Remove ${term} from glossary`}
                      className="text-gray-400 hover:text-red-600 transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
