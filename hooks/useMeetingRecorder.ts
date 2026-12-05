'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import {
  RemoteParticipant,
  formatTimestamp,
  getParticipantInitials,
} from '@/lib/types';

export interface StopRecorderResult {
  blob: Blob;
  mimeType: string;
  durationSec: number;
}

export interface UseMeetingRecorderOptions {
  meetingTitle: string;
  roomCode: string;
  participantName: string;
  localStream: MediaStream | null;
  screenStream: MediaStream | null;
  remoteParticipants?: RemoteParticipant[];
}

export interface UseMeetingRecorderReturn {
  isRecording: boolean;
  isPaused: boolean;
  elapsedSec: number;
  startRecording: () => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopAndGetBlob: () => Promise<StopRecorderResult>;
  attachAudioStream: (id: string, stream: MediaStream) => void;
  detachAudioStream: (id: string) => void;
}

const CANVAS_WIDTH = 960;
const CANVAS_HEIGHT = 540;
const COMPOSITOR_FPS = 6;
const COMPOSITOR_INTERVAL_MS = 166; // ~6 FPS
const VIDEO_BITRATE_BPS = 250_000; // 250 kbps (crisp slide OCR + compact files)
const AUDIO_BITRATE_BPS = 32_000; // 32 kbps Opus speech

function selectSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'video/webm';
  const candidates = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
    'video/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
  ];
  for (const mime of candidates) {
    if (
      typeof MediaRecorder.isTypeSupported === 'function' &&
      MediaRecorder.isTypeSupported(mime)
    ) {
      return mime;
    }
  }
  return 'video/webm';
}

function isVideoElementReady(video: HTMLVideoElement | null): video is HTMLVideoElement {
  return Boolean(
    video &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
  );
}

/**
 * Draws a video frame preserving its exact aspect ratio (clean letterbox/contain fit)
 * so shared slides, diagrams, and charts are never stretched or cropped.
 */
function drawVideoContain(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  bgColor = '#0F172A'
) {
  ctx.fillStyle = bgColor;
  ctx.fillRect(boxX, boxY, boxW, boxH);

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return;

  const videoAspect = vw / vh;
  const boxAspect = boxW / boxH;

  let drawW = boxW;
  let drawH = boxH;
  let drawX = boxX;
  let drawY = boxY;

  if (videoAspect > boxAspect) {
    drawW = boxW;
    drawH = boxW / videoAspect;
    drawY = boxY + (boxH - drawH) / 2;
  } else {
    drawH = boxH;
    drawW = boxH * videoAspect;
    drawX = boxX + (boxW - drawW) / 2;
  }

  ctx.drawImage(video, drawX, drawY, drawW, drawH);
}

