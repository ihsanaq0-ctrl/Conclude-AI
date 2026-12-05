# Conclude AI — Multimodal Verifiable Meeting Intelligence & Live WebRTC Workspace

**Conclude AI** is a zero-cost, privacy-first multimodal meeting intelligence platform built with **Next.js 15 (App Router)**, **TypeScript**, **Tailwind CSS**, and the **Google Gemini Multimodal API** (`@google/genai`).

It combines a Google Meet–style **Multi-User Live WebRTC Meeting Room** (with screen-share stage elevation, live synced room chat, and automated composite `.webm` recording) with **Verifiable Multimodal AI Analysis**, **Cross-Meeting Contradiction Detection**, **Hybrid RAG Memory Chat**, and **Human-in-the-Loop Action Dispatch**.

---

## Key Capabilities

### 1. Multi-User WebRTC Live Meeting Room & Pre-Join Lobby
- **Hardware-Resilient Pre-Join Lobby**: Live camera/microphone preview, device switching, real-time Web Audio microphone level meter, and graceful fallback into **Audio-Only / Observer Mode** on desktops or VMs without physical cameras or microphones.
- **Zero-Cost Mesh WebRTC Signaling**: Native `RTCPeerConnection` mesh implementing the **MDN Perfect Negotiation** pattern over Next.js App Router signaling (`/api/rooms/[roomId]/signal`), backed by Google & Cloudflare STUN plus OpenRelay TURN fallback for cross-network NAT traversal.
- **Dynamic Stage & Screen Sharing**: Automatic stage elevation when any local or remote participant shares their screen (`getDisplayMedia`), paired with live 1-second synced room chat and unread message badges.
- **Composite Canvas & Multi-Track Audio Recorder**: Automatically records local + remote participant audio (`AudioContext` mixer) and a 960×540 @ 6 FPS composite video stream (`250 kbps` video / `32 kbps` audio) directly into browser-native **IndexedDB** (`mediaBlobs` object store) for instant replay before or after AI analysis.

### 2. Chunked Multimodal Gemini Analysis (Zero `HTTP 413` Errors)
- **Resilient 2 MB Chunked Upload Pipeline**: Client recordings and uploaded `.mp4`/`.webm`/`.mp3`/`.wav` files over `3.5 MB` automatically stream in `2 MB` slices to `/api/analyze-meeting/upload-chunk` and reassemble in `/tmp`.
- **Smart Inline vs. Gemini Files API Routing**: Payloads `<= 12 MB` use fast base64 `inlineData`, while large recordings `> 12 MB` automatically upload via the **Gemini Files API** (`ai.files.upload`) with automatic cleanup in `finally`.
- **Click-to-Seek Timestamped Grounding**: Extracts executive summary, key decisions, action items (owner, due date, priority, confidence score, verbatim quote), visual slide/whiteboard findings, and full diarized transcript where every `MM:SS` badge seeks the video/audio player to the exact second.

### 3. Cross-Meeting Conflict & Contradiction Engine
- Automatically compares newly extracted decisions, budgets, and timelines against historical approved/completed meetings stored in IndexedDB (`/api/check-conflicts`).
- Surfaces high/medium/low severity contradictions with side-by-side verbatim quotes and clickable timestamp navigation across meetings.

### 4. Cross-Meeting Memory Chat (Hybrid RAG)
- Zero-cost TypeScript Hybrid Retrieval (`BM25` keyword scoring + semantic term overlap + recency boost) across all meetings stored in IndexedDB (`/api/chat-memory`).
- Generates strictly grounded answers with interactive **`[Meeting Title @ MM:SS]`** citation pills that open the cited meeting and seek directly to the exact moment in the recording.

