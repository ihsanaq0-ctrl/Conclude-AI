'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import {
  ActivePeer,
  RemoteParticipant,
  RoomChatMessage,
  SignalMessage,
} from '@/lib/types';

function buildRtcConfiguration(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    {
      urls: [
        'turn:openrelay.metered.ca:80',
        'turn:openrelay.metered.ca:443',
        'turn:openrelay.metered.ca:443?transport=tcp',
      ],
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ];

  const customTurnUrl = process.env.NEXT_PUBLIC_TURN_URL;
  if (customTurnUrl && customTurnUrl.trim().length > 0) {
    iceServers.unshift({
      urls: customTurnUrl.trim(),
      username: process.env.NEXT_PUBLIC_TURN_USERNAME || undefined,
      credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL || undefined,
    });
  }

  return {
    iceServers,
    iceCandidatePoolSize: 4,
  };
}

const RTC_CONFIG: RTCConfiguration = buildRtcConfiguration();

interface PeerConnectionContext {
  peerId: string;
  pc: RTCPeerConnection;
  remoteStream: MediaStream;
  isPolite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  needsRenegotiation: boolean;
  iceRestartCount: number;
  audioTransceiver: RTCRtpTransceiver | null;
  videoTransceiver: RTCRtpTransceiver | null;
  lastSentAudioTrackId: string | null;
  lastSentVideoTrackId: string | null;
  pendingCandidates: RTCIceCandidateInit[];
}

export interface UseWebRTCRoomOptions {
  roomId: string;
  localName: string;
  localStream: MediaStream | null;
  screenStream: MediaStream | null;
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
}

export interface UseWebRTCRoomReturn {
  localPeerId: string;
  remoteParticipants: RemoteParticipant[];
  roomMessages: RoomChatMessage[];
  sendChatMessage: (text: string) => Promise<void>;
  leaveRoom: () => Promise<void>;
}

let fallbackPeerSeq = 0;
function createSessionPeerId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  fallbackPeerSeq += 1;
  return `peer-${fallbackPeerSeq}-${Math.random().toString(36).slice(2, 10)}`;
}

