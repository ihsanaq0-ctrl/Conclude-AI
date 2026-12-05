'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Copy,
  Check,
  Sparkles,
  ArrowRight,
  Radio,
  RefreshCw,
} from 'lucide-react';
import {
  MeetingSessionConfig,
  generateRoomCode,
  normalizeRoomCode,
  getParticipantInitials,
} from '@/lib/types';

const PARTICIPANT_NAME_KEY = 'conclude_ai_participant_name';

interface MeetingLobbyProps {
  initialRoomCodeFromUrl?: string | null;
  onJoinMeeting: (config: MeetingSessionConfig) => void;
}

type LobbyMode = 'create' | 'join';

export default function MeetingLobby({
  initialRoomCodeFromUrl,
  onJoinMeeting,
}: MeetingLobbyProps) {
  const [lobbyMode, setLobbyMode] = useState<LobbyMode>(() =>
    initialRoomCodeFromUrl ? 'join' : 'create'
  );
  const [meetingTitle, setMeetingTitle] = useState<string>('');
  const [guestFallbackName] = useState<string>(
    () => `Guest ${Math.floor(100 + Math.random() * 900)}`
  );
  const [participantName, setParticipantName] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const saved = window.localStorage.getItem(PARTICIPANT_NAME_KEY) || '';
      return saved === 'Host' ? '' : saved;
    } catch {
      return '';
    }
  });
  const [generatedCode, setGeneratedCode] = useState<string>(() =>
    generateRoomCode()
  );
  const [joinCodeInput, setJoinCodeInput] = useState<string>(
    initialRoomCodeFromUrl || ''
  );
  const [autoRecord, setAutoRecord] = useState<boolean>(true);
  const [copiedInvite, setCopiedInvite] = useState<boolean>(false);

  // Device Preview State
  const [micEnabled, setMicEnabled] = useState<boolean>(false);
  const [camEnabled, setCamEnabled] = useState<boolean>(false);
  const [hasAudioDevice, setHasAudioDevice] = useState<boolean>(true);
  const [hasVideoDevice, setHasVideoDevice] = useState<boolean>(true);
  const [deviceNotice, setDeviceNotice] = useState<string>(
    'Checking camera and microphone availability...'
  );

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  const stopPreviewStream = () => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
  };

  // Safe hardware probe on mount — never throws uncaught errors on PCs without camera/mic
  useEffect(() => {
    let mounted = true;

    async function probeDevices() {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.enumerateDevices
      ) {
        if (mounted) {
          setHasAudioDevice(false);
          setHasVideoDevice(false);
          setDeviceNotice(
            'No camera/mic detected — ready to join in Listener / Screen-Share mode'
          );
        }
        return;
      }

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioFound = devices.some((d) => d.kind === 'audioinput');
        const videoFound = devices.some((d) => d.kind === 'videoinput');

        if (!mounted) return;
        setHasAudioDevice(audioFound);
        setHasVideoDevice(videoFound);

        if (!audioFound && !videoFound) {
          setDeviceNotice(
            'No camera/mic detected — ready to join in Listener / Screen-Share mode'
          );
          return;
        }

        // Attempt a gentle initial stream request for available devices
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: audioFound,
            video: videoFound
              ? { width: { ideal: 1280 }, height: { ideal: 720 } }
              : false,
          });
          if (!mounted) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          previewStreamRef.current = stream;
          setMicEnabled(stream.getAudioTracks().length > 0);
          setCamEnabled(stream.getVideoTracks().length > 0);
          setDeviceNotice(
            stream.getVideoTracks().length > 0
              ? 'Camera and microphone ready'
              : 'Microphone ready · Camera off'
          );
          if (previewVideoRef.current && stream.getVideoTracks().length > 0) {
            previewVideoRef.current.srcObject = stream;
          }
        } catch {
          if (!mounted) return;
          setMicEnabled(false);
          setCamEnabled(false);
          setDeviceNotice(
            'No camera/mic detected — ready to join in Listener / Screen-Share mode'
          );
        }
      } catch {
        if (!mounted) return;
        setHasAudioDevice(false);
        setHasVideoDevice(false);
        setDeviceNotice(
          'No camera/mic detected — ready to join in Listener / Screen-Share mode'
        );
      }
    }

    void probeDevices();

    return () => {
      mounted = false;
      stopPreviewStream();
    };
  }, []);

  // Attach stream whenever video element mounts or camEnabled flips true
  useEffect(() => {
    if (
      camEnabled &&
      previewVideoRef.current &&
      previewStreamRef.current &&
      previewStreamRef.current.getVideoTracks().length > 0
    ) {
      previewVideoRef.current.srcObject = previewStreamRef.current;
    }
  }, [camEnabled]);

  const handleToggleMic = async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setDeviceNotice(
        'No microphone detected — ready to join in Listener / Screen-Share mode'
      );
      return;
    }

    const existingAudioTracks =
      previewStreamRef.current?.getAudioTracks() || [];

    if (micEnabled && existingAudioTracks.length > 0) {
      existingAudioTracks.forEach((t) => {
        t.enabled = false;
        t.stop();
        previewStreamRef.current?.removeTrack(t);
      });
      setMicEnabled(false);
      setDeviceNotice(camEnabled ? 'Camera on · Microphone muted' : 'Mic and camera off');
      return;
    }

    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
      const newTrack = audioStream.getAudioTracks()[0];
      if (newTrack) {
        if (!previewStreamRef.current) {
          previewStreamRef.current = new MediaStream([newTrack]);
        } else {
          previewStreamRef.current.addTrack(newTrack);
        }
        setMicEnabled(true);
        setHasAudioDevice(true);
        setDeviceNotice(
          camEnabled ? 'Camera and microphone active' : 'Microphone active · Camera off'
        );
      }
    } catch {
      setMicEnabled(false);
      setDeviceNotice(
        'Microphone unavailable or permission denied — ready in Listener / Screen-Share mode'
      );
    }
  };

  const handleToggleCam = async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setDeviceNotice(
        'No camera detected — ready to join in Listener / Screen-Share mode'
      );
      return;
    }

    const existingVideoTracks =
      previewStreamRef.current?.getVideoTracks() || [];

    if (camEnabled && existingVideoTracks.length > 0) {
      existingVideoTracks.forEach((t) => {
        t.enabled = false;
        t.stop();
        previewStreamRef.current?.removeTrack(t);
      });
      setCamEnabled(false);
      setDeviceNotice(micEnabled ? 'Microphone active · Camera off' : 'Mic and camera off');
      return;
    }

    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const newTrack = videoStream.getVideoTracks()[0];
      if (newTrack) {
        if (!previewStreamRef.current) {
          previewStreamRef.current = new MediaStream([newTrack]);
        } else {
          previewStreamRef.current.addTrack(newTrack);
        }
        setCamEnabled(true);
        setHasVideoDevice(true);
        setDeviceNotice(
          micEnabled ? 'Camera and microphone active' : 'Camera active · Microphone muted'
        );
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = previewStreamRef.current;
        }
      }
    } catch {
      setCamEnabled(false);
      setDeviceNotice(
        'Camera unavailable or permission denied — ready in Listener / Screen-Share mode'
      );
    }
  };

  const handleParticipantNameChange = (value: string) => {
    setParticipantName(value);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(PARTICIPANT_NAME_KEY, value);
      } catch {
        // Ignore storage errors
      }
    }
  };

  const activeRoomCode =
    lobbyMode === 'create'
      ? generatedCode
      : normalizeRoomCode(joinCodeInput) || generatedCode;

  const handleCopyInviteLink = async () => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://conclude.ai';
    const inviteUrl = `${origin}?room=${activeRoomCode}`;

    let didCopy = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(inviteUrl);
        didCopy = true;
      } catch {
        // Fallback below
      }
    }

    if (!didCopy && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = inviteUrl;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        didCopy = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        didCopy = false;
      }
    }

    if (didCopy) {
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    }
  };

  const defaultDisplayName =
    lobbyMode === 'create' ? 'Host' : guestFallbackName;
  const effectiveDisplayName = participantName.trim() || defaultDisplayName;

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedTitle =
      meetingTitle.trim() ||
      (lobbyMode === 'join'
        ? `Meeting (${activeRoomCode})`
        : 'Weekly Product Sync');
    const resolvedName = effectiveDisplayName;

    // Stop lobby preview tracks cleanly before entering the room so LiveMeetingRoom manages its own tracks
    stopPreviewStream();

    onJoinMeeting({
      roomCode: activeRoomCode,
      meetingTitle: resolvedTitle,
      participantName: resolvedName,
      autoRecord,
      initialMicEnabled: micEnabled,
      initialCamEnabled: camEnabled,
    });
  };

  const initials = getParticipantInitials(effectiveDisplayName);

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-8 py-10 lg:py-14">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1F1F1F] font-display">
          Start or Join a Live Meeting
        </h1>
        <p className="mt-1.5 text-sm text-[#444746]">
          Check your audio and video setup, share your room link, and auto-record your
          session locally for on-demand Conclude AI analysis.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* LEFT COLUMN: Device Preview Card */}
        <div className="lg:col-span-7 space-y-4">
          <div className="relative aspect-video w-full rounded-3xl bg-[#F0F4F9] border border-[#DDE3EA] overflow-hidden flex flex-col items-center justify-center shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
            {camEnabled ? (
              <video
                ref={previewVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover -scale-x-100"
              />
            ) : (
              <div className="flex flex-col items-center justify-center px-6 text-center space-y-3">
                <div className="w-20 h-20 rounded-full bg-white border border-[#DDE3EA] shadow-xs flex items-center justify-center text-xl font-bold text-[#041E49] font-display">
                  {initials}
                </div>
                <p className="text-sm font-semibold text-[#1F1F1F]">
                  {effectiveDisplayName}
                </p>
                <span
                  data-testid="lobby-device-status"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-medium bg-white/95 text-[#444746] border border-[#DDE3EA] shadow-2xs"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      micEnabled ? 'bg-[#137333]' : 'bg-[#5F6368]'
                    }`}
                  />
                  {deviceNotice}
                </span>
              </div>
            )}

            {/* Top-left participant badge when camera is on */}
            {camEnabled && (
              <div className="absolute top-4 left-4 px-3 py-1 rounded-full bg-white/85 backdrop-blur-md border border-[#DDE3EA] text-xs font-medium text-[#1F1F1F] shadow-sm">
                {effectiveDisplayName}
              </div>
            )}

            {/* Bottom Circular M3 Toggle Buttons */}
            <div className="absolute bottom-4 inset-x-0 flex items-center justify-center gap-3.5">
              <button
                type="button"
                onClick={() => void handleToggleMic()}
                aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
                title={
                  hasAudioDevice
                    ? micEnabled
                      ? 'Turn off microphone'
                      : 'Turn on microphone'
                    : 'No microphone hardware detected'
                }
                className={`w-12 h-12 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                  micEnabled
                    ? 'bg-white hover:bg-[#F8FAFD] text-[#1F1F1F] border-[#DDE3EA] shadow-sm'
                    : 'bg-[#FCE8E6] hover:bg-[#F9D2CE] text-[#B3261E] border-[#F5C2C0] shadow-xs'
                }`}
              >
                {micEnabled ? (
                  <Mic className="w-5 h-5" />
                ) : (
                  <MicOff className="w-5 h-5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleToggleCam()}
                aria-label={camEnabled ? 'Turn off camera' : 'Turn on camera'}
                title={
                  hasVideoDevice
                    ? camEnabled
                      ? 'Turn off camera'
                      : 'Turn on camera'
                    : 'No camera hardware detected'
                }
                className={`w-12 h-12 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                  camEnabled
                    ? 'bg-white hover:bg-[#F8FAFD] text-[#1F1F1F] border-[#DDE3EA] shadow-sm'
                    : 'bg-[#FCE8E6] hover:bg-[#F9D2CE] text-[#B3261E] border-[#F5C2C0] shadow-xs'
                }`}
              >
                {camEnabled ? (
                  <Video className="w-5 h-5" />
                ) : (
                  <VideoOff className="w-5 h-5" />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-[#5F6368] px-1">
            <span>
              {micEnabled ? 'Microphone On' : 'Microphone Muted'} ·{' '}
              {camEnabled ? 'Camera On' : 'Camera Off'}
            </span>
            <span>Works seamlessly with or without camera/mic hardware</span>
          </div>
        </div>

        {/* RIGHT COLUMN: Room Setup Form */}
        <div className="lg:col-span-5 bg-white border border-[#E1E7F0] rounded-3xl p-6 sm:p-7 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-5">
          {/* Pill-Shaped Segmented Toggle: Create New Meeting | Join with Code */}
          <div
            role="tablist"
            aria-label="Meeting lobby mode"
            className="grid grid-cols-2 p-1 bg-[#F0F4F9] rounded-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={lobbyMode === 'create'}
              onClick={() => setLobbyMode('create')}
              className={`py-2 px-3 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                lobbyMode === 'create'
                  ? 'bg-white text-[#041E49] shadow-xs'
                  : 'text-[#444746] hover:text-[#1F1F1F]'
              }`}
            >
              Create New Meeting
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={lobbyMode === 'join'}
              onClick={() => setLobbyMode('join')}
              className={`py-2 px-3 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                lobbyMode === 'join'
                  ? 'bg-white text-[#041E49] shadow-xs'
                  : 'text-[#444746] hover:text-[#1F1F1F]'
              }`}
            >
              Join with Code
            </button>
          </div>

          <form onSubmit={handleJoinSubmit} className="space-y-4">
            {/* Meeting Title */}
            <div>
              <label
                htmlFor="lobby-meeting-title"
                className="block text-xs font-medium text-[#444746] mb-1.5"
              >
                Meeting Title
              </label>
              <input
                id="lobby-meeting-title"
                type="text"
                value={meetingTitle}
                onChange={(e) => setMeetingTitle(e.target.value)}
                placeholder="Weekly Product Sync"
                className="w-full rounded-xl bg-[#F8FAFD] border border-[#DDE3EA] focus:border-[#0B57D0] focus:bg-white focus:ring-2 focus:ring-[#D3E3FD] focus:outline-hidden px-3.5 py-2.5 text-sm text-[#1F1F1F] placeholder:text-[#5F6368] transition-all"
              />
            </div>

            {/* Your Name */}
            <div>
              <label
                htmlFor="lobby-participant-name"
                className="block text-xs font-medium text-[#444746] mb-1.5"
              >
                Your Name
              </label>
              <input
                id="lobby-participant-name"
                type="text"
                value={participantName}
                onChange={(e) => handleParticipantNameChange(e.target.value)}
                placeholder="Enter your name (e.g., Ali Khan)"
                className="w-full rounded-xl bg-[#F8FAFD] border border-[#DDE3EA] focus:border-[#0B57D0] focus:bg-white focus:ring-2 focus:ring-[#D3E3FD] focus:outline-hidden px-3.5 py-2.5 text-sm text-[#1F1F1F] placeholder:text-[#5F6368] transition-all"
              />
              {!participantName.trim() && (
                <p className="mt-1 text-[11px] text-[#5F6368]">
                  Joining as <span className="font-semibold text-[#1F1F1F]">{defaultDisplayName}</span> unless you enter a custom name.
                </p>
              )}
            </div>

            {/* Room Code */}
            {lobbyMode === 'create' ? (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-[#444746]">
                    Room Code &amp; Invite Link
                  </label>
                  <button
                    type="button"
                    onClick={() => setGeneratedCode(generateRoomCode())}
                    title="Generate new room code"
                    className="inline-flex items-center gap-1 text-[11px] text-[#5F6368] hover:text-[#0B57D0] cursor-pointer transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" />
                    New code
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <div
                    data-testid="lobby-room-code"
                    className="flex-1 bg-[#F8FAFD] border border-[#DDE3EA] rounded-xl px-3.5 py-2.5 text-xs font-mono font-semibold text-[#1F1F1F] select-all"
                  >
                    {generatedCode}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyInviteLink()}
                    className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                      copiedInvite
                        ? 'bg-[#E6F4EA] text-[#137333] border-[#CEEAD6]'
                        : 'bg-[#F0F4F9] hover:bg-[#D3E3FD] text-[#041E49] border-[#DDE3EA]'
                    }`}
                  >
                    {copiedInvite ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Invite Link
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="lobby-join-code"
                  className="block text-xs font-medium text-[#444746] mb-1.5"
                >
                  Enter Room Code
                </label>
                <input
                  id="lobby-join-code"
                  type="text"
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value)}
                  placeholder="e.g., cnd-492-xkp"
                  className="w-full rounded-xl bg-[#F8FAFD] border border-[#DDE3EA] focus:border-[#0B57D0] focus:bg-white focus:ring-2 focus:ring-[#D3E3FD] focus:outline-hidden px-3.5 py-2.5 text-sm font-mono text-[#1F1F1F] placeholder:text-[#5F6368] transition-all"
                />
              </div>
            )}

            {/* Auto-Record Toggle Switch */}
            <div className="p-3.5 rounded-2xl bg-[#F8FAFD] border border-[#DDE3EA] space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="lobby-auto-record"
                  className="inline-flex items-center gap-2 text-xs font-semibold text-[#1F1F1F] cursor-pointer"
                >
                  <Radio className="w-3.5 h-3.5 text-[#0B57D0]" />
                  Auto-record meeting
                </label>
                <input
                  id="lobby-auto-record"
                  type="checkbox"
                  checked={autoRecord}
                  onChange={(e) => setAutoRecord(e.target.checked)}
                  className="w-4 h-4 rounded border-[#DDE3EA] accent-[#0B57D0] cursor-pointer"
                />
              </div>
              <p className="text-[11px] text-[#5F6368] leading-relaxed">
                Recording saves locally when the meeting ends. You choose when to
                analyze with AI.
              </p>
            </div>

            {/* Primary Pill CTA Button */}
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full text-sm font-semibold bg-[#0B57D0] hover:bg-[#0842A0] text-white shadow-sm hover:shadow transition-all cursor-pointer"
            >
              <span>Join Meeting Now</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#5F6368] pt-1">
              <Sparkles className="w-3.5 h-3.5 text-[#4F46E5]" />
              <span>Powered by Conclude AI On-Demand Multimodal Intelligence</span>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