### 5. Human-in-the-Loop Approval, Exports & Webhook Dispatch
- Review, edit, or delete AI-extracted action items and approve the meeting record (`Approve & Lock Meeting`).
- One-click export to **Markdown (`.md`)**, **Jira / Linear CSV (`.csv`)**, **JSON Payload (`.json`)**, or **Print / Save as PDF**.
- CORS-safe server-side **Webhook Dispatcher** (`/api/dispatch-webhook`) for Slack, Discord, Make, Zapier, or custom REST endpoints.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Framework** | Next.js 15 (App Router), React 19, TypeScript |
| **Styling & UI** | Tailwind CSS v4 (Minimalist Light Mode), `lucide-react` |
| **AI Engine** | Google Gemini Multimodal SDK (`@google/genai` — `gemini-3.5-flash-lite`) |
| **Real-Time Media** | WebRTC (`RTCPeerConnection` Perfect Negotiation), Web Audio API, HTML5 Canvas + `MediaRecorder` |
| **Client Persistence** | Browser-native IndexedDB (`conclude_ai_db` v2: `meetings` + `mediaBlobs` stores) |

---

## Project Structure

```text
├── app/
│   ├── api/
│   │   ├── analyze-meeting/
│   │   │   ├── route.ts               # Multimodal analysis (inlineData <=12MB, Files API >12MB)
│   │   │   └── upload-chunk/route.ts  # 2MB chunked upload receiver for large recordings
│   │   ├── chat-memory/route.ts       # Cross-meeting Hybrid RAG endpoint
│   │   ├── check-conflicts/route.ts   # Cross-meeting contradiction detector
│   │   ├── dispatch-webhook/route.ts  # Server-side webhook dispatcher
│   │   └── rooms/[roomId]/signal/     # WebRTC Perfect Negotiation signaling + room chat
│   ├── page.tsx                       # Main workspace orchestrator
│   └── layout.tsx                     # Root layout & typography
├── components/
│   ├── MeetingLobby.tsx               # Google Meet–style pre-join device check & room codes
│   ├── LiveMeetingRoom.tsx            # Multi-peer WebRTC room, screen-share stage & live chat
│   ├── RecordedMeetingView.tsx        # Replay recorded media & trigger on-demand Gemini analysis
│   ├── UploadPanel.tsx                # Drag-and-drop media upload with chunked progress bar
│   ├── MediaWorkspace.tsx             # Interactive video/audio player with timestamp seeking
│   ├── IntelligencePanel.tsx          # Decisions, editable action items, conflicts & exports
│   └── MemoryChatView.tsx             # Cross-meeting RAG chat with click-to-verify citations
├── hooks/
│   ├── useWebRTCRoom.ts               # Multi-peer WebRTC mesh + STUN/TURN + ICE restart hook
│   └── useMeetingRecorder.ts          # DOM-mounted composite 960x540@6fps canvas + audio mixer
└── lib/
    ├── types.ts                       # Strict TypeScript interfaces across all phases
    ├── db.ts                          # IndexedDB v2 wrapper (meetings + permanent mediaBlobs)
    ├── analyzeClient.ts               # Client helper for direct vs. 2MB chunked upload routing
    ├── chunkStorage.ts                # Path-confined /tmp chunk storage & stream reassembly
    ├── signalingStore.ts              # In-memory WebRTC signaling & room chat store
    └── exporters.ts                   # Markdown, CSV, JSON, and print-to-PDF utilities
```

---

## Getting Started Locally

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env.local` and set your Gemini API key:

```bash
cp .env.example .env.local
```

```env
# Required: Google Gemini API Key (https://aistudio.google.com/app/apikey)
GEMINI_API_KEY="your_gemini_api_key_here"

# Optional: Custom TURN Server override for strict enterprise NATs
# (Defaults to Google/Cloudflare STUN + public OpenRelay TURN fallback if omitted)
NEXT_PUBLIC_TURN_URL=""
NEXT_PUBLIC_TURN_USERNAME=""
NEXT_PUBLIC_TURN_CREDENTIAL=""
```

### 3. Run the Development Server
```bash
npm run dev
```
Open `http://localhost:3000` in your browser. To test multi-user WebRTC calls across devices or tabs, create a room in the **Start Live Meeting** lobby, copy the invite link (`?room=xxx-xxxx-xxx`), and open it on another device or browser window.

### 4. Run Unit Tests & Production Build
```bash
npx tsx --test lib/types.test.ts
npm run lint
npm run build
```
