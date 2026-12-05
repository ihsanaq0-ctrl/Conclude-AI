'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  MonitorOff,
  CircleDot,
  Pause,
  Play,
  MessageSquare,
  Users,
  PhoneOff,
  Copy,
  Check,
  Send,
  X,
  Info,
  Loader2,
} from 'lucide-react';
import {
  MeetingSessionConfig,
  RemoteParticipant,
  formatTimestamp,
  getParticipantInitials,
} from '@/lib/types';
import {
  useMeetingRecorder,
  StopRecorderResult,
} from '@/hooks/useMeetingRecorder';
import { useWebRTCRoom } from '@/hooks/useWebRTCRoom';

interface LiveMeetingRoomProps {
  session: MeetingSessionConfig;
  remoteParticipants?: RemoteParticipant[];
  onEndMeeting: (result: StopRecorderResult | null) => Promise<void> | void;
}

type DrawerTab = 'chat' | 'people';

function RemoteVideoTile({
  participant,
  compact = false,
}: {
  participant: RemoteParticipant;
  compact?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isMuted = Boolean(participant.isMuted ?? participant.isAudioMuted);
  const isCamOff = Boolean(participant.isCameraOff ?? participant.isVideoOff);

  const hasLiveVideo = Boolean(
    participant.stream &&
      !isCamOff &&
      participant.stream.getVideoTracks().some((t) => t.readyState === 'live')
  );

  // Always bind unmuted <audio> to participant.stream so remote voice plays even with camera OFF or on screen stage
  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;
    if (
      participant.stream &&
      participant.stream.getAudioTracks().some((t) => t.readyState === 'live')
    ) {
      audioEl.srcObject = participant.stream;
      audioEl.muted = false;
      audioEl.play().catch(() => {});
    } else {
      audioEl.srcObject = null;
    }
  }, [participant.stream]);

  // Bind muted <video> whenever participant.stream or hasLiveVideo updates
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (participant.stream && hasLiveVideo) {
      videoEl.srcObject = participant.stream;
      videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
    }
  }, [participant.stream, hasLiveVideo]);

  const isConnected =
    !participant.connectionState ||
    participant.connectionState === 'connected';

  return (
    <div
      data-testid={`remote-participant-tile-${participant.peerId || participant.id}`}
      className={`relative rounded-2xl bg-white border border-slate-200 shadow-2xs overflow-hidden flex flex-col items-center justify-center ${
        compact ? 'aspect-video w-full' : 'w-full h-full min-h-[220px]'
      }`}
    >
      {/* Dedicated unmuted audio element guarantees continuous remote speech playback */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      {/* Muted video element avoids double audio and satisfies browser autoplay policy */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={hasLiveVideo ? 'w-full h-full object-cover' : 'hidden'}
      />

      {!hasLiveVideo && (
        <div
          className={`flex flex-col items-center justify-center ${
            compact ? 'p-2 pb-7' : 'space-y-2.5 p-4'
          }`}
        >
          <div
            className={`${
              compact ? 'w-12 h-12 text-sm' : 'w-20 h-20 text-xl'
            } rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-[#111827] shadow-2xs`}
          >
            {getParticipantInitials(participant.name)}
          </div>
          {!compact && (
            <div className="text-center">
              <p className="text-xs font-semibold text-[#111827]">
                {participant.name}
              </p>
              <p className="text-[11px] text-[#6B7280] mt-0.5 inline-flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isConnected ? 'bg-emerald-500' : 'bg-amber-400 animate-pulse'
                  }`}
                />
                <span>
                  {participant.isScreenSharing
                    ? 'Presenting screen'
                    : isMuted
                    ? 'Microphone muted'
                    : 'Microphone active'}
                </span>
              </p>
            </div>
          )}
        </div>
      )}

      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between pointer-events-none">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/90 backdrop-blur-xs border border-slate-200 text-xs font-medium text-[#111827] truncate max-w-[190px]">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              isConnected ? 'bg-emerald-500' : 'bg-amber-400'
            }`}
          />
          <span className="truncate">{participant.name}</span>
        </span>
        {isMuted ? (
          <span
            title="Microphone muted"
            className="w-7 h-7 rounded-full bg-red-50 border border-red-200 text-red-600 flex items-center justify-center"
          >
            <MicOff className="w-3.5 h-3.5" />
          </span>
        ) : (
          <span
            title="Microphone active"
            className="w-7 h-7 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center"
          >
            <Mic className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
    </div>
  );
}

function RemoteScreenShareStage({
  presenter,
}: {
  presenter: RemoteParticipant;
}) {
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const hasStreamVideo = Boolean(
    presenter.stream &&
      (presenter.stream
        .getVideoTracks()
        .some((t) => t.readyState === 'live' && !t.muted) ||
        presenter.stream.getVideoTracks().some((t) => t.readyState === 'live'))
  );

  useEffect(() => {
    const videoEl = screenVideoRef.current;
    if (!videoEl) return;
    if (presenter.stream && hasStreamVideo) {
      videoEl.srcObject = presenter.stream;
      videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
    }
  }, [presenter.stream, hasStreamVideo]);

  return (
    <div
      data-testid="remote-screen-share-stage"
      className="lg:col-span-9 h-full rounded-2xl bg-slate-900 border border-slate-200 overflow-hidden relative flex items-center justify-center"
    >
      <video
        ref={screenVideoRef}
        autoPlay
        playsInline
        muted
        className={
          hasStreamVideo ? 'w-full h-full object-contain' : 'hidden'
        }
      />

      {!hasStreamVideo && (
        <div className="text-center space-y-2 px-6">
          <MonitorUp className="w-10 h-10 text-blue-400 mx-auto" />
          <p className="text-sm font-semibold text-white">
            {presenter.name} is presenting slides
          </p>
        </div>
      )}
      <div className="absolute top-3 left-3 px-3 py-1 rounded-md bg-white/90 backdrop-blur-xs border border-slate-200 text-xs font-semibold text-[#111827]">
        {presenter.name} is presenting their screen
      </div>
    </div>
  );
}

export default function LiveMeetingRoom({
  session,
  remoteParticipants: externalRemotes = [],
  onEndMeeting,
}: LiveMeetingRoomProps) {
  const [micOn, setMicOn] = useState<boolean>(session.initialMicEnabled);
  const [camOn, setCamOn] = useState<boolean>(session.initialCamEnabled);
  const [isScreenSharing, setIsScreenSharing] = useState<boolean>(false);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);

  const [infoBanner, setInfoBanner] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [isEnding, setIsEnding] = useState<boolean>(false);

  // Collapsible Right Drawer & Unread Chat Badge State
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('chat');
  const [chatInput, setChatInput] = useState<string>('');
  const [readMsgCount, setReadMsgCount] = useState<number>(0);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  // Real Multi-User WebRTC Mesh & Live Room Chat
  const {
    localPeerId,
    remoteParticipants: webrtcRemotes,
    roomMessages,
    sendChatMessage,
    leaveRoom,
  } = useWebRTCRoom({
    roomId: session.roomCode,
    localName: session.participantName,
    localStream,
    screenStream,
    isMuted: !micOn,
    isCameraOff: !camOn,
    isScreenSharing,
  });

  // Combine WebRTC remote peers with any optional external prop peers
  const remoteParticipants = useMemo<RemoteParticipant[]>(() => {
    if (externalRemotes.length === 0) return webrtcRemotes;
    return [
      ...webrtcRemotes,
      ...externalRemotes.filter(
        (ext) =>
          !webrtcRemotes.some(
            (w) => (w.peerId || w.id) === (ext.peerId || ext.id)
          )
      ),
    ];
  }, [webrtcRemotes, externalRemotes]);

  const {
    isRecording,
    isPaused,
    elapsedSec,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopAndGetBlob,
    attachAudioStream,
    detachAudioStream,
  } = useMeetingRecorder({
    meetingTitle: session.meetingTitle,
    roomCode: session.roomCode,
    participantName: session.participantName,
    localStream,
    screenStream,
    remoteParticipants,
  });

  // Keep remote participant audio streams wired into the Web Audio mixer
  useEffect(() => {
    for (const remote of remoteParticipants) {
      const pid = remote.peerId || remote.id;
      if (remote.stream && remote.stream.getAudioTracks().length > 0) {
        attachAudioStream(`remote-${pid}`, remote.stream);
      } else {
        detachAudioStream(`remote-${pid}`);
      }
    }
  }, [remoteParticipants, attachAudioStream, detachAudioStream]);

  // Auto-scroll chat container to bottom when new messages arrive or Chat drawer opens
  useEffect(() => {
    if (!isDrawerOpen || drawerTab !== 'chat') return;
    const timer = setTimeout(() => {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      setReadMsgCount(roomMessages.length);
    }, 30);
    return () => clearTimeout(timer);
  }, [roomMessages.length, isDrawerOpen, drawerTab]);

  const unreadChatCount =
    isDrawerOpen && drawerTab === 'chat'
      ? 0
      : Math.max(0, roomMessages.length - readMsgCount);

  // Initialize local camera/mic streams if enabled in lobby, and auto-start recording if configured
  useEffect(() => {
    let mounted = true;

    async function initRoomMedia() {
      if (
        (session.initialMicEnabled || session.initialCamEnabled) &&
        typeof navigator !== 'undefined' &&
        navigator.mediaDevices?.getUserMedia
      ) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: session.initialMicEnabled,
            video: session.initialCamEnabled
              ? { width: { ideal: 1280 }, height: { ideal: 720 } }
              : false,
          });
          if (!mounted) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          localStreamRef.current = stream;
          setLocalStream(stream);
          setMicOn(stream.getAudioTracks().length > 0);
          setCamOn(stream.getVideoTracks().length > 0);
        } catch {
          if (mounted) {
            setMicOn(false);
            setCamOn(false);
          }
        }
      }

      if (mounted && session.autoRecord) {
        setTimeout(() => {
          if (mounted) {
            startRecording();
          }
        }, 120);
      }
    }

    void initRoomMedia();

    return () => {
      mounted = false;
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
    };
  }, [
    session.initialMicEnabled,
    session.initialCamEnabled,
    session.autoRecord,
    startRecording,
  ]);

  // Sync local camera `<video>` element
  useEffect(() => {
    if (
      camOn &&
      localVideoRef.current &&
      localStream &&
      localStream.getVideoTracks().length > 0
    ) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [camOn, localStream, isScreenSharing]);

  // Sync local screen share `<video>` element
  useEffect(() => {
    if (
      isScreenSharing &&
      screenVideoRef.current &&
      screenStream &&
      screenStream.getVideoTracks().length > 0
    ) {
      screenVideoRef.current.srcObject = screenStream;
    }
  }, [isScreenSharing, screenStream]);

  const handleToggleMic = async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setInfoBanner(
        'No microphone hardware detected on this device — continuing in Listener / Screen-Share mode.'
      );
      return;
    }

    const currentAudioTracks = localStreamRef.current?.getAudioTracks() || [];
    if (micOn && currentAudioTracks.length > 0) {
      currentAudioTracks.forEach((t) => {
        t.enabled = false;
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      setMicOn(false);
      setLocalStream(
        localStreamRef.current
          ? new MediaStream(localStreamRef.current.getTracks())
          : null
      );
      return;
    }

    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
      const track = audioStream.getAudioTracks()[0];
      if (track) {
        const nextStream = new MediaStream([
          ...(localStreamRef.current ? localStreamRef.current.getTracks() : []),
          track,
        ]);
        localStreamRef.current = nextStream;
        setLocalStream(nextStream);
        setMicOn(true);
      }
    } catch {
      setMicOn(false);
      setInfoBanner(
        'Microphone unavailable or permission denied — continuing without mic audio.'
      );
    }
  };

  const handleToggleCam = async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setInfoBanner(
        'No camera hardware detected on this device — your avatar tile is displayed.'
      );
      return;
    }

    const currentVideoTracks = localStreamRef.current?.getVideoTracks() || [];
    if (camOn && currentVideoTracks.length > 0) {
      currentVideoTracks.forEach((t) => {
        t.enabled = false;
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      setCamOn(false);
      setLocalStream(
        localStreamRef.current
          ? new MediaStream(localStreamRef.current.getTracks())
          : null
      );
      return;
    }

    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const track = videoStream.getVideoTracks()[0];
      if (track) {
        const nextStream = new MediaStream([
          ...(localStreamRef.current ? localStreamRef.current.getTracks() : []),
          track,
        ]);
        localStreamRef.current = nextStream;
        setLocalStream(nextStream);
        setCamOn(true);
      }
    } catch {
      setCamOn(false);
      setInfoBanner(
        'Camera unavailable or permission denied — your avatar tile is displayed.'
      );
    }
  };

  const stopScreenShare = () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    setScreenStream(null);
    setIsScreenSharing(false);
  };

  const handleToggleScreenShare = async () => {
    if (isScreenSharing) {
      stopScreenShare();
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getDisplayMedia
    ) {
      setInfoBanner(
        'Screen sharing is restricted in embedded previews—it works automatically on localhost or a deployed tab.'
      );
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      const videoTrack = displayStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopScreenShare();
        };
      }
      screenStreamRef.current = displayStream;
      setScreenStream(displayStream);
      setIsScreenSharing(true);
      setInfoBanner(null);
    } catch {
      setInfoBanner(
        'Screen sharing is restricted in embedded previews—it works automatically on localhost or a deployed tab.'
      );
    }
  };

  const handleCopyRoomInvite = async () => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://conclude.ai';
    const inviteUrl = `${origin}?room=${session.roomCode}`;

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
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const handleSendChatMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed) return;
    setChatInput('');
    await sendChatMessage(trimmed);
    setReadMsgCount(roomMessages.length + 1);
  };

  const handleEndMeetingClick = async () => {
    if (isEnding) return;
    setIsEnding(true);

    try {
      let recordingResult: StopRecorderResult | null = null;
      if (isRecording || elapsedSec > 0) {
        recordingResult = await stopAndGetBlob();
      }

      // Cleanly leave WebRTC room and close all peer connections
      await leaveRoom();

      // Stop every active MediaStreamTrack immediately
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      setLocalStream(null);
      setScreenStream(null);

      await onEndMeeting(recordingResult);
    } finally {
      setIsEnding(false);
    }
  };

  const totalParticipantsCount = 1 + remoteParticipants.length;
  const localInitials = getParticipantInitials(session.participantName);
  const remoteScreenSharer = remoteParticipants.find((r) => r.isScreenSharing);

  const renderLocalTile = (compact = false) => (
    <div
      data-testid="local-participant-tile"
      className={`relative rounded-2xl bg-white border border-slate-200 shadow-2xs overflow-hidden flex flex-col items-center justify-center ${
        compact ? 'aspect-video w-full' : 'w-full h-full min-h-[240px]'
      }`}
    >
      {camOn && localStream && localStream.getVideoTracks().length > 0 ? (
        <video
          ref={localVideoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover -scale-x-100"
        />
      ) : (
        <div
          className={`flex flex-col items-center justify-center ${
            compact ? 'p-2 pb-7' : 'space-y-3 p-6'
          }`}
        >
          <div
            className={`${
              compact ? 'w-12 h-12 text-sm' : 'w-24 h-24 text-2xl'
            } rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-[#111827] shadow-2xs`}
          >
            {localInitials}
          </div>
          {!compact && (
            <div className="text-center">
              <p className="text-sm font-semibold text-[#111827]">
                {session.participantName} (You)
              </p>
              <p className="text-xs text-[#6B7280] mt-0.5">
                {micOn ? 'Microphone active' : 'Microphone muted'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Bottom Name & Mic Badge */}
      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between pointer-events-none">
        <span className="px-2.5 py-1 rounded-md bg-white/90 backdrop-blur-xs border border-slate-200 text-xs font-medium text-[#111827] truncate max-w-[200px]">
          {session.participantName} (You)
        </span>
        {!micOn ? (
          <span
            title="Microphone muted"
            className="w-7 h-7 rounded-full bg-red-50 border border-red-200 text-red-600 flex items-center justify-center"
          >
            <MicOff className="w-3.5 h-3.5" />
          </span>
        ) : (
          <span
            title="Microphone active"
            className="w-7 h-7 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center"
          >
            <Mic className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div className="h-screen w-full bg-slate-50 text-[#111827] flex flex-col overflow-hidden select-none">
      {/* TOP HEADER BAR */}
      <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
        {/* Left: Meeting Title + Clickable Room Code Pill */}
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-sm sm:text-base font-bold text-[#111827] truncate">
            {session.meetingTitle}
          </h1>
          <button
            type="button"
            onClick={() => void handleCopyRoomInvite()}
            title="Click to copy meeting invite link"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-medium border transition-colors cursor-pointer shrink-0 ${
              copiedCode
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 hover:bg-slate-200/70 text-[#374151] border-slate-200'
            }`}
          >
            <span>{session.roomCode}</span>
            {copiedCode ? (
              <>
                <Check className="w-3 h-3 text-emerald-600" />
                <span className="font-sans font-semibold">Copied!</span>
              </>
            ) : (
              <Copy className="w-3 h-3 text-gray-400" />
            )}
          </button>
        </div>

        {/* Right: Live Recording Status Badge + Participant Count */}
        <div className="flex items-center gap-2.5 shrink-0">
          {isRecording ? (
            isPaused ? (
              <span
                data-testid="recording-status-badge"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-semibold bg-amber-50 text-amber-700 border border-amber-200 tabular-nums"
              >
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                Paused · {formatTimestamp(elapsedSec)}
              </span>
            ) : (
              <span
                data-testid="recording-status-badge"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-semibold bg-red-50 text-red-700 border border-red-200 tabular-nums"
              >
                <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse" />
                ● REC {formatTimestamp(elapsedSec)}
              </span>
            )
          ) : (
            <span
              data-testid="recording-status-badge"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-slate-100 text-[#6B7280] border border-slate-200"
            >
              Not Recording
            </span>
          )}

          <button
            type="button"
            data-testid="participant-count-button"
            onClick={() => {
              setDrawerTab('people');
              setIsDrawerOpen((prev) =>
                prev && drawerTab === 'people' ? false : true
              );
            }}
            aria-label="Toggle participants list"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200/70 text-[#374151] border border-slate-200 transition-colors cursor-pointer"
          >
            <Users className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{totalParticipantsCount}</span>
          </button>
        </div>
      </header>

      {/* Dismissible Info Banner (e.g., if Screen Share is blocked in embedded iframe or hardware missing) */}
      {infoBanner && (
        <div
          role="status"
          className="mx-auto mt-3 max-w-2xl px-4 py-2.5 rounded-xl bg-white border border-slate-200 shadow-sm flex items-center justify-between gap-3 text-xs text-[#374151]"
        >
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-[#2563EB] shrink-0" />
            <span>{infoBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setInfoBanner(null)}
            aria-label="Dismiss notice"
            className="p-1 text-gray-400 hover:text-gray-700 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MAIN STAGE AREA + COLLAPSIBLE RIGHT DRAWER */}
      <div className="flex-1 min-h-0 flex overflow-hidden p-4 sm:p-6 gap-4">
        {/* Main Stage */}
        <div className="flex-1 min-w-0 h-full flex flex-col">
          {isScreenSharing && screenStream ? (
            /* LOCAL PRESENTATION / SCREEN SHARE VIEW */
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-9 h-full rounded-2xl bg-slate-900 border border-slate-200 overflow-hidden relative flex items-center justify-center">
                <video
                  ref={screenVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-contain"
                />
                <div className="absolute top-3 left-3 px-3 py-1 rounded-md bg-white/90 backdrop-blur-xs border border-slate-200 text-xs font-semibold text-[#111827]">
                  You are presenting your screen
                </div>
              </div>

              {/* Compact Right Strip of Participant Tiles */}
              <div className="lg:col-span-3 h-full overflow-y-auto space-y-3 pr-1">
                {renderLocalTile(true)}
                {remoteParticipants.map((remote) => (
                  <RemoteVideoTile
                    key={remote.peerId || remote.id}
                    participant={remote}
                    compact
                  />
                ))}
              </div>
            </div>
          ) : remoteScreenSharer ? (
            /* REMOTE PRESENTATION / SCREEN SHARE VIEW */
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
              <RemoteScreenShareStage presenter={remoteScreenSharer} />

              {/* Compact Right Strip of Participant Tiles */}
              <div className="lg:col-span-3 h-full overflow-y-auto space-y-3 pr-1">
                {renderLocalTile(true)}
                {remoteParticipants.map((remote) => (
                  <RemoteVideoTile
                    key={remote.peerId || remote.id}
                    participant={remote}
                    compact
                  />
                ))}
              </div>
            </div>
          ) : (
            /* NORMAL MULTI-PARTICIPANT GRID VIEW */
            <div
              className={`flex-1 min-h-0 grid gap-4 ${
                remoteParticipants.length === 0
                  ? 'grid-cols-1 max-w-4xl mx-auto w-full'
                  : remoteParticipants.length === 1
                  ? 'grid-cols-1 md:grid-cols-2'
                  : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {renderLocalTile(false)}
              {remoteParticipants.map((remote) => (
                <RemoteVideoTile
                  key={remote.peerId || remote.id}
                  participant={remote}
                />
              ))}
            </div>
          )}
        </div>

        {/* COLLAPSIBLE RIGHT DRAWER (Chat & People) */}
        {isDrawerOpen && (
          <aside
            aria-label="Meeting sidebar drawer"
            className="w-80 sm:w-88 h-full bg-white border border-slate-200 rounded-2xl shadow-sm flex flex-col overflow-hidden shrink-0"
          >
            {/* 2-Tab Switcher Header */}
            <div className="p-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-[#F9FAFB]">
              <div className="grid grid-cols-2 gap-1 p-1 bg-white border border-slate-200 rounded-xl flex-1">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab('chat');
                    setReadMsgCount(roomMessages.length);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    drawerTab === 'chat'
                      ? 'bg-[#111827] text-white'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Chat
                  {unreadChatCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#2563EB] text-white text-[10px] font-bold leading-none">
                      {unreadChatCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('people')}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    drawerTab === 'people'
                      ? 'bg-[#111827] text-white'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  People ({totalParticipantsCount})
                </button>
              </div>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(false)}
                aria-label="Close drawer"
                className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawerTab === 'chat' ? (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {roomMessages.length === 0 ? (
                    <div className="py-12 text-center space-y-1">
                      <p className="text-xs font-medium text-[#6B7280]">
                        No messages yet
                      </p>
                      <p className="text-[11px] text-gray-400">
                        Messages sent here are synced live across everyone in the
                        room.
                      </p>
                    </div>
                  ) : (
                    roomMessages.map((msg) => {
                      const isLocalSender = msg.senderId === localPeerId;
                      return (
                        <div
                          key={msg.id}
                          className={`p-3 rounded-xl border space-y-1 ${
                            isLocalSender
                              ? 'bg-blue-50/50 border-blue-200/80'
                              : 'bg-[#F9FAFB] border-slate-200/80'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-[#111827]">
                              {msg.senderName}
                              {isLocalSender ? ' (You)' : ''}
                            </span>
                            <span className="font-mono text-[#6B7280]">
                              {msg.timestamp}
                            </span>
                          </div>
                          <p className="text-xs text-[#374151] leading-relaxed break-words">
                            {msg.text}
                          </p>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatBottomRef} data-testid="chat-bottom-anchor" />
                </div>

                <form
                  onSubmit={(e) => void handleSendChatMessage(e)}
                  className="p-3 border-t border-slate-200 flex items-center gap-2 bg-white"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Send a message..."
                    aria-label="Send in-meeting chat message"
                    className="flex-1 bg-[#F9FAFB] border border-slate-200 focus:border-[#111827] focus:bg-white focus:outline-hidden rounded-xl px-3 py-2 text-xs text-[#111827] placeholder:text-gray-400"
                  />
                  <button
                    type="submit"
                    disabled={!chatInput.trim()}
                    aria-label="Send message"
                    className="p-2 rounded-xl bg-[#111827] hover:bg-gray-800 disabled:opacity-40 text-white transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            ) : (
              /* PEOPLE TAB */
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#F9FAFB] border border-slate-200">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-white border border-slate-200 flex items-center justify-center text-xs font-bold text-[#111827] shrink-0">
                      {localInitials}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#111827] truncate">
                        {session.participantName} (You)
                      </p>
                      <p className="text-[11px] text-[#6B7280]">
                        {isScreenSharing ? 'Presenting screen' : 'In meeting'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-gray-500">
                    {micOn ? (
                      <Mic className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <MicOff className="w-3.5 h-3.5 text-red-500" />
                    )}
                    {camOn ? (
                      <Video className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <VideoOff className="w-3.5 h-3.5 text-gray-400" />
                    )}
                  </div>
                </div>

                {remoteParticipants.map((remote) => {
                  const isMuted = Boolean(
                    remote.isMuted ?? remote.isAudioMuted
                  );
                  const isCamOff = Boolean(
                    remote.isCameraOff ?? remote.isVideoOff
                  );
                  return (
                    <div
                      key={remote.peerId || remote.id}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-[#F9FAFB] border border-slate-200"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-white border border-slate-200 flex items-center justify-center text-xs font-bold text-[#111827] shrink-0">
                          {getParticipantInitials(remote.name)}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#111827] truncate">
                            {remote.name}
                          </p>
                          <p className="text-[11px] text-[#6B7280]">
                            {remote.isScreenSharing
                              ? 'Presenting screen'
                              : 'Connected'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 text-gray-500">
                        {isMuted ? (
                          <MicOff className="w-3.5 h-3.5 text-red-500" />
                        ) : (
                          <Mic className="w-3.5 h-3.5 text-emerald-600" />
                        )}
                        {isCamOff ? (
                          <VideoOff className="w-3.5 h-3.5 text-gray-400" />
                        ) : (
                          <Video className="w-3.5 h-3.5 text-emerald-600" />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* BOTTOM FLOATING CONTROL BAR (Google Meet style) */}
      <footer className="pb-5 pt-1 px-4 flex items-center justify-center shrink-0">
        <div className="bg-white border border-slate-200 shadow-lg rounded-full px-4 py-2.5 flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
          {/* Mic Toggle */}
          <button
            type="button"
            onClick={() => void handleToggleMic()}
            aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
            title={micOn ? 'Mute microphone' : 'Unmute microphone'}
            className={`w-10 h-10 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
              micOn
                ? 'bg-slate-100 hover:bg-slate-200 text-[#111827] border-slate-200'
                : 'bg-red-50 hover:bg-red-100 text-red-600 border-red-200'
            }`}
          >
            {micOn ? (
              <Mic className="w-4 h-4" />
            ) : (
              <MicOff className="w-4 h-4" />
            )}
          </button>

          {/* Camera Toggle */}
          <button
            type="button"
            onClick={() => void handleToggleCam()}
            aria-label={camOn ? 'Turn off camera' : 'Turn on camera'}
            title={camOn ? 'Turn off camera' : 'Turn on camera'}
            className={`w-10 h-10 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
              camOn
                ? 'bg-slate-100 hover:bg-slate-200 text-[#111827] border-slate-200'
                : 'bg-red-50 hover:bg-red-100 text-red-600 border-red-200'
            }`}
          >
            {camOn ? (
              <Video className="w-4 h-4" />
            ) : (
              <VideoOff className="w-4 h-4" />
            )}
          </button>

          {/* Share Screen Toggle */}
          <button
            type="button"
            onClick={() => void handleToggleScreenShare()}
            aria-label={
              isScreenSharing ? 'Stop screen sharing' : 'Share screen'
            }
            title={
              isScreenSharing ? 'Stop presenting screen' : 'Present screen or slides'
            }
            className={`inline-flex items-center gap-1.5 px-3.5 h-10 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
              isScreenSharing
                ? 'bg-blue-50 text-[#2563EB] border-blue-200'
                : 'bg-slate-100 hover:bg-slate-200 text-[#111827] border-slate-200'
            }`}
          >
            {isScreenSharing ? (
              <>
                <MonitorOff className="w-4 h-4" />
                <span className="hidden sm:inline">Stop Sharing</span>
              </>
            ) : (
              <>
                <MonitorUp className="w-4 h-4" />
                <span className="hidden sm:inline">Share Screen</span>
              </>
            )}
          </button>

          {/* Record / Pause / Resume Toggle */}
          {!isRecording ? (
            <button
              type="button"
              onClick={startRecording}
              aria-label="Start recording meeting"
              className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-full text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-[#111827] border border-slate-200 transition-colors cursor-pointer"
            >
              <CircleDot className="w-4 h-4 text-red-600" />
              <span>Record</span>
            </button>
          ) : isPaused ? (
            <button
              type="button"
              onClick={resumeRecording}
              aria-label="Resume recording"
              className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-full text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Resume Rec</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={pauseRecording}
              aria-label="Pause recording"
              className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-full text-xs font-semibold bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 transition-colors cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Pause Rec</span>
            </button>
          )}

          {/* Chat & People Drawer Toggle with Unread Numeric Badge */}
          <button
            type="button"
            onClick={() => {
              setIsDrawerOpen((prev) => {
                const nextOpen = !prev;
                if (nextOpen && drawerTab === 'chat') {
                  setReadMsgCount(roomMessages.length);
                }
                return nextOpen;
              });
            }}
            aria-label="Toggle chat and participants drawer"
            title="Chat & People"
            className={`relative w-10 h-10 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
              isDrawerOpen
                ? 'bg-blue-50 text-[#2563EB] border-blue-200'
                : 'bg-slate-100 hover:bg-slate-200 text-[#111827] border-slate-200'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            {unreadChatCount > 0 && (
              <span
                data-testid="unread-chat-badge"
                className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-bold flex items-center justify-center shadow-2xs"
              >
                {unreadChatCount > 9 ? '9+' : unreadChatCount}
              </span>
            )}
          </button>

          {/* Red End Meeting Button */}
          <button
            type="button"
            disabled={isEnding}
            onClick={() => void handleEndMeetingClick()}
            className="inline-flex items-center gap-2 px-5 h-10 rounded-full text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white shadow-xs transition-colors cursor-pointer"
          >
            {isEnding ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <PhoneOff className="w-4 h-4" />
                <span>End Meeting</span>
              </>
            )}
          </button>
        </div>
      </footer>
    </div>
  );
}