export function useMeetingRecorder({
  meetingTitle,
  roomCode,
  participantName,
  localStream,
  screenStream,
  remoteParticipants = [],
}: UseMeetingRecorderOptions): UseMeetingRecorderReturn {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Latest props in refs so the 6 FPS canvas compositor NEVER reads stale closures
  const stateRef = useRef({
    meetingTitle,
    roomCode,
    participantName,
    localStream,
    screenStream,
    remoteParticipants,
    elapsedSec: 0,
  });

  useEffect(() => {
    stateRef.current = {
      meetingTitle,
      roomCode,
      participantName,
      localStream,
      screenStream,
      remoteParticipants,
      elapsedSec,
    };
  }, [
    meetingTitle,
    roomCode,
    participantName,
    localStream,
    screenStream,
    remoteParticipants,
    elapsedSec,
  ]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null
  );
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Hidden DOM-mounted container so Chromium never throttles offscreen <video> frame decoders
  const hiddenContainerRef = useRef<HTMLDivElement | null>(null);
  const camVideoElRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoElRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideosMapRef = useRef<Map<string, HTMLVideoElement>>(new Map());

  // Web Audio API mixer refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const sourceNodesMapRef = useRef<Map<string, MediaStreamAudioSourceNode>>(
    new Map()
  );
  const silentOscRef = useRef<OscillatorNode | null>(null);

  const ensureHiddenContainer = useCallback((): HTMLDivElement | null => {
    if (typeof document === 'undefined' || !document.body) return null;
    if (
      hiddenContainerRef.current &&
      document.body.contains(hiddenContainerRef.current)
    ) {
      return hiddenContainerRef.current;
    }
    const container = document.createElement('div');
    container.setAttribute('aria-hidden', 'true');
    container.setAttribute('data-conclude-recorder-sink', 'true');
    container.style.position = 'fixed';
    container.style.bottom = '0';
    container.style.right = '0';
    container.style.width = '2px';
    container.style.height = '2px';
    container.style.opacity = '0.01';
    container.style.pointerEvents = 'none';
    container.style.zIndex = '-1';
    container.style.overflow = 'hidden';
    document.body.appendChild(container);
    hiddenContainerRef.current = container;
    return container;
  }, []);

  const createMountedHelperVideo = useCallback((): HTMLVideoElement | null => {
    const container = ensureHiddenContainer();
    if (!container || typeof document === 'undefined') return null;

    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('muted', '');
    v.style.width = '2px';
    v.style.height = '2px';

    const triggerPlay = () => {
      v.play().catch(() => {});
    };
    v.onloadedmetadata = triggerPlay;
    v.oncanplay = triggerPlay;

    container.appendChild(v);
    return v;
  }, [ensureHiddenContainer]);

  const removeHiddenContainer = useCallback(() => {
    if (camVideoElRef.current) {
      camVideoElRef.current.srcObject = null;
      camVideoElRef.current = null;
    }
    if (screenVideoElRef.current) {
      screenVideoElRef.current.srcObject = null;
      screenVideoElRef.current = null;
    }
    remoteVideosMapRef.current.forEach((vid) => {
      vid.srcObject = null;
    });
    remoteVideosMapRef.current.clear();

    if (hiddenContainerRef.current) {
      try {
        hiddenContainerRef.current.remove();
      } catch {
        // Ignore DOM removal errors
      }
      hiddenContainerRef.current = null;
    }
  }, []);

  // Keep DOM-mounted helper <video> synced with local camera stream
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (localStream && localStream.getVideoTracks().length > 0) {
      if (!camVideoElRef.current) {
        camVideoElRef.current = createMountedHelperVideo();
      }
      const camVideo = camVideoElRef.current;
      if (camVideo) {
        camVideo.muted = true;
        camVideo.playsInline = true;
        camVideo.autoplay = true;
        if (camVideo.srcObject !== localStream) {
          camVideo.srcObject = localStream;
        }
        camVideo.play().catch(() => {});
      }
    } else if (camVideoElRef.current) {
      camVideoElRef.current.srcObject = null;
    }
  }, [localStream, createMountedHelperVideo]);

  // Keep DOM-mounted helper <video> synced with local screen share stream
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (screenStream && screenStream.getVideoTracks().length > 0) {
      if (!screenVideoElRef.current) {
        screenVideoElRef.current = createMountedHelperVideo();
      }
      const scrVideo = screenVideoElRef.current;
      if (scrVideo) {
        scrVideo.muted = true;
        scrVideo.playsInline = true;
        scrVideo.autoplay = true;
        if (scrVideo.srcObject !== screenStream) {
          scrVideo.srcObject = screenStream;
        }
        scrVideo.play().catch(() => {});
      }
    } else if (screenVideoElRef.current) {
      screenVideoElRef.current.srcObject = null;
    }
  }, [screenStream, createMountedHelperVideo]);

  // Keep DOM-mounted helper <video> elements synced for remote participants (remote screen shares & cameras)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const map = remoteVideosMapRef.current;
    const activeIds = new Set<string>();

    for (const remote of remoteParticipants) {
      const pid = remote.peerId || remote.id;
      activeIds.add(pid);
      const hasVideo =
        remote.stream &&
        remote.stream.getVideoTracks().some((t) => t.readyState === 'live');
      if (hasVideo && remote.stream) {
        let vid = map.get(pid);
        if (!vid) {
          const created = createMountedHelperVideo();
          if (created) {
            map.set(pid, created);
            vid = created;
          }
        }
        if (vid) {
          vid.muted = true;
          vid.playsInline = true;
          vid.autoplay = true;
          if (vid.srcObject !== remote.stream) {
            vid.srcObject = remote.stream;
          }
          vid.play().catch(() => {});
        }
      } else {
        const vid = map.get(pid);
        if (vid) {
          vid.srcObject = null;
        }
      }
    }

    for (const [pid, vid] of map.entries()) {
      if (!activeIds.has(pid)) {
        vid.srcObject = null;
        try {
          vid.remove();
        } catch {
          // Ignore
        }
        map.delete(pid);
      }
    }
  }, [remoteParticipants, createMountedHelperVideo]);

  const attachAudioStream = useCallback((id: string, stream: MediaStream) => {
    const audioCtx = audioCtxRef.current;
    const audioDest = audioDestRef.current;
    if (!audioCtx || !audioDest) return;
    if (stream.getAudioTracks().length === 0) return;

    const existing = sourceNodesMapRef.current.get(id);
    if (existing) {
      try {
        existing.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      sourceNodesMapRef.current.delete(id);
    }

    try {
      const sourceNode = audioCtx.createMediaStreamSource(stream);
      sourceNode.connect(audioDest);
      sourceNodesMapRef.current.set(id, sourceNode);
    } catch {
      // Ignore invalid stream attachment errors
    }
  }, []);

  const detachAudioStream = useCallback((id: string) => {
    const existing = sourceNodesMapRef.current.get(id);
    if (existing) {
      try {
        existing.disconnect();
      } catch {
        // Ignore
      }
      sourceNodesMapRef.current.delete(id);
    }
  }, []);

  // Automatically attach/update local microphone stream in the audio mixer when active
  useEffect(() => {
    if (!isRecording) return;
    if (localStream && localStream.getAudioTracks().length > 0) {
      attachAudioStream('local-mic', localStream);
    } else {
      detachAudioStream('local-mic');
    }
  }, [localStream, isRecording, attachAudioStream, detachAudioStream]);

  // Automatically attach/update screen share system audio in the audio mixer when active
  useEffect(() => {
    if (!isRecording) return;
    if (screenStream && screenStream.getAudioTracks().length > 0) {
      attachAudioStream('local-screen-audio', screenStream);
    } else {
      detachAudioStream('local-screen-audio');
    }
  }, [screenStream, isRecording, attachAudioStream, detachAudioStream]);

  // Automatically attach/detach every remote participant's audio stream in the Web Audio mixer
  useEffect(() => {
    if (!isRecording) return;
    const activeAudioKeys = new Set<string>();

    for (const remote of remoteParticipants) {
      const pid = remote.peerId || remote.id;
      const key = `remote-${pid}`;
      if (
        remote.stream &&
        remote.stream.getAudioTracks().some((t) => t.readyState === 'live')
      ) {
        activeAudioKeys.add(key);
        attachAudioStream(key, remote.stream);
      } else {
        detachAudioStream(key);
      }
    }

    for (const existingKey of Array.from(sourceNodesMapRef.current.keys())) {
      if (
        existingKey.startsWith('remote-') &&
        !activeAudioKeys.has(existingKey)
      ) {
        detachAudioStream(existingKey);
      }
    }
  }, [remoteParticipants, isRecording, attachAudioStream, detachAudioStream]);

  // Elapsed timer interval while recording and not paused
  useEffect(() => {
    if (!isRecording || isPaused) {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
      return;
    }

    timerIntervalRef.current = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);

    return () => {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
    };
  }, [isRecording, isPaused]);

  const drawCompositorFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const {
      meetingTitle: curTitle,
      roomCode: curRoom,
      participantName: curName,
      localStream: curLocal,
      screenStream: curScreen,
      remoteParticipants: curRemotes,
      elapsedSec: curSec,
    } = stateRef.current;

    const W = canvas.width;
    const H = canvas.height;
    const FOOTER_H = 36;
    const STAGE_H = H - FOOTER_H;

    // Clean Light Mode slate background
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, W, H);

    // Priority 1: Active Local Screen Share
    const hasLocalScreen = Boolean(
      curScreen &&
        curScreen
          .getVideoTracks()
          .some((t) => t.readyState === 'live' && t.enabled)
    );

    // Priority 2: Active Remote Screen Share
    const remotePresenter = curRemotes.find((r) => {
      const pid = r.peerId || r.id;
      const vid = remoteVideosMapRef.current.get(pid) || null;
      return (
        r.isScreenSharing &&
        isVideoElementReady(vid) &&
        r.stream?.getVideoTracks().some((t) => t.readyState === 'live')
      );
    });

    if (hasLocalScreen && isVideoElementReady(screenVideoElRef.current)) {
      drawVideoContain(
        ctx,
        screenVideoElRef.current,
        0,
        0,
        W,
        STAGE_H,
        '#0F172A'
      );
    } else if (remotePresenter) {
      const pid = remotePresenter.peerId || remotePresenter.id;
      const remoteVid = remoteVideosMapRef.current.get(pid) || null;
      if (isVideoElementReady(remoteVid)) {
        drawVideoContain(ctx, remoteVid, 0, 0, W, STAGE_H, '#0F172A');
      }
    } else {
      // Priority 3: Active camera grid (local + remote cameras)
      const hasLocalCam = Boolean(
        curLocal &&
          curLocal
            .getVideoTracks()
            .some((t) => t.readyState === 'live' && t.enabled) &&
          isVideoElementReady(camVideoElRef.current)
      );

      const activeVideoTiles: {
        name: string;
        videoEl: HTMLVideoElement | null;
      }[] = [
        {
          name: `${curName || 'Host'} (You)`,
          videoEl: hasLocalCam ? camVideoElRef.current : null,
        },
        ...curRemotes.map((r) => {
          const pid = r.peerId || r.id;
          const vid = remoteVideosMapRef.current.get(pid) || null;
          const isLive = Boolean(
            !r.isCameraOff &&
              !r.isVideoOff &&
              isVideoElementReady(vid) &&
              r.stream?.getVideoTracks().some((t) => t.readyState === 'live')
          );
          return {
            name: r.name,
            videoEl: isLive ? vid : null,
          };
        }),
      ];

      const anyCameraFeedActive = activeVideoTiles.some(
        (t) => t.videoEl !== null
      );

      if (anyCameraFeedActive && activeVideoTiles.length === 1) {
        if (activeVideoTiles[0].videoEl) {
          drawVideoContain(
            ctx,
            activeVideoTiles[0].videoEl,
            0,
            0,
            W,
            STAGE_H,
            '#0F172A'
          );
        }
      } else if (anyCameraFeedActive && activeVideoTiles.length > 1) {
        const tiles = activeVideoTiles.slice(0, 4);
        const cols = 2;
        const rows = tiles.length <= 2 ? 1 : 2;
        const pad = 16;
        const availW = W - pad * (cols + 1);
        const availH = STAGE_H - pad * (rows + 1);
        const tileW = availW / cols;
        const tileH = availH / rows;

        tiles.forEach((tile, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const x = pad + col * (tileW + pad);
          const y = pad + row * (tileH + pad);

          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = '#E2E8F0';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(x, y, tileW, tileH, 12);
          ctx.fill();
          ctx.stroke();

          if (tile.videoEl && isVideoElementReady(tile.videoEl)) {
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(x, y, tileW, tileH, 12);
            ctx.clip();
            drawVideoContain(ctx, tile.videoEl, x, y, tileW, tileH, '#0F172A');
            ctx.restore();
          } else {
            const cx = x + tileW / 2;
            const cy = y + tileH / 2 - 8;
            ctx.fillStyle = '#F1F5F9';
            ctx.strokeStyle = '#CBD5E1';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(cx, cy, 32, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#0F172A';
            ctx.font = 'bold 18px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(getParticipantInitials(tile.name), cx, cy);
          }

          // Name pill at bottom-left of tile
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.fillRect(x + 10, y + tileH - 30, 155, 22);
          ctx.fillStyle = '#0F172A';
          ctx.font = '600 11px sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(tile.name.slice(0, 22), x + 16, y + tileH - 19);
        });
      } else {
        // Priority 4: Fallback Light Mode participant avatar canvas ONLY when no screen share or camera is live
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(84, 56, W - 168, STAGE_H - 112, 18);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#2563EB';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText('CONCLUDE AI · LIVE MEETING SESSION', W / 2, 114);

        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 26px sans-serif';
        ctx.fillText(curTitle.slice(0, 48), W / 2, 156);

        const allPeople = [
          { name: curName || 'Host' },
          ...curRemotes.map((r) => ({ name: r.name })),
        ].slice(0, 6);

        const spacing = 114;
        const startX = W / 2 - ((allPeople.length - 1) * spacing) / 2;

        allPeople.forEach((person, idx) => {
          const cx = startX + idx * spacing;
          const cy = 266;

          ctx.fillStyle = '#F1F5F9';
          ctx.strokeStyle = '#CBD5E1';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, 36, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#0F172A';
          ctx.font = 'bold 20px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(getParticipantInitials(person.name), cx, cy);

          ctx.fillStyle = '#334155';
          ctx.font = '600 13px sans-serif';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(person.name.slice(0, 16), cx, cy + 56);
        });
      }
    }

    // Bottom Watermark & Live Timer Bar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(0, STAGE_H, W, FOOTER_H);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 12px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `  ● REC ${formatTimestamp(curSec)}   |   ${curTitle.slice(0, 42)} (${curRoom})   |   ${1 + curRemotes.length} participant(s)`,
      14,
      STAGE_H + FOOTER_H / 2
    );
  }, []);

  const cleanupAudioAndCanvas = useCallback(() => {
    if (compositorIntervalRef.current) {
      clearInterval(compositorIntervalRef.current);
      compositorIntervalRef.current = null;
    }
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }

    sourceNodesMapRef.current.forEach((node) => {
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    });
    sourceNodesMapRef.current.clear();

    if (silentOscRef.current) {
      try {
        silentOscRef.current.stop();
        silentOscRef.current.disconnect();
      } catch {
        // Ignore
      }
      silentOscRef.current = null;
    }

    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // Ignore
      }
      audioCtxRef.current = null;
    }
    audioDestRef.current = null;
  }, []);

  const startRecording = useCallback(() => {
    if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
      return;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      return;
    }

    recordedChunksRef.current = [];
    setElapsedSec(0);

    // Ensure hidden DOM container exists & current streams are attached to DOM-mounted helper videos
    ensureHiddenContainer();
    if (
      stateRef.current.localStream &&
      stateRef.current.localStream.getVideoTracks().length > 0
    ) {
      if (!camVideoElRef.current) {
        camVideoElRef.current = createMountedHelperVideo();
      }
      if (camVideoElRef.current) {
        camVideoElRef.current.srcObject = stateRef.current.localStream;
        camVideoElRef.current.play().catch(() => {});
      }
    }
    if (
      stateRef.current.screenStream &&
      stateRef.current.screenStream.getVideoTracks().length > 0
    ) {
      if (!screenVideoElRef.current) {
        screenVideoElRef.current = createMountedHelperVideo();
      }
      if (screenVideoElRef.current) {
        screenVideoElRef.current.srcObject = stateRef.current.screenStream;
        screenVideoElRef.current.play().catch(() => {});
      }
    }

    // 1. Create 960x540 (16:9) offscreen canvas & start 6 FPS compositor
    const canvas = document.createElement('canvas');
    canvas.width = CANVAS_WIDTH;
    canvas.height = CANVAS_HEIGHT;
    canvasRef.current = canvas;

    drawCompositorFrame();
    compositorIntervalRef.current = setInterval(
      drawCompositorFrame,
      COMPOSITOR_INTERVAL_MS
    );

    const canvasStream = canvas.captureStream(COMPOSITOR_FPS);

    // 2. Create Web Audio API mixer with a silent baseline oscillator so MediaRecorder never stalls
    let mixedAudioTracks: MediaStreamTrack[] = [];
    try {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const audioCtx = new AudioContextClass();
      const dest = audioCtx.createMediaStreamDestination();
      audioCtxRef.current = audioCtx;
      audioDestRef.current = dest;

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(dest);
      osc.start();
      silentOscRef.current = osc;

      if (
        stateRef.current.localStream &&
        stateRef.current.localStream.getAudioTracks().length > 0
      ) {
        try {
          const micNode = audioCtx.createMediaStreamSource(
            stateRef.current.localStream
          );
          micNode.connect(dest);
          sourceNodesMapRef.current.set('local-mic', micNode);
        } catch {
          // Ignore
        }
      }

      if (
        stateRef.current.screenStream &&
        stateRef.current.screenStream.getAudioTracks().length > 0
      ) {
        try {
          const scrNode = audioCtx.createMediaStreamSource(
            stateRef.current.screenStream
          );
          scrNode.connect(dest);
          sourceNodesMapRef.current.set('local-screen-audio', scrNode);
        } catch {
          // Ignore
        }
      }

      for (const remote of stateRef.current.remoteParticipants) {
        const pid = remote.peerId || remote.id;
        if (remote.stream && remote.stream.getAudioTracks().length > 0) {
          try {
            const remNode = audioCtx.createMediaStreamSource(remote.stream);
            remNode.connect(dest);
            sourceNodesMapRef.current.set(`remote-${pid}`, remNode);
          } catch {
            // Ignore
          }
        }
      }

      mixedAudioTracks = dest.stream.getAudioTracks();
    } catch {
      mixedAudioTracks = [];
    }

    const combinedStream = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...mixedAudioTracks,
    ]);

    const mimeType = selectSupportedMimeType();
    try {
      const recorder = new MediaRecorder(combinedStream, {
        mimeType: MediaRecorder.isTypeSupported(mimeType) ? mimeType : undefined,
        videoBitsPerSecond: VIDEO_BITRATE_BPS,
        audioBitsPerSecond: AUDIO_BITRATE_BPS,
      });

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(1000); // 1-second timeslices for reliable chunk flushing
      setIsRecording(true);
      setIsPaused(false);
    } catch {
      cleanupAudioAndCanvas();
      setIsRecording(false);
    }
  }, [
    ensureHiddenContainer,
    createMountedHelperVideo,
    drawCompositorFrame,
    cleanupAudioAndCanvas,
  ]);

  const pauseRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state === 'recording') {
      rec.pause();
      setIsPaused(true);
    }
  }, []);

  const resumeRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state === 'paused') {
      rec.resume();
      setIsPaused(false);
    }
  }, []);

  const stopAndGetBlob = useCallback((): Promise<StopRecorderResult> => {
    return new Promise((resolve) => {
      const rec = mediaRecorderRef.current;
      const finalDuration = Math.max(1, stateRef.current.elapsedSec);

      if (!rec || rec.state === 'inactive') {
        cleanupAudioAndCanvas();
        removeHiddenContainer();
        setIsRecording(false);
        setIsPaused(false);
        const fallbackMime = selectSupportedMimeType();
        const blob = new Blob(recordedChunksRef.current, { type: fallbackMime });
        resolve({
          blob,
          mimeType: fallbackMime,
          durationSec: finalDuration,
        });
        return;
      }

      const mimeType = rec.mimeType || selectSupportedMimeType();

      rec.onstop = () => {
        cleanupAudioAndCanvas();
        removeHiddenContainer();
        setIsRecording(false);
        setIsPaused(false);
        const blob = new Blob(recordedChunksRef.current, { type: mimeType });
        mediaRecorderRef.current = null;
        resolve({
          blob,
          mimeType,
          durationSec: finalDuration,
        });
      };

      try {
        if (rec.state === 'recording' || rec.state === 'paused') {
          try {
            rec.requestData();
          } catch {
            // Ignore if browser does not need explicit requestData
          }
        }
        rec.stop();
      } catch {
        cleanupAudioAndCanvas();
        removeHiddenContainer();
        setIsRecording(false);
        setIsPaused(false);
        const blob = new Blob(recordedChunksRef.current, { type: mimeType });
        resolve({
          blob,
          mimeType,
          durationSec: finalDuration,
        });
      }
    });
  }, [cleanupAudioAndCanvas, removeHiddenContainer]);

  // Ensure full cleanup on unmount
  useEffect(() => {
    return () => {
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      cleanupAudioAndCanvas();
      removeHiddenContainer();
    };
  }, [cleanupAudioAndCanvas, removeHiddenContainer]);

  return {
    isRecording,
    isPaused,
    elapsedSec,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopAndGetBlob,
    attachAudioStream,
    detachAudioStream,
  };
}