let chatSeq = 0;
function createRoomChatId(peerId: string): string {
  chatSeq += 1;
  return `chat-${peerId.slice(0, 8)}-${chatSeq}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

function getDesiredAudioTrack(
  localStream: MediaStream | null,
  screenStream: MediaStream | null
): MediaStreamTrack | null {
  const micTrack =
    localStream
      ?.getAudioTracks()
      .find((t) => t.readyState === 'live' && t.enabled) || null;
  if (micTrack) return micTrack;

  const screenAudioTrack =
    screenStream
      ?.getAudioTracks()
      .find((t) => t.readyState === 'live' && t.enabled) || null;
  return screenAudioTrack;
}

function getDesiredVideoTrack(
  localStream: MediaStream | null,
  screenStream: MediaStream | null,
  isScreenSharing: boolean
): MediaStreamTrack | null {
  if (isScreenSharing && screenStream) {
    const scrTrack =
      screenStream
        .getVideoTracks()
        .find((t) => t.readyState === 'live' && t.enabled) || null;
    if (scrTrack) return scrTrack;
  }

  return (
    localStream
      ?.getVideoTracks()
      .find((t) => t.readyState === 'live' && t.enabled) || null
  );
}

function resolveEffectiveConnectionState(
  pc: RTCPeerConnection | undefined
): RTCPeerConnectionState | undefined {
  if (!pc) return undefined;
  if (
    pc.connectionState === 'connected' ||
    pc.iceConnectionState === 'connected' ||
    pc.iceConnectionState === 'completed'
  ) {
    return 'connected';
  }
  return pc.connectionState;
}

export function useWebRTCRoom({
  roomId,
  localName,
  localStream,
  screenStream,
  isMuted,
  isCameraOff,
  isScreenSharing,
}: UseWebRTCRoomOptions): UseWebRTCRoomReturn {
  const [localPeerId] = useState<string>(() => createSessionPeerId());
  const [remoteParticipants, setRemoteParticipants] = useState<
    RemoteParticipant[]
  >([]);
  const [roomMessages, setRoomMessages] = useState<RoomChatMessage[]>([]);

  const peerContextsRef = useRef<Map<string, PeerConnectionContext>>(new Map());
  const activePeersMetaRef = useRef<Map<string, ActivePeer>>(new Map());
  const hasLeftRef = useRef<boolean>(false);

  // Keep latest media & metadata in refs for async signaling callbacks
  const mediaStateRef = useRef({
    roomId,
    localName,
    localStream,
    screenStream,
    isMuted,
    isCameraOff,
    isScreenSharing,
  });

  useEffect(() => {
    mediaStateRef.current = {
      roomId,
      localName,
      localStream,
      screenStream,
      isMuted,
      isCameraOff,
      isScreenSharing,
    };
  }, [
    roomId,
    localName,
    localStream,
    screenStream,
    isMuted,
    isCameraOff,
    isScreenSharing,
  ]);

  const rebuildRemoteParticipantsState = useCallback(() => {
    const list: RemoteParticipant[] = [];
    for (const [peerId, meta] of activePeersMetaRef.current.entries()) {
      if (peerId === localPeerId) continue;
      const ctx = peerContextsRef.current.get(peerId);
      const liveTracks =
        ctx?.remoteStream
          .getTracks()
          .filter((t) => t.readyState === 'live') || [];

      // Always create a fresh MediaStream clone so React useEffect([participant.stream]) re-binds srcObject whenever tracks arrive or unmute
      const streamClone =
        liveTracks.length > 0 ? new MediaStream(liveTracks) : null;

      list.push({
        id: peerId,
        peerId,
        name: meta.name,
        stream: streamClone,
        isMuted: meta.isMuted,
        isCameraOff: meta.isCameraOff,
        isAudioMuted: meta.isMuted,
        isVideoOff: meta.isCameraOff,
        isScreenSharing: meta.isScreenSharing,
        connectionState: resolveEffectiveConnectionState(ctx?.pc),
      });
    }
    setRemoteParticipants(list);
  }, [localPeerId]);

  const postSignalAction = useCallback(
    async (payload: Record<string, unknown>) => {
      if (hasLeftRef.current) return null;
      const encodedRoom = encodeURIComponent(mediaStateRef.current.roomId);
      try {
        const res = await fetch(`/api/rooms/${encodedRoom}/signal`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) return null;
        return (await res.json()) as Record<string, unknown>;
      } catch {
        return null;
      }
    },
    []
  );

  const triggerNegotiation = useCallback(
    async (ctx: PeerConnectionContext) => {
      const { pc } = ctx;
      if (hasLeftRef.current || pc.signalingState === 'closed') return;

      if (pc.signalingState !== 'stable' || ctx.makingOffer) {
        ctx.needsRenegotiation = true;
        return;
      }

      try {
        ctx.makingOffer = true;
        ctx.needsRenegotiation = false;
        await pc.setLocalDescription();
        if (pc.localDescription) {
          await postSignalAction({
            action: 'signal',
            from: localPeerId,
            to: ctx.peerId,
            type: 'offer',
            payload: pc.localDescription,
          });
        }
      } catch {
        // Ignore transient negotiation race errors
      } finally {
        ctx.makingOffer = false;
      }
    },
    [localPeerId, postSignalAction]
  );

  const bindTransceiverRefs = useCallback((ctx: PeerConnectionContext) => {
    const transceivers = ctx.pc.getTransceivers();
    if (!ctx.audioTransceiver) {
      ctx.audioTransceiver =
        transceivers.find(
          (t) =>
            t.receiver?.track?.kind === 'audio' ||
            t.sender?.track?.kind === 'audio'
        ) || null;
    }
    if (!ctx.videoTransceiver) {
      ctx.videoTransceiver =
        transceivers.find(
          (t) =>
            t.receiver?.track?.kind === 'video' ||
            t.sender?.track?.kind === 'video'
        ) || null;
    }
  }, []);

  const syncLocalTracksToPeer = useCallback(
    async (ctx: PeerConnectionContext, suppressOffer = false) => {
      const { pc } = ctx;
      if (pc.signalingState === 'closed') return;

      const desiredAudio = getDesiredAudioTrack(
        mediaStateRef.current.localStream,
        mediaStateRef.current.screenStream
      );
      const desiredVideo = getDesiredVideoTrack(
        mediaStateRef.current.localStream,
        mediaStateRef.current.screenStream,
        mediaStateRef.current.isScreenSharing
      );

      bindTransceiverRefs(ctx);

      let shouldRenegotiate = false;

      if (ctx.audioTransceiver) {
        try {
          if (ctx.audioTransceiver.direction !== 'sendrecv') {
            ctx.audioTransceiver.direction = 'sendrecv';
            shouldRenegotiate = true;
          }
          if (ctx.audioTransceiver.sender.track !== desiredAudio) {
            await ctx.audioTransceiver.sender.replaceTrack(desiredAudio);
          }
          const nextAudioId = desiredAudio ? desiredAudio.id : null;
          if (desiredAudio && ctx.lastSentAudioTrackId !== nextAudioId) {
            shouldRenegotiate = true;
          }
          ctx.lastSentAudioTrackId = nextAudioId;
        } catch {
          // Ignore track replacement errors on closing connection
        }
      }

      if (ctx.videoTransceiver) {
        try {
          if (ctx.videoTransceiver.direction !== 'sendrecv') {
            ctx.videoTransceiver.direction = 'sendrecv';
            shouldRenegotiate = true;
          }
          if (ctx.videoTransceiver.sender.track !== desiredVideo) {
            await ctx.videoTransceiver.sender.replaceTrack(desiredVideo);
          }
          const nextVideoId = desiredVideo ? desiredVideo.id : null;
          if (desiredVideo && ctx.lastSentVideoTrackId !== nextVideoId) {
            shouldRenegotiate = true;
          }
          ctx.lastSentVideoTrackId = nextVideoId;
        } catch {
          // Ignore track replacement errors on closing connection
        }
      }

      if (shouldRenegotiate && !suppressOffer) {
        await triggerNegotiation(ctx);
      }
    },
    [bindTransceiverRefs, triggerNegotiation]
  );

  const getOrCreatePeerConnection = useCallback(
    (remotePeerId: string): PeerConnectionContext => {
      const existing = peerContextsRef.current.get(remotePeerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      const remoteStream = new MediaStream();
      const isPolite = localPeerId < remotePeerId;

      const ctx: PeerConnectionContext = {
        peerId: remotePeerId,
        pc,
        remoteStream,
        isPolite,
        makingOffer: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        needsRenegotiation: false,
        iceRestartCount: 0,
        audioTransceiver: null,
        videoTransceiver: null,
        lastSentAudioTrackId: null,
        lastSentVideoTrackId: null,
        pendingCandidates: [],
      };

      peerContextsRef.current.set(remotePeerId, ctx);

      // Impolite peer initializes audio + video transceivers ALWAYS with direction: 'sendrecv'
      if (!isPolite) {
        const audioTrack = getDesiredAudioTrack(
          mediaStateRef.current.localStream,
          mediaStateRef.current.screenStream
        );
        const videoTrack = getDesiredVideoTrack(
          mediaStateRef.current.localStream,
          mediaStateRef.current.screenStream,
          mediaStateRef.current.isScreenSharing
        );

        try {
          ctx.audioTransceiver = pc.addTransceiver(audioTrack || 'audio', {
            direction: 'sendrecv',
          });
          ctx.lastSentAudioTrackId = audioTrack ? audioTrack.id : null;

          ctx.videoTransceiver = pc.addTransceiver(videoTrack || 'video', {
            direction: 'sendrecv',
          });
          ctx.lastSentVideoTrackId = videoTrack ? videoTrack.id : null;
        } catch {
          // Fallback for older browser engines
        }
      }

      pc.onnegotiationneeded = () => {
        void triggerNegotiation(ctx);
      };

      pc.onsignalingstatechange = () => {
        if (pc.signalingState === 'stable' && ctx.needsRenegotiation) {
          ctx.needsRenegotiation = false;
          void triggerNegotiation(ctx);
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void postSignalAction({
            action: 'signal',
            from: localPeerId,
            to: remotePeerId,
            type: 'ice-candidate',
            payload: event.candidate.toJSON(),
          });
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (
          pc.iceConnectionState === 'failed' &&
          ctx.iceRestartCount < 2 &&
          !hasLeftRef.current
        ) {
          ctx.iceRestartCount += 1;
          try {
            pc.restartIce();
          } catch {
            // Ignore if restartIce is unsupported
          }
          void triggerNegotiation(ctx);
        }
        rebuildRemoteParticipantsState();
      };

      pc.ontrack = (event) => {
        const track = event.track;
        // Remove any previous or ended track of the same kind in ctx.remoteStream
        remoteStream.getTracks().forEach((existingTrack) => {
          if (
            existingTrack.id === track.id ||
            existingTrack.kind === track.kind
          ) {
            remoteStream.removeTrack(existingTrack);
          }
        });
        remoteStream.addTrack(track);

        track.onunmute = () => {
          rebuildRemoteParticipantsState();
        };
        track.onended = () => {
          rebuildRemoteParticipantsState();
        };

        rebuildRemoteParticipantsState();
      };

      pc.onconnectionstatechange = () => {
        rebuildRemoteParticipantsState();
      };

      return ctx;
    },
    [
      localPeerId,
      postSignalAction,
      rebuildRemoteParticipantsState,
      triggerNegotiation,
    ]
  );

  const handleIncomingSignal = useCallback(
    async (signal: SignalMessage) => {
      const remotePeerId = signal.from;
      if (!remotePeerId || remotePeerId === localPeerId) return;

      const ctx = getOrCreatePeerConnection(remotePeerId);
      const { pc } = ctx;

      try {
        if (signal.type === 'offer' || signal.type === 'answer') {
          const description = signal.payload as RTCSessionDescriptionInit;
          const readyForOffer =
            !ctx.makingOffer &&
            (pc.signalingState === 'stable' ||
              ctx.isSettingRemoteAnswerPending);
          const offerCollision =
            description.type === 'offer' && !readyForOffer;

          ctx.ignoreOffer = !ctx.isPolite && offerCollision;
          if (ctx.ignoreOffer) {
            return;
          }

          ctx.isSettingRemoteAnswerPending = description.type === 'answer';
          await pc.setRemoteDescription(description);
          ctx.isSettingRemoteAnswerPending = false;

          // Bind transceiver references created by remote offer
          bindTransceiverRefs(ctx);

          // Flush any ICE candidates that arrived before remoteDescription was ready
          if (ctx.pendingCandidates.length > 0) {
            const buffered = [...ctx.pendingCandidates];
            ctx.pendingCandidates = [];
            for (const cand of buffered) {
              try {
                await pc.addIceCandidate(cand);
              } catch {
                // Ignore benign stale-generation ICE candidates
              }
            }
          }

          if (description.type === 'offer') {
            // Attach local audio/video tracks with sendrecv direction before creating answer
            await syncLocalTracksToPeer(ctx, true);
            await pc.setLocalDescription();
            if (pc.localDescription) {
              await postSignalAction({
                action: 'signal',
                from: localPeerId,
                to: remotePeerId,
                type: 'answer',
                payload: pc.localDescription,
              });
            }
          }
        } else if (signal.type === 'ice-candidate' && signal.payload) {
          const candidate = signal.payload as RTCIceCandidateInit;
          if (!pc.remoteDescription || ctx.isSettingRemoteAnswerPending) {
            ctx.pendingCandidates.push(candidate);
          } else {
            try {
              await pc.addIceCandidate(candidate);
            } catch {
              // Ignore benign stale-generation ICE candidate errors
            }
          }
        }
      } catch {
        ctx.isSettingRemoteAnswerPending = false;
      }
    },
    [
      localPeerId,
      getOrCreatePeerConnection,
      bindTransceiverRefs,
      syncLocalTracksToPeer,
      postSignalAction,
    ]
  );

  const reconcileRoomPeers = useCallback(
    (serverPeers: ActivePeer[]) => {
      const nextPeersMap = new Map<string, ActivePeer>();
      for (const peer of serverPeers) {
        nextPeersMap.set(peer.peerId, peer);
      }
      activePeersMetaRef.current = nextPeersMap;

      // 1. Close & remove connections for peers that have left
      for (const [existingPeerId, ctx] of peerContextsRef.current.entries()) {
        if (!nextPeersMap.has(existingPeerId)) {
          try {
            ctx.pc.close();
          } catch {
            // Ignore
          }
          peerContextsRef.current.delete(existingPeerId);
        }
      }

      // 2. Ensure RTCPeerConnection exists for every active remote peer
      for (const peer of serverPeers) {
        if (peer.peerId === localPeerId) continue;
        getOrCreatePeerConnection(peer.peerId);
      }

      rebuildRemoteParticipantsState();
    },
    [localPeerId, getOrCreatePeerConnection, rebuildRemoteParticipantsState]
  );

  const mergeIncomingChatMessages = useCallback(
    (incoming: RoomChatMessage[]) => {
      if (!Array.isArray(incoming) || incoming.length === 0) return;
      setRoomMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        let changed = false;
        const next = [...prev];
        for (const msg of incoming) {
          if (msg && msg.id && !seen.has(msg.id)) {
            seen.add(msg.id);
            next.push(msg);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    []
  );

  // When local tracks or screen share toggle mid-call, dynamically replace tracks & trigger renegotiation across all active peer connections
  useEffect(() => {
    for (const ctx of peerContextsRef.current.values()) {
      void syncLocalTracksToPeer(ctx, false);
    }
  }, [localStream, screenStream, isScreenSharing, syncLocalTracksToPeer]);

  // Broadcast local status changes (mic mute, camera off, screen sharing) to the room
  useEffect(() => {
    if (hasLeftRef.current) return;
    void postSignalAction({
      action: 'status',
      peerId: localPeerId,
      name: localName,
      isMuted,
      isCameraOff,
      isScreenSharing,
    });
  }, [
    localPeerId,
    localName,
    isMuted,
    isCameraOff,
    isScreenSharing,
    postSignalAction,
  ]);

  const closeAllConnections = useCallback(() => {
    for (const ctx of peerContextsRef.current.values()) {
      try {
        ctx.pc.onnegotiationneeded = null;
        ctx.pc.onsignalingstatechange = null;
        ctx.pc.onicecandidate = null;
        ctx.pc.oniceconnectionstatechange = null;
        ctx.pc.ontrack = null;
        ctx.pc.close();
      } catch {
        // Ignore
      }
    }
    peerContextsRef.current.clear();
    activePeersMetaRef.current.clear();
  }, []);

  const leaveRoom = useCallback(async () => {
    if (hasLeftRef.current) return;
    hasLeftRef.current = true;
    closeAllConnections();

    const encodedRoom = encodeURIComponent(mediaStateRef.current.roomId);
    try {
      await fetch(`/api/rooms/${encodedRoom}/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'leave',
          peerId: localPeerId,
        }),
      });
    } catch {
      // Ignore network errors on leave
    }
  }, [closeAllConnections, localPeerId]);

  // Initial join + 1000ms polling loop + beforeunload beacon cleanup
  useEffect(() => {
    hasLeftRef.current = false;
    let isCancelled = false;

    async function joinAndPoll() {
      const joinData = await postSignalAction({
        action: 'join',
        peerId: localPeerId,
        name: mediaStateRef.current.localName,
        isMuted: mediaStateRef.current.isMuted,
        isCameraOff: mediaStateRef.current.isCameraOff,
        isScreenSharing: mediaStateRef.current.isScreenSharing,
      });

      if (isCancelled || hasLeftRef.current) return;

      if (joinData) {
        if (Array.isArray(joinData.peers)) {
          reconcileRoomPeers(joinData.peers as ActivePeer[]);
        }
        if (Array.isArray(joinData.messages)) {
          mergeIncomingChatMessages(joinData.messages as RoomChatMessage[]);
        }
      }
    }

    void joinAndPoll();

    const pollInterval = setInterval(async () => {
      if (isCancelled || hasLeftRef.current) return;
      const encodedRoom = encodeURIComponent(mediaStateRef.current.roomId);
      try {
        const res = await fetch(
          `/api/rooms/${encodedRoom}/signal?peerId=${encodeURIComponent(
            localPeerId
          )}`,
          { cache: 'no-store' }
        );
        if (!res.ok || isCancelled || hasLeftRef.current) return;
        const data = (await res.json()) as {
          signals?: SignalMessage[];
          peers?: ActivePeer[];
          messages?: RoomChatMessage[];
        };

        if (Array.isArray(data.peers)) {
          const stillRegistered = data.peers.some(
            (p) => p.peerId === localPeerId
          );
          if (!stillRegistered && !hasLeftRef.current) {
            void postSignalAction({
              action: 'join',
              peerId: localPeerId,
              name: mediaStateRef.current.localName,
              isMuted: mediaStateRef.current.isMuted,
              isCameraOff: mediaStateRef.current.isCameraOff,
              isScreenSharing: mediaStateRef.current.isScreenSharing,
            });
          }
          reconcileRoomPeers(data.peers);
        }

        if (Array.isArray(data.signals) && data.signals.length > 0) {
          for (const sig of data.signals) {
            await handleIncomingSignal(sig);
          }
        }

        if (Array.isArray(data.messages) && data.messages.length > 0) {
          mergeIncomingChatMessages(data.messages);
        }
      } catch {
        // Ignore transient network errors during poll
      }
    }, 1000);

    const handleBeforeUnload = () => {
      if (hasLeftRef.current) return;
      hasLeftRef.current = true;
      closeAllConnections();
      const encodedRoom = encodeURIComponent(mediaStateRef.current.roomId);
      const url = `/api/rooms/${encodedRoom}/signal`;
      const payload = JSON.stringify({
        action: 'leave',
        peerId: localPeerId,
      });
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.sendBeacon === 'function'
      ) {
        navigator.sendBeacon(url, payload);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', handleBeforeUnload);
    }

    return () => {
      isCancelled = true;
      clearInterval(pollInterval);
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleBeforeUnload);
      }
      if (!hasLeftRef.current) {
        hasLeftRef.current = true;
        closeAllConnections();
        const encodedRoom = encodeURIComponent(mediaStateRef.current.roomId);
        const url = `/api/rooms/${encodedRoom}/signal`;
        const payload = JSON.stringify({
          action: 'leave',
          peerId: localPeerId,
        });
        if (
          typeof navigator !== 'undefined' &&
          typeof navigator.sendBeacon === 'function'
        ) {
          navigator.sendBeacon(url, payload);
        } else {
          void fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true,
          }).catch(() => {});
        }
      }
    };
  }, [
    roomId,
    localPeerId,
    postSignalAction,
    reconcileRoomPeers,
    handleIncomingSignal,
    mergeIncomingChatMessages,
    closeAllConnections,
  ]);

  const sendChatMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || hasLeftRef.current) return;

      const msgId = createRoomChatId(localPeerId);
      let timeLabel = 'Now';
      try {
        timeLabel = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        });
      } catch {
        // Fallback
      }

      const optimisticMessage: RoomChatMessage = {
        id: msgId,
        senderId: localPeerId,
        senderName: mediaStateRef.current.localName,
        text: trimmed,
        timestamp: timeLabel,
      };

      // Optimistic local update with idempotent ID
      mergeIncomingChatMessages([optimisticMessage]);

      await postSignalAction({
        action: 'chat',
        id: msgId,
        senderId: localPeerId,
        senderName: mediaStateRef.current.localName,
        text: trimmed,
        timestamp: timeLabel,
      });
    },
    [localPeerId, mergeIncomingChatMessages, postSignalAction]
  );

  return {
    localPeerId,
    remoteParticipants,
    roomMessages,
    sendChatMessage,
    leaveRoom,
  };
}
