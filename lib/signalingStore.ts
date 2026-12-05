import {
  ActivePeer,
  RoomChatMessage,
  SignalMessage,
  normalizeRoomCode,
} from '@/lib/types';

export interface RoomPeerEntry extends ActivePeer {
  inbox: SignalMessage[];
}

export interface SignalingRoomState {
  roomId: string;
  peers: Map<string, RoomPeerEntry>;
  messages: RoomChatMessage[];
  lastActivityAt: number;
}

const PEER_STALE_MS = 15_000; // 15 seconds
const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CHAT_MESSAGES = 200;

const globalForSignaling = globalThis as unknown as {
  __concludeSignalingRooms?: Map<string, SignalingRoomState>;
};

export function getSignalingRoomsMap(): Map<string, SignalingRoomState> {
  if (!globalForSignaling.__concludeSignalingRooms) {
    globalForSignaling.__concludeSignalingRooms = new Map<
      string,
      SignalingRoomState
    >();
  }
  return globalForSignaling.__concludeSignalingRooms;
}

function getCanonicalRoomKey(rawRoomId: string): string {
  const normalized = normalizeRoomCode(rawRoomId);
  return normalized || rawRoomId.trim().toLowerCase() || 'default-room';
}

export function pruneStalePeersAndRooms(nowMs: number = Date.now()): void {
  const rooms = getSignalingRoomsMap();
  for (const [roomKey, room] of rooms.entries()) {
    for (const [peerId, peer] of room.peers.entries()) {
      if (nowMs - peer.lastSeen > PEER_STALE_MS) {
        room.peers.delete(peerId);
      }
    }

    if (
      room.peers.size === 0 &&
      nowMs - room.lastActivityAt > EMPTY_ROOM_TTL_MS
    ) {
      rooms.delete(roomKey);
    }
  }
}

function ensureRoom(rawRoomId: string, nowMs: number = Date.now()): SignalingRoomState {
  pruneStalePeersAndRooms(nowMs);
  const rooms = getSignalingRoomsMap();
  const roomKey = getCanonicalRoomKey(rawRoomId);
  let room = rooms.get(roomKey);
  if (!room) {
    room = {
      roomId: roomKey,
      peers: new Map<string, RoomPeerEntry>(),
      messages: [],
      lastActivityAt: nowMs,
    };
    rooms.set(roomKey, room);
  }
  return room;
}

function serializeActivePeers(room: SignalingRoomState): ActivePeer[] {
  const list: ActivePeer[] = [];
  for (const peer of room.peers.values()) {
    list.push({
      peerId: peer.peerId,
      name: peer.name,
      isMuted: peer.isMuted,
      isCameraOff: peer.isCameraOff,
      isScreenSharing: peer.isScreenSharing,
      lastSeen: peer.lastSeen,
    });
  }
  return list;
}

export function joinSignalingRoom(params: {
  roomId: string;
  peerId: string;
  name: string;
  isMuted?: boolean;
  isCameraOff?: boolean;
  isScreenSharing?: boolean;
  nowMs?: number;
}): { peers: ActivePeer[]; messages: RoomChatMessage[] } {
  const nowMs = params.nowMs ?? Date.now();
  const room = ensureRoom(params.roomId, nowMs);
  const existing = room.peers.get(params.peerId);

  room.peers.set(params.peerId, {
    peerId: params.peerId,
    name: params.name.trim() || 'Participant',
    isMuted: Boolean(params.isMuted),
    isCameraOff: Boolean(params.isCameraOff),
    isScreenSharing: Boolean(params.isScreenSharing),
    lastSeen: nowMs,
    inbox: existing ? existing.inbox : [],
  });
  room.lastActivityAt = nowMs;

  return {
    peers: serializeActivePeers(room),
    messages: [...room.messages],
  };
}

export function enqueuePeerSignal(params: {
  roomId: string;
  from: string;
  to: string;
  type: 'offer' | 'answer' | 'ice-candidate';
  payload: unknown;
  nowMs?: number;
}): boolean {
  const nowMs = params.nowMs ?? Date.now();
  const room = ensureRoom(params.roomId, nowMs);
  const sender = room.peers.get(params.from);
  if (sender) {
    sender.lastSeen = nowMs;
  }

  const target = room.peers.get(params.to);
  if (!target) {
    return false;
  }

  target.inbox.push({
    from: params.from,
    to: params.to,
    type: params.type,
    payload: params.payload,
  });
  room.lastActivityAt = nowMs;
  return true;
}

