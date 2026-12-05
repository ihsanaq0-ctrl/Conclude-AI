'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Sparkles,
  Send,
  Loader2,
  FileText,
  Trash2,
  ShieldAlert,
  ArrowUpRight,
} from 'lucide-react';
import {
  MeetingRecord,
  ChatTurn,
  ChatCitation,
  formatTimestamp,
} from '@/lib/types';

interface MemoryChatProps {
  meetings: MeetingRecord[];
  messages: ChatTurn[];
  onMessagesChange: React.Dispatch<React.SetStateAction<ChatTurn[]>>;
  onNavigateToCitation: (meetingId: string, timestampSec: number) => void;
}

const STARTER_PROMPTS = [
  'What key decisions were made across my meetings?',
  'List all action items, owners, and deadlines.',
  'Are there any budget or timeline conflicts?',
];

let turnCounter = 0;
function createTurnId(prefix: 'usr' | 'ast'): string {
  turnCounter += 1;
  return `${prefix}-${turnCounter}`;
}

export default function MemoryChat({
  meetings,
  messages,
  onMessagesChange,
  onNavigateToCitation,
}: MemoryChatProps) {
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const analyzedMeetings = useMemo(
    () => meetings.filter((m) => m.status !== 'recorded'),
    [meetings]
  );

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const sendQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || isLoading) return;

    setError(null);
    setInput('');

    const userTurn: ChatTurn = {
      id: createTurnId('usr'),
      role: 'user',
      content: trimmed,
    };

    const recentHistory = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    onMessagesChange((prev) => [...prev, userTurn]);

    if (analyzedMeetings.length === 0) {
      const noMeetingsTurn: ChatTurn = {
        id: createTurnId('ast'),
        role: 'assistant',
        content:
          meetings.length > 0
            ? 'You have saved meeting recordings in your workspace, but none have been analyzed yet. Open a recorded meeting and click "Analyze Meeting with Conclude AI" to index it into your memory.'
            : 'No analyzed meetings are available in your workspace yet. Record or upload and analyze a meeting first to search your meeting memory.',
        citations: [],
      };
      onMessagesChange((prev) => [...prev, noMeetingsTurn]);
      return;
    }

    setIsLoading(true);

    try {
      const res = await fetch('/api/chat-memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          meetings: analyzedMeetings,
          history: recentHistory,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.toLowerCase().includes('application/json')) {
        const rawText = await res.text();
        const plainSnippet = rawText
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
        throw new Error(
          `HTTP ${res.status}: Server returned non-JSON response. ${plainSnippet}`
        );
      }

      const data = (await res.json()) as {
        answer?: string;
        citations?: ChatCitation[];
        error?: string;
      };

      if (!res.ok) {
        throw new Error(
          data.error || `HTTP ${res.status}: Failed to search meeting memory.`
        );
      }

      const assistantTurn: ChatTurn = {
        id: createTurnId('ast'),
        role: 'assistant',
        content:
          data.answer ||
          'No matching record was found across your workspace meetings.',
        citations: Array.isArray(data.citations) ? data.citations : [],
      };

      onMessagesChange((prev) => [...prev, assistantTurn]);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not query meeting memory. Please try again.';
      setError(msg);
    } finally {
      setIsLoading(false);
      inputRef.current?.focus();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const handleClearChat = () => {
    onMessagesChange([]);
    setError(null);
    inputRef.current?.focus();
  };

  const meetingCountLabel =
    analyzedMeetings.length === 0
      ? 'No analyzed meetings in your workspace yet'
      : analyzedMeetings.length === 1
      ? 'Searching across 1 analyzed meeting in your workspace'
      : `Searching across ${analyzedMeetings.length} analyzed meetings in your workspace`;

  return (
    <div className="flex flex-col h-[calc(100vh-3.5rem)] lg:h-[calc(100vh-1.25rem)] bg-white">
      {/* Scrollable Main Thread */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-4 sm:px-8 pt-10 pb-8">
          {/* Centered Calm Header */}
          <header className="text-center pb-8 border-b border-[#DDE3EA]">
            <div className="w-11 h-11 rounded-2xl bg-[#F0F4F9] border border-[#DDE3EA] flex items-center justify-center text-[#4F46E5] mx-auto mb-3 shadow-2xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1F1F1F] font-display">
              Ask Your Meeting Memory
            </h1>
            <p className="mt-1.5 text-sm text-[#5F6368]">{meetingCountLabel}</p>
          </header>

          {/* Notice if zero analyzed meetings exist */}
          {analyzedMeetings.length === 0 && messages.length === 0 && (
            <div className="mt-6 p-4 rounded-2xl bg-[#F8FAFD] border border-[#DDE3EA] text-center space-y-1">
              <p className="text-xs font-semibold text-[#1F1F1F]">
                No analyzed meetings indexed yet
              </p>
              <p className="text-xs text-[#5F6368]">
                {meetings.length > 0
                  ? 'Select a saved recording in the sidebar and click "Analyze Meeting with Conclude AI" to make its transcript, slides, and decisions searchable.'
                  : 'Click "Start / Join Meeting" or "Upload Recording" to analyze your first meeting.'}
              </p>
            </div>
          )}

          {/* Empty State with 3 Starter Prompts */}
          {messages.length === 0 && !isLoading && (
            <div className="py-10 space-y-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#5F6368] text-center">
                Try asking
              </p>
              <div className="grid grid-cols-1 gap-2.5 max-w-xl mx-auto">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendQuestion(prompt)}
                    className="group text-left px-5 py-3.5 rounded-2xl bg-[#F0F4F9] hover:bg-[#E4ECF7] text-[#1F1F1F] transition-all flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <span className="text-sm text-[#1F1F1F] font-medium">
                      {prompt}
                    </span>
                    <ArrowUpRight className="w-4 h-4 text-[#5F6368] group-hover:text-[#0B57D0] shrink-0 transition-colors" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Conversation Thread */}
          {messages.length > 0 && (
            <div
              className="py-8 space-y-8"
              aria-label="Meeting memory conversation"
            >
              {messages.map((turn) => {
                if (turn.role === 'user') {
                  return (
                    <div key={turn.id} className="flex justify-end">
                      <div className="max-w-[85%] sm:max-w-[75%] px-5 py-3 rounded-3xl bg-[#F0F4F9] text-[#1F1F1F] text-sm sm:text-base leading-relaxed">
                        {turn.content}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={turn.id} className="flex justify-start">
                    <div className="w-full space-y-3.5">
                      <div className="flex items-center gap-2.5 text-xs font-semibold text-[#1F1F1F]">
                        <span className="w-7 h-7 rounded-full bg-gradient-to-br from-[#0B57D0] to-[#4F46E5] text-white flex items-center justify-center shadow-2xs">
                          <Sparkles className="w-3.5 h-3.5" />
                        </span>
                        <span className="font-display">Conclude Memory</span>
                      </div>

                      <div className="pl-9 space-y-4">
                        <div className="text-sm sm:text-base text-[#1F1F1F] leading-relaxed whitespace-pre-line">
                          {turn.content}
                        </div>

                        {/* Click-to-Verify Cross-Meeting M3 Citation Pills */}
                        {turn.citations && turn.citations.length > 0 && (
                          <div className="space-y-2 pt-1">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5F6368]">
                              Verified Sources (Click to Jump)
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {turn.citations.map((cit, idx) => (
                                <button
                                  key={`${cit.meetingId}-${cit.timestampSec}-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    onNavigateToCitation(
                                      cit.meetingId,
                                      cit.timestampSec
                                    )
                                  }
                                  title={cit.snippet}
                                  aria-label={`Verify source in ${cit.meetingTitle} at ${formatTimestamp(
                                    cit.timestampSec
                                  )}`}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#F0F4F9] hover:bg-[#D3E3FD] text-[#0B57D0] transition-colors cursor-pointer"
                                >
                                  <FileText className="w-3.5 h-3.5 text-[#0B57D0] shrink-0" />
                                  <span className="truncate max-w-[200px] text-[#041E49]">
                                    {cit.meetingTitle}
                                  </span>
                                  <span aria-hidden="true" className="text-[#5F6368]">
                                    •
                                  </span>
                                  <span className="font-mono font-semibold text-[#0B57D0] tabular-nums whitespace-nowrap">
                                    ▶ {formatTimestamp(cit.timestampSec)}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Loading Indicator */}
              {isLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-2.5 pl-9 text-xs font-medium text-[#5F6368]"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-[#0B57D0]" />
                  <span>Searching meeting memory...</span>
                </div>
              )}
            </div>
          )}

          {/* Inline Error Banner */}
          {error && (
            <div
              role="alert"
              className="mt-4 p-4 rounded-2xl bg-[#FCE8E6]/70 border border-[#F5C2C0] text-[#B3261E] flex items-start gap-2 text-xs"
            >
              <ShieldAlert className="w-4 h-4 text-[#B3261E] shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div ref={threadEndRef} />
        </div>
      </div>

      {/* Bottom Floating Pill Search Bar */}
      <div className="sticky bottom-0 bg-white/95 backdrop-blur-md border-t border-[#DDE3EA]/70">
        <div className="max-w-3xl mx-auto px-4 sm:px-8 py-4 space-y-2">
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 rounded-full bg-[#F0F4F9] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#D3E3FD] border border-[#DDE3EA] pl-5 pr-1.5 py-1.5 transition-all"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={isLoading}
              placeholder="Ask anything about past decisions, owners, slides, or conflicts..."
              aria-label="Ask your meeting memory"
              className="flex-1 bg-transparent focus:outline-hidden text-sm text-[#1F1F1F] placeholder:text-[#5F6368]"
            />
            <button
              type="submit"
              disabled={isLoading || !input.trim()}
              aria-label="Send question"
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-semibold bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-40 text-white transition-colors cursor-pointer shrink-0"
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>Ask</span>
            </button>
          </form>

          <div className="flex items-center justify-between text-[11px] text-[#5F6368] px-2">
            <span>
              Answers are grounded strictly in your analyzed meetings with click-to-verify timestamps.
            </span>
            {messages.length > 0 && (
              <button
                type="button"
                disabled={isLoading}
                onClick={handleClearChat}
                className="inline-flex items-center gap-1 text-[#5F6368] hover:text-[#B3261E] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" />
                Clear Chat
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
