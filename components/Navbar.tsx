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
    <div className="flex flex-col h-full bg-[#F0F4F9] w-[272px] shrink-0 select-none">
      {/* Top: Clean Conclude AI Brand */}
      <div className="h-16 px-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#0B57D0] to-[#4F46E5] flex items-center justify-center text-white shadow-xs">
            <Layers className="w-4 h-4" />
          </div>
          <span className="text-[15px] font-semibold tracking-tight text-[#1F1F1F] font-display">
            Conclude AI
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close sidebar"
          className="lg:hidden p-1.5 text-[#444746] hover:text-[#1F1F1F] hover:bg-[#E1E7F0]/70 rounded-full transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary M3 Extended FAB & Secondary Pill Navigation Links */}
      <div className="px-3 pb-3 space-y-1.5">
        <div className="pb-1.5">
          <button
            type="button"
            onClick={() => {
              onStartJoinMeetingClick();
              setMobileOpen(false);
            }}
            className={`w-full inline-flex items-center gap-3 rounded-2xl bg-[#C2E7FF] hover:bg-[#B3DDF8] text-[#001D35] font-medium text-xs sm:text-[13px] px-5 py-3.5 shadow-sm hover:shadow-md transition-all cursor-pointer ${
              activeView === 'lobby' ? 'ring-2 ring-[#0B57D0]/30' : ''
            }`}
          >
            <Video className="w-4 h-4 text-[#001D35] shrink-0" />
            <span>Start / Join Meeting</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onUploadRecordingClick();
            setMobileOpen(false);
          }}
          className={`w-full inline-flex items-center gap-3 px-4 py-2.5 rounded-full text-xs sm:text-[13px] transition-colors cursor-pointer ${
            activeView === 'upload'
              ? 'bg-[#D3E3FD] text-[#041E49] font-medium'
              : 'text-[#444746] hover:bg-[#E1E7F0]/70 hover:text-[#1F1F1F] font-medium'
          }`}
        >
          <UploadCloud
            className={`w-4 h-4 shrink-0 ${
              activeView === 'upload' ? 'text-[#0B57D0]' : 'text-[#5F6368]'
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
          className={`w-full inline-flex items-center gap-3 px-4 py-2.5 rounded-full text-xs sm:text-[13px] transition-colors cursor-pointer ${
            activeView === 'memory'
              ? 'bg-[#D3E3FD] text-[#041E49] font-medium'
              : 'text-[#444746] hover:bg-[#E1E7F0]/70 hover:text-[#1F1F1F] font-medium'
          }`}
        >
          <Sparkles
            className={`w-4 h-4 shrink-0 ${
              activeView === 'memory' ? 'text-[#4F46E5]' : 'text-[#0B57D0]'
            }`}
          />
          <span>Ask Memory</span>
        </button>
      </div>

      {/* Section: Your Meetings */}
      <div className="px-5 pt-3 pb-2 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5F6368]">
          Your Meetings
        </span>
        <span className="text-[11px] font-mono text-[#5F6368] tabular-nums">
          {meetings.length}
        </span>
      </div>

      <nav
        aria-label="Your Meetings"
        className="flex-1 overflow-y-auto px-3 space-y-1 pb-4"
      >
        {meetings.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-xs font-medium text-[#444746]">No meetings yet</p>
            <p className="text-[11px] text-[#5F6368] mt-1">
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
                className={`relative group flex items-center rounded-2xl transition-colors ${
                  isSelected
                    ? 'bg-[#D3E3FD] text-[#041E49] font-medium'
                    : 'text-[#444746] hover:bg-[#E1E7F0]/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectMeeting(mtg.meetingId);
                    setMobileOpen(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 cursor-pointer min-w-0 flex-1"
                >
                  <div className="flex items-start gap-2.5">
                    {isLiveRecorded || isRecordedOnly ? (
                      <Radio
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          isSelected ? 'text-[#0B57D0]' : 'text-[#5F6368]'
                        }`}
                      />
                    ) : (
                      <FileText
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          isSelected ? 'text-[#0B57D0]' : 'text-[#5F6368]'
                        }`}
                      />
                    )}
                    <div className="min-w-0 flex-1 pr-5">
                      <p
                        className={`text-xs truncate ${
                          isSelected
                            ? 'font-semibold text-[#041E49]'
                            : 'font-medium text-[#1F1F1F]'
                        }`}
                      >
                        {mtg.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-[#5F6368] font-mono tabular-nums">
                        <Calendar className="w-3 h-3 text-[#5F6368] shrink-0" />
                        <span>{mtg.date}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTimestamp(mtg.durationSec)}</span>
                        <span aria-hidden="true">·</span>
                        {isRecordedOnly ? (
                          <span className="font-sans text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#FEF7E0] text-[#B06000]">
                            Recorded
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-sans text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#E6F4EA] text-[#137333]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#137333] inline-block" />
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
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 absolute right-2.5 top-2.5 p-1.5 rounded-full text-[#5F6368] hover:text-[#B3261E] hover:bg-[#FCE8E6] transition-all cursor-pointer"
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
      <div className="lg:hidden sticky top-0 z-30 h-14 px-4 bg-[#F0F4F9] border-b border-[#DDE3EA] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open meetings sidebar"
            className="p-2 -ml-1.5 rounded-full text-[#444746] hover:text-[#1F1F1F] hover:bg-[#E1E7F0]/70 transition-colors"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#0B57D0] to-[#4F46E5] flex items-center justify-center text-white shadow-2xs">
            <Layers className="w-3.5 h-3.5" />
          </div>
          <span className="text-sm font-semibold text-[#1F1F1F] font-display">
            Conclude AI
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onUploadRecordingClick}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              activeView === 'upload'
                ? 'bg-[#D3E3FD] text-[#041E49]'
                : 'bg-white text-[#444746] border border-[#DDE3EA]'
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            Upload
          </button>
          <button
            type="button"
            onClick={onStartJoinMeetingClick}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#C2E7FF] text-[#001D35] shadow-2xs"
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
            className="fixed inset-0 bg-black/30 backdrop-blur-2xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
