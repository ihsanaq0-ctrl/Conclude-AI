'use client';

import React, {
  useRef,
  useState,
  useEffect,
  forwardRef,
  useImperativeHandle,
} from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Presentation,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  BarChart3,
  Network,
  Table,
  X,
} from 'lucide-react';
import { VisualSlide, formatTimestamp } from '@/lib/types';

export interface SyncVideoPlayerHandle {
  seekTo: (seconds: number) => void;
}

interface SyncVideoPlayerProps {
  mediaUrl: string | null;
  mediaFileName?: string | null;
  durationSec: number;
  currentTimeSec: number;
  onTimeUpdate: (seconds: number) => void;
  visualSlides: VisualSlide[];
  activeSlideId: string | null;
  onSelectSlide: (slide: VisualSlide) => void;
  compact?: boolean;
  onCloseCompact?: () => void;
}

const SyncVideoPlayer = forwardRef<SyncVideoPlayerHandle, SyncVideoPlayerProps>(
  function SyncVideoPlayer(
    {
      mediaUrl,
      mediaFileName,
      durationSec,
      currentTimeSec,
      onTimeUpdate,
      visualSlides,
      activeSlideId,
      onSelectSlide,
      compact = false,
      onCloseCompact,
    },
    ref
  ) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [isDrawerOpen, setIsDrawerOpen] = useState(false);

    const selectedSlide =
      visualSlides.find((s) => s.slideId === activeSlideId) || visualSlides[0] || null;

    // Simulated playback timer when in Demo Mode (no uploaded mediaUrl)
    useEffect(() => {
      if (mediaUrl || !isPlaying) return;

      const interval = setInterval(() => {
        onTimeUpdate(
          currentTimeSec + 1 >= durationSec ? 0 : Math.floor(currentTimeSec + 1)
        );
      }, 1000);

      return () => clearInterval(interval);
    }, [mediaUrl, isPlaying, currentTimeSec, durationSec, onTimeUpdate]);

    // Sync HTML5 video element currentTime if changed externally
    useEffect(() => {
      if (videoRef.current && mediaUrl) {
        const diff = Math.abs(videoRef.current.currentTime - currentTimeSec);
        if (diff > 1.5) {
          videoRef.current.currentTime = currentTimeSec;
        }
      }
    }, [currentTimeSec, mediaUrl]);

    useImperativeHandle(ref, () => ({
      seekTo: (seconds: number) => {
        const clamped = Math.max(0, Math.min(seconds, durationSec));
        if (videoRef.current && mediaUrl) {
          videoRef.current.currentTime = clamped;
          videoRef.current.play().catch(() => {});
          setIsPlaying(true);
        } else {
          setIsPlaying(true);
        }
        onTimeUpdate(clamped);
      },
    }));

    const togglePlay = () => {
      if (videoRef.current && mediaUrl) {
        if (videoRef.current.paused) {
          videoRef.current.play().catch(() => {});
          setIsPlaying(true);
        } else {
          videoRef.current.pause();
          setIsPlaying(false);
        }
      } else {
        setIsPlaying((prev) => !prev);
      }
    };

    const handleReset = () => {
      if (videoRef.current && mediaUrl) {
        videoRef.current.currentTime = 0;
      }
      onTimeUpdate(0);
    };

    const handleSlideClick = (slide: VisualSlide) => {
      onSelectSlide(slide);
      setIsDrawerOpen(true);
      if (videoRef.current && mediaUrl) {
        videoRef.current.currentTime = slide.timestampSec;
      }
      onTimeUpdate(slide.timestampSec);
    };

    const getSlideGraphicIcon = (slideId: string) => {
      if (slideId === 'S1') return <Network className="w-5 h-5 text-[#2563EB]" />;
      if (slideId === 'S2') return <BarChart3 className="w-5 h-5 text-[#2563EB]" />;
      return <Table className="w-5 h-5 text-[#2563EB]" />;
    };

    // COMPACT MINI PLAYER BAR (Used at top of Meeting Notes tab when verifying timestamps)
    if (compact) {
      return (
        <div
          data-testid="compact-verify-player"
          className="bg-[#F9FAFB] border border-gray-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-4"
        >
          {/* Hidden video/audio element when a real file is loaded in compact mode */}
          {mediaUrl && (
            <video
              ref={videoRef}
              src={mediaUrl}
              onTimeUpdate={(e) =>
                onTimeUpdate(Math.floor(e.currentTarget.currentTime))
              }
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              className="hidden"
            />
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause playback' : 'Start playback'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-gray-800 text-white transition-colors cursor-pointer"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  Play
                </>
              )}
            </button>
            <span
              data-testid="player-timestamp"
              className="font-mono text-xs font-semibold text-[#111827] tabular-nums whitespace-nowrap"
            >
              {formatTimestamp(currentTimeSec)} / {formatTimestamp(durationSec)}
            </span>
          </div>

          <div className="flex-1 min-w-[180px] flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={durationSec}
              value={currentTimeSec}
              aria-label="Seek meeting timeline"
              onChange={(e) => {
                const val = Number(e.target.value);
                if (videoRef.current && mediaUrl) {
                  videoRef.current.currentTime = val;
                }
                onTimeUpdate(val);
              }}
              className="w-full accent-[#2563EB] h-1.5 bg-gray-200 rounded-lg cursor-pointer"
            />
            {selectedSlide && (
              <span className="hidden sm:inline-flex items-center gap-1 text-xs text-[#6B7280] whitespace-nowrap">
                <Presentation className="w-3.5 h-3.5 text-[#2563EB]" />
                {selectedSlide.slideId}
              </span>
            )}
          </div>

          {onCloseCompact && (
            <button
              type="button"
              onClick={onCloseCompact}
              aria-label="Hide mini player"
              className="p-1 text-gray-400 hover:text-gray-700 rounded-md cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      );
    }

    // FULL VIDEO + SLIDES STRIP (Used in Tab 2: Video, Slides & Transcript)
    return (
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <div className="border-b border-gray-200">
          {mediaUrl ? (
            <div className="relative aspect-video w-full bg-gray-950 flex items-center justify-center">
              <video
                ref={videoRef}
                src={mediaUrl}
                controls
                onTimeUpdate={(e) =>
                  onTimeUpdate(Math.floor(e.currentTarget.currentTime))
                }
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="p-5 sm:p-6 bg-[#F9FAFB] flex flex-col justify-between gap-5">
              {selectedSlide && (
                <div className="py-5 px-5 rounded-xl bg-white border border-gray-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
                        {getSlideGraphicIcon(selectedSlide.slideId)}
                      </div>
                      <span className="text-sm font-semibold text-[#111827] truncate">
                        {selectedSlide.title}
                      </span>
                    </div>
                    <span className="text-xs font-mono text-[#6B7280] tabular-nums whitespace-nowrap shrink-0">
                      Slide @ {formatTimestamp(selectedSlide.timestampSec)}
                    </span>
                  </div>
                  <p className="text-xs font-mono text-[#374151] bg-[#F9FAFB] border border-gray-200 rounded-lg p-3 leading-relaxed">
                    {selectedSlide.extractedText}
                  </p>
                </div>
              )}

              <div className="space-y-2.5">
                <input
                  type="range"
                  min={0}
                  max={durationSec}
                  value={currentTimeSec}
                  aria-label="Seek meeting timeline"
                  onChange={(e) => onTimeUpdate(Number(e.target.value))}
                  className="w-full accent-[#2563EB] h-1.5 bg-gray-200 rounded-lg cursor-pointer"
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={isPlaying ? 'Pause playback' : 'Start playback'}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-gray-800 text-white transition-colors cursor-pointer"
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          Play
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleReset}
                      aria-label="Reset playback to start"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-gray-100 text-[#374151] border border-gray-200 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      00:00
                    </button>
                  </div>

                  <span
                    data-testid="player-timestamp"
                    className="font-mono text-xs font-semibold text-[#374151] bg-white border border-gray-200 px-2.5 py-1 rounded-md tabular-nums whitespace-nowrap shrink-0"
                  >
                    {formatTimestamp(currentTimeSec)} / {formatTimestamp(durationSec)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {mediaUrl && (
            <div className="px-4 py-2.5 bg-[#F9FAFB] border-t border-gray-200 flex items-center justify-between text-xs">
              <span className="text-[#6B7280] truncate max-w-[240px]">
                Recording: <strong className="text-[#111827]">{mediaFileName}</strong>
              </span>
              <span
                data-testid="player-timestamp"
                className="font-mono text-[#2563EB] font-semibold tabular-nums whitespace-nowrap"
              >
                {formatTimestamp(currentTimeSec)}
              </span>
            </div>
          )}
        </div>

        {/* Compact Slides Strip */}
        <div className="p-4 space-y-3 bg-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Presentation className="w-4 h-4 text-[#2563EB]" />
              <h3 className="text-xs font-semibold text-[#111827]">
                Slides ({visualSlides.length})
              </h3>
            </div>
            {visualSlides.length > 0 && (
              <button
                type="button"
                onClick={() => setIsDrawerOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#6B7280] hover:text-[#111827] transition-colors cursor-pointer"
              >
                {isDrawerOpen ? (
                  <>
                    Hide Detail
                    <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    Slide Insight
                    <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            )}
          </div>

          {visualSlides.length === 0 ? (
            <p className="text-xs text-[#6B7280] py-2">
              No visual slides detected in this recording.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {visualSlides.map((slide) => {
                const isSelected = selectedSlide?.slideId === slide.slideId;
                const cleanTitle = slide.title.replace(/^S\d+:\s*/, '');
                return (
                  <button
                    key={slide.slideId}
                    type="button"
                    onClick={() => handleSlideClick(slide)}
                    className={`text-left p-2.5 rounded-lg border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/60 border-[#2563EB] text-[#111827]'
                        : 'bg-[#F9FAFB] border-gray-200 hover:border-gray-300 text-[#374151]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 mb-1">
                      <span
                        className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                          isSelected
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-gray-200/80 text-[#374151]'
                        }`}
                      >
                        {slide.slideId}
                      </span>
                      <span className="text-[11px] font-mono text-[#6B7280] tabular-nums">
                        {formatTimestamp(slide.timestampSec)}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[#111827] truncate">
                      {cleanTitle}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {isDrawerOpen && selectedSlide && (
            <div
              data-testid="slide-detail-drawer"
              className="mt-2 p-3.5 rounded-lg bg-[#F9FAFB] border border-gray-200 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-[#2563EB]" />
                  {selectedSlide.title}
                </span>
                <span className="text-xs font-mono text-[#6B7280] tabular-nums">
                  {formatTimestamp(selectedSlide.timestampSec)}
                </span>
              </div>

              <p className="text-xs text-[#374151] leading-relaxed">
                {selectedSlide.visualInsight}
              </p>

              <div className="pt-2 border-t border-gray-200/80 space-y-1">
                <span className="text-[11px] font-medium text-[#6B7280] flex items-center gap-1">
                  <FileText className="w-3 h-3 text-gray-400" />
                  Extracted Text
                </span>
                <p className="text-xs font-mono text-[#374151] bg-white border border-gray-200 rounded p-2">
                  {selectedSlide.extractedText}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);

export default SyncVideoPlayer;
