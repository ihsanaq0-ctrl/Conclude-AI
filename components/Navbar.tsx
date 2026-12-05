'use client';

import React, { useState } from 'react';
import {
  Layers,
  Video,
  UploadCloud,
  FileText,
  Calendar,
  Menu,
  X,
  Radio,
  Trash2,
  Sparkles,
} from 'lucide-react';
import { MeetingRecord, WorkspaceViewMode, formatTimestamp } from '@/lib/types';

interface NavbarProps {
  meetings: MeetingRecord[];
  activeMeetingId: string | null;
  activeView: WorkspaceViewMode;
  onSelectMeeting: (meetingId: string) => void;
  onDeleteMeeting?: (meetingId: string) => void;
  onStartJoinMeetingClick: () => void;
  onUploadRecordingClick: () => void;
  onAskMemoryClick: () => void;
  recordingMeetingIds?: string[];
}

export default function Navbar({
  meetings,
  activeMeetingId,
  activeView,
  onSelectMeeting,
  onDeleteMeeting,
  onStartJoinMeetingClick,
  onUploadRecordingClick,
  onAskMemoryClick,
  recordingMeetingIds = [],
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#F9FAFB] border-r border-gray-200 w-[260px] shrink-0 select-none">
      {/* Top: Clean Conclude AI Brand */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-gray-200/80">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-[#111827] flex items-center justify-center text-white">
            <Layers className="w-3.5 h-3.5" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-[#111827]">
            Conclude AI
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close sidebar"
          className="lg:hidden p-1 text-gray-500 hover:text-gray-900 rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary CTA & Secondary Navigation Links */}
      <div className="p-3 space-y-1.5">
        <button
          type="button"
          onClick={() => {
            onStartJoinMeetingClick();
            setMobileOpen(false);
          }}
          className={`w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeView === 'lobby'
              ? 'bg-[#2563EB] text-white shadow-2xs'
              : 'bg-[#111827] hover:bg-gray-800 text-white shadow-2xs'
          }`}
        >
          <Video className="w-3.5 h-3.5 shrink-0" />
          <span>Start / Join Meeting</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onUploadRecordingClick();
            setMobileOpen(false);
          }}
          className={`w-full inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            activeView === 'upload'
              ? 'bg-white text-[#2563EB] font-semibold shadow-2xs border border-gray-200/90'
              : 'text-[#374151] hover:bg-gray-200/60 hover:text-[#111827] border border-transparent'
          }`}
        >
          <UploadCloud
            className={`w-3.5 h-3.5 shrink-0 ${
              activeView === 'upload' ? 'text-[#2563EB]' : 'text-gray-500'
            }`}
          />
          <span>Upload Recording</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onAskMemoryClick();
            setMobileOpen(false);
          }}
          className={`w-full inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            activeView === 'memory'
              ? 'bg-white text-[#2563EB] font-semibold shadow-2xs border border-gray-200/90'
              : 'text-[#374151] hover:bg-gray-200/60 hover:text-[#111827] border border-transparent'
          }`}
        >
          <Sparkles
            className={`w-3.5 h-3.5 shrink-0 ${
              activeView === 'memory' ? 'text-[#2563EB]' : 'text-gray-500'
            }`}
          />
          <span>Ask Memory</span>
        </button>
      </div>

      {/* Section: Your Meetings */}
      <div className="px-3 pt-2 pb-1.5 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
          Your Meetings
        </span>
        <span className="text-[11px] font-mono text-[#6B7280] tabular-nums">
          {meetings.length}
        </span>
      </div>

      <nav
        aria-label="Your Meetings"
        className="flex-1 overflow-y-auto px-2 space-y-0.5 pb-4"
      >
        {meetings.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-xs font-medium text-[#6B7280]">No meetings yet</p>
            <p className="text-[11px] text-gray-400 mt-1">
              Start a live meeting or upload a recording.
            </p>
          </div>
        ) : (
          meetings.map((mtg) => {
            const isSelected =
              activeView === 'workspace' && mtg.meetingId === activeMeetingId;
            const isLiveRecorded = recordingMeetingIds.includes(mtg.meetingId);
            const isRecordedOnly = mtg.status === 'recorded';

            return (
              <div
                key={mtg.meetingId}
                className={`relative group flex items-center rounded-lg transition-colors ${
                  isSelected
                    ? 'bg-white text-[#111827] shadow-2xs border border-gray-200/90'
                    : 'text-[#374151] hover:bg-gray-200/50 border border-transparent'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectMeeting(mtg.meetingId);
                    setMobileOpen(false);
                  }}
                  className="w-full text-left px-3 py-2.5 cursor-pointer min-w-0 flex-1"
                >
                  <div className="flex items-start gap-2.5">
                    {isLiveRecorded || isRecordedOnly ? (
                      <Radio
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          isSelected ? 'text-[#2563EB]' : 'text-gray-400'
                        }`}
                      />
                    ) : (
                      <FileText
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          isSelected ? 'text-[#2563EB]' : 'text-gray-400'
                        }`}
                      />
                    )}
                    <div className="min-w-0 flex-1 pr-5">
                      <p
                        className={`text-xs truncate ${
                          isSelected
                            ? 'font-semibold text-[#111827]'
                            : 'font-medium text-[#374151] group-hover:text-[#111827]'
                        }`}
                      >
                        {mtg.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-[#6B7280] font-mono tabular-nums">
                        <Calendar className="w-3 h-3 text-gray-400 shrink-0" />
                        <span>{mtg.date}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTimestamp(mtg.durationSec)}</span>
                        <span aria-hidden="true">·</span>
                        {isRecordedOnly ? (
                          <span className="font-sans text-[10px] font-medium px-1.5 py-0.2 rounded bg-gray-200/70 text-[#374151]">
                            Recorded
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-sans text-[10px] font-medium px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                            Analyzed
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>

                {onDeleteMeeting && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteMeeting(mtg.meetingId);
                    }}
                    aria-label={`Delete ${mtg.title}`}
                    title="Delete meeting"
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 absolute right-2 top-2.5 p-1 rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50 transition-all cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </nav>
    </div>
  );

  return (
    <>
      {/* Mobile Top Bar */}
      <div className="lg:hidden sticky top-0 z-30 h-14 px-4 bg-[#F9FAFB] border-b border-gray-200 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open meetings sidebar"
            className="p-1.5 -ml-1.5 rounded-lg text-gray-600 hover:text-gray-900 hover:bg-gray-200/60"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="w-6 h-6 rounded-md bg-[#111827] flex items-center justify-center text-white">
            <Layers className="w-3.5 h-3.5" />
          </div>
          <span className="text-sm font-semibold text-[#111827]">Conclude AI</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onUploadRecordingClick}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border ${
              activeView === 'upload'
                ? 'bg-blue-50 text-[#2563EB] border-blue-200'
                : 'bg-white text-[#374151] border-gray-200'
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            Upload
          </button>
          <button
            type="button"
            onClick={onStartJoinMeetingClick}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#111827] text-white"
          >
            <Video className="w-3.5 h-3.5" />
            Meet
          </button>
        </div>
      </div>

      {/* Desktop Fixed Left Sidebar */}
      <aside className="hidden lg:block h-screen sticky top-0 shrink-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-gray-900/30 backdrop-blur-2xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