export function updatePeerRoomStatus(params: {
  roomId: string;
  peerId: string;
  name?: string;
  isMuted?: boolean;
  isCameraOff?: boolean;
  isScreenSharing?: boolean;
  nowMs?: number;
}): ActivePeer | null {
  const nowMs = params.nowMs ?? Date.now();
  const room = ensureRoom(params.roomId, nowMs);
  let peer = room.peers.get(params.peerId);

  if (!peer) {
    if (!params.name) return null;
    peer = {
      peerId: params.peerId,
      name: params.name.trim() || 'Participant',
      isMuted: Boolean(params.isMuted),
      isCameraOff: Boolean(params.isCameraOff),
      isScreenSharing: Boolean(params.isScreenSharing),
      lastSeen: nowMs,
      inbox: [],
    };
    room.peers.set(params.peerId, peer);
  } else {
    if (typeof params.name === 'string' && params.name.trim()) {
      peer.name = params.name.trim();
    }
    if (typeof params.isMuted === 'boolean') {
      peer.isMuted = params.isMuted;
    }
    if (typeof params.isCameraOff === 'boolean') {
      peer.isCameraOff = params.isCameraOff;
    }
    if (typeof params.isScreenSharing === 'boolean') {
      peer.isScreenSharing = params.isScreenSharing;
    }
    peer.lastSeen = nowMs;
  }

  room.lastActivityAt = nowMs;
  return {
    peerId: peer.peerId,
    name: peer.name,
    isMuted: peer.isMuted,
    isCameraOff: peer.isCameraOff,
    isScreenSharing: peer.isScreenSharing,
    lastSeen: peer.lastSeen,
  };
}

export function appendRoomChatMessage(params: {
  roomId: string;
  id?: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp?: string;
  nowMs?: number;
}): RoomChatMessage | null {
  const trimmedText = (params.text || '').trim();
  if (!trimmedText) return null;

  const nowMs = params.nowMs ?? Date.now();
  const room = ensureRoom(params.roomId, nowMs);
  const sender = room.peers.get(params.senderId);
  if (sender) {
    sender.lastSeen = nowMs;
  }

  const msgId =
    params.id && params.id.trim()
      ? params.id.trim()
      : `msg-${nowMs}-${Math.random().toString(36).slice(2, 8)}`;

  // Idempotency guard: if message with same ID already exists, return it
  const existing = room.messages.find((m) => m.id === msgId);
  if (existing) {
    return existing;
  }

  const timeLabel =
    params.timestamp && params.timestamp.trim()
      ? params.timestamp.trim()
      : new Date(nowMs).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        });

  const newMessage: RoomChatMessage = {
    id: msgId,
    senderId: params.senderId,
    senderName: params.senderName.trim() || 'Participant',
    text: trimmedText,
    timestamp: timeLabel,
  };

  room.messages.push(newMessage);
  if (room.messages.length > MAX_CHAT_MESSAGES) {
    room.messages.splice(0, room.messages.length - MAX_CHAT_MESSAGES);
  }
  room.lastActivityAt = nowMs;
  return newMessage;
}

export function leaveSignalingRoom(params: {
  roomId: string;
  peerId: string;
  nowMs?: number;
}): void {
  const nowMs = params.nowMs ?? Date.now();
  const rooms = getSignalingRoomsMap();
  const roomKey = getCanonicalRoomKey(params.roomId);
  const room = rooms.get(roomKey);
  if (!room) return;

  room.peers.delete(params.peerId);
  room.lastActivityAt = nowMs;
  pruneStalePeersAndRooms(nowMs);
}

export function pollSignalingRoom(params: {
  roomId: string;
  peerId: string;
  sinceMsgCount?: number;
  nowMs?: number;
}): {
  signals: SignalMessage[];
  peers: ActivePeer[];
  messages: RoomChatMessage[];
  totalMessageCount: number;
} {
  const nowMs = params.nowMs ?? Date.now();
  const room = ensureRoom(params.roomId, nowMs);
  const peer = room.peers.get(params.peerId);

  let drainedSignals: SignalMessage[] = [];
  if (peer) {
    peer.lastSeen = nowMs;
    drainedSignals = peer.inbox;
    peer.inbox = [];
  }
  room.lastActivityAt = nowMs;

  const since =
    typeof params.sinceMsgCount === 'number' &&
    Number.isFinite(params.sinceMsgCount) &&
    params.sinceMsgCount >= 0
      ? Math.floor(params.sinceMsgCount)
      : 0;

  const messagesSlice =
    since > 0 && since <= room.messages.length
      ? room.messages.slice(since)
      : [...room.messages];

  return {
    signals: drainedSignals,
    peers: serializeActivePeers(room),
    messages: messagesSlice,
    totalMessageCount: room.messages.length,
  };
}
