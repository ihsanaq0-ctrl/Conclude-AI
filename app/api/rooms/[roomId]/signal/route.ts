import { NextRequest, NextResponse } from 'next/server';
import {
  joinSignalingRoom,
  enqueuePeerSignal,
  updatePeerRoomStatus,
  appendRoomChatMessage,
  leaveSignalingRoom,
  pollSignalingRoom,
} from '@/lib/signalingStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ roomId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { roomId } = await context.params;
    const { searchParams } = new URL(req.url);
    const peerId = searchParams.get('peerId') || '';
    const sinceMsgCountParam = searchParams.get('sinceMsgCount');
    const sinceMsgCount =
      sinceMsgCountParam !== null ? Number(sinceMsgCountParam) : 0;

    if (!peerId) {
      return NextResponse.json(
        { error: 'Missing required peerId query parameter' },
        { status: 400 }
      );
    }

    const result = pollSignalingRoom({
      roomId,
      peerId,
      sinceMsgCount: Number.isFinite(sinceMsgCount) ? sinceMsgCount : 0,
    });

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Signaling poll failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const { roomId } = await context.params;

    // Support both application/json and text/plain from navigator.sendBeacon
    const rawText = await req.text();
    let body: Record<string, unknown> = {};
    if (rawText) {
      try {
        body = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        return NextResponse.json(
          { error: 'Invalid JSON payload' },
          { status: 400 }
        );
      }
    }

    const action = typeof body.action === 'string' ? body.action : '';

    if (action === 'join') {
      const peerId = typeof body.peerId === 'string' ? body.peerId : '';
      const name = typeof body.name === 'string' ? body.name : 'Participant';
      if (!peerId) {
        return NextResponse.json(
          { error: 'Missing peerId for join action' },
          { status: 400 }
        );
      }

      const joined = joinSignalingRoom({
        roomId,
        peerId,
        name,
        isMuted: Boolean(body.isMuted),
        isCameraOff: Boolean(body.isCameraOff),
        isScreenSharing: Boolean(body.isScreenSharing),
      });

      return NextResponse.json(joined);
    }

    if (action === 'signal') {
      const from = typeof body.from === 'string' ? body.from : '';
      const to = typeof body.to === 'string' ? body.to : '';
      const type = body.type as 'offer' | 'answer' | 'ice-candidate';

      if (
        !from ||
        !to ||
        (type !== 'offer' && type !== 'answer' && type !== 'ice-candidate')
      ) {
        return NextResponse.json(
          { error: 'Invalid signal parameters' },
          { status: 400 }
        );
      }

      const delivered = enqueuePeerSignal({
        roomId,
        from,
        to,
        type,
        payload: body.payload,
      });

      return NextResponse.json({ ok: true, delivered });
    }

    if (action === 'status') {
      const peerId = typeof body.peerId === 'string' ? body.peerId : '';
      if (!peerId) {
        return NextResponse.json(
          { error: 'Missing peerId for status action' },
          { status: 400 }
        );
      }

      const updatedPeer = updatePeerRoomStatus({
        roomId,
        peerId,
        name: typeof body.name === 'string' ? body.name : undefined,
        isMuted:
          typeof body.isMuted === 'boolean' ? body.isMuted : undefined,
        isCameraOff:
          typeof body.isCameraOff === 'boolean' ? body.isCameraOff : undefined,
        isScreenSharing:
          typeof body.isScreenSharing === 'boolean'
            ? body.isScreenSharing
            : undefined,
      });

      return NextResponse.json({ ok: true, peer: updatedPeer });
    }

    if (action === 'chat') {
      const senderId = typeof body.senderId === 'string' ? body.senderId : '';
      const senderName =
        typeof body.senderName === 'string' ? body.senderName : 'Participant';
      const text = typeof body.text === 'string' ? body.text : '';
      const id = typeof body.id === 'string' ? body.id : undefined;
      const timestamp =
        typeof body.timestamp === 'string' ? body.timestamp : undefined;

      if (!senderId || !text.trim()) {
        return NextResponse.json(
          { error: 'Missing senderId or text for chat action' },
          { status: 400 }
        );
      }

      const message = appendRoomChatMessage({
        roomId,
        id,
        senderId,
        senderName,
        text,
        timestamp,
      });

      return NextResponse.json({ ok: true, message });
    }

    if (action === 'leave') {
      const peerId = typeof body.peerId === 'string' ? body.peerId : '';
      if (peerId) {
        leaveSignalingRoom({ roomId, peerId });
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json(
      { error: `Unsupported signaling action: ${action}` },
      { status: 400 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Signaling POST request failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
