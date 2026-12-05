'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  FileDown,
  FileText,
  CalendarPlus,
  Copy,
  Check,
  Send,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Webhook,
} from 'lucide-react';
import { MeetingRecord } from '@/lib/types';
import {
  exportToMarkdown,
  exportToPrintPDF,
  exportActionItemsToICS,
  formatForSlackOrJira,
} from '@/lib/exporters';

const WEBHOOK_STORAGE_KEY = 'conclude_ai_webhook_url';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  meeting: MeetingRecord;
}

export default function ExportModal({
  isOpen,
  onClose,
  meeting,
}: ExportModalProps) {
  const [copied, setCopied] = useState(false);
  const [downloadFeedback, setDownloadFeedback] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      return window.localStorage.getItem(WEBHOOK_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [approvedOnly, setApprovedOnly] = useState<boolean>(true);
  const [isDispatching, setIsDispatching] = useState<boolean>(false);
  const [dispatchResult, setDispatchResult] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Close modal on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const approvedCount = meeting.actionItems.filter((a) => a.approved).length;
  const itemsToDispatch = approvedOnly
    ? meeting.actionItems.filter((a) => a.approved)
    : meeting.actionItems;

  const handleWebhookUrlChange = (value: string) => {
    setWebhookUrl(value);
    setDispatchResult(null);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(WEBHOOK_STORAGE_KEY, value);
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  const triggerBriefDownloadFeedback = (label: string) => {
    setDownloadFeedback(label);
    setTimeout(() => {
      setDownloadFeedback((prev) => (prev === label ? null : prev));
    }, 2500);
  };

  const handlePdfExport = () => {
    exportToPrintPDF(meeting);
    triggerBriefDownloadFeedback('Print / Save as PDF dialog opened.');
  };

  const handleMarkdownExport = () => {
    exportToMarkdown(meeting);
    triggerBriefDownloadFeedback('Markdown report (.md) downloaded.');
  };

  const handleIcsExport = () => {
    exportActionItemsToICS(meeting);
    triggerBriefDownloadFeedback('Calendar invite file (.ics) downloaded.');
  };

  const handleCopySummary = async () => {
    const formatted = formatForSlackOrJira(meeting);
    let didCopy = false;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(formatted);
        didCopy = true;
      } catch {
        // Sandboxed iframes often restrict navigator.clipboard; fall back below.
      }
    }

    if (!didCopy && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = formatted;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '0';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        didCopy = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        didCopy = false;
      }
    }

    if (didCopy) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      setDownloadFeedback('Unable to access clipboard in this browser context.');
    }
  };

  const handleDispatchWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = webhookUrl.trim();
    if (!trimmedUrl) {
      setDispatchResult({
        type: 'error',
        message: 'Please enter a Slack, Discord, Zapier, or Jira webhook URL.',
      });
      return;
    }

    if (approvedOnly && itemsToDispatch.length === 0 && meeting.decisions.length === 0) {
      setDispatchResult({
        type: 'error',
        message: 'No approved items or decisions available to send.',
      });
      return;
    }

    setIsDispatching(true);
    setDispatchResult(null);

    try {
      const res = await fetch('/api/dispatch-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhookUrl: trimmedUrl,
          meetingTitle: meeting.title,
          meetingDate: meeting.date,
          actionItems: itemsToDispatch,
          decisions: meeting.decisions,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.toLowerCase().includes('application/json')) {
        throw new Error(`HTTP ${res.status}: Unexpected server response.`);
      }

      const data = (await res.json()) as {
        ok?: boolean;
        status?: number;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        throw new Error(
          data.error || `Webhook dispatch failed (HTTP ${res.status}).`
        );
      }

      setDispatchResult({
        type: 'success',
        message: `Dispatched ${meeting.decisions.length} decision${
          meeting.decisions.length === 1 ? '' : 's'
        } & ${itemsToDispatch.length} action item${
          itemsToDispatch.length === 1 ? '' : 's'
        } (HTTP ${data.status ?? 200}).`,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to send webhook payload.';
      setDispatchResult({ type: 'error', message: msg });
    } finally {
      setIsDispatching(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-xl rounded-3xl bg-white shadow-2xl border border-[#E1E7F0] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#DDE3EA] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="export-modal-title"
              className="text-base font-bold text-[#1F1F1F] tracking-tight font-display"
            >
              Export &amp; Dispatch
            </h2>
            <p className="text-xs text-[#5F6368] truncate mt-0.5">
              {meeting.title} · {meeting.date}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="p-2 rounded-full text-[#5F6368] hover:text-[#1F1F1F] hover:bg-[#F0F4F9] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {/* SECTION 1: Download Reports */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368]">
                1. Download Reports
              </h3>
              {downloadFeedback && (
                <span
                  role="status"
                  className="text-xs font-medium text-[#137333]"
                >
                  {downloadFeedback}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={handlePdfExport}
                className="flex flex-col items-start gap-2.5 p-4 rounded-2xl bg-[#F8FAFD] hover:bg-[#F0F4F9] border border-[#DDE3EA] text-left transition-all cursor-pointer group"
              >
                <span className="w-9 h-9 rounded-xl bg-white border border-[#DDE3EA] flex items-center justify-center text-[#0B57D0] group-hover:bg-[#D3E3FD] group-hover:text-[#041E49] transition-colors">
                  <FileDown className="w-4 h-4" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#1F1F1F]">
                    Save as PDF
                  </p>
                  <p className="text-[11px] text-[#5F6368] mt-0.5">
                    Print-ready audit doc
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={handleMarkdownExport}
                className="flex flex-col items-start gap-2.5 p-4 rounded-2xl bg-[#F8FAFD] hover:bg-[#F0F4F9] border border-[#DDE3EA] text-left transition-all cursor-pointer group"
              >
                <span className="w-9 h-9 rounded-xl bg-white border border-[#DDE3EA] flex items-center justify-center text-[#0B57D0] group-hover:bg-[#D3E3FD] group-hover:text-[#041E49] transition-colors">
                  <FileText className="w-4 h-4" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#1F1F1F]">
                    Download Markdown
                  </p>
                  <p className="text-[11px] text-[#5F6368] mt-0.5">
                    Clean .md MoM file
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={handleIcsExport}
                className="flex flex-col items-start gap-2.5 p-4 rounded-2xl bg-[#F8FAFD] hover:bg-[#F0F4F9] border border-[#DDE3EA] text-left transition-all cursor-pointer group"
              >
                <span className="w-9 h-9 rounded-xl bg-white border border-[#DDE3EA] flex items-center justify-center text-[#0B57D0] group-hover:bg-[#D3E3FD] group-hover:text-[#041E49] transition-colors">
                  <CalendarPlus className="w-4 h-4" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#1F1F1F]">
                    Add to Calendar
                  </p>
                  <p className="text-[11px] text-[#5F6368] mt-0.5">
                    Action items (.ics)
                  </p>
                </div>
              </button>
            </div>
          </section>

          {/* SECTION 2: Quick Copy */}
          <section className="space-y-2.5 pt-1 border-t border-[#DDE3EA]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368] pt-3">
              2. Quick Copy
            </h3>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-[#F8FAFD] border border-[#DDE3EA]">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-[#1F1F1F]">
                  Slack, Jira &amp; Email Summary
                </p>
                <p className="text-[11px] text-[#5F6368]">
                  Copies decisions &amp; {approvedCount > 0 ? `${approvedCount} approved` : `${meeting.actionItems.length}`} action items ready to paste.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopySummary}
                className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  copied
                    ? 'bg-[#E6F4EA] text-[#137333] border-[#CEEAD6]'
                    : 'bg-white hover:bg-[#F0F4F9] text-[#041E49] border-[#DDE3EA]'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Formatted Summary
                  </>
                )}
              </button>
            </div>
          </section>

          {/* SECTION 3: Active Webhook Dispatch */}
          <section className="space-y-3 pt-1 border-t border-[#DDE3EA]">
            <div className="flex items-center justify-between pt-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368] flex items-center gap-1.5">
                <Webhook className="w-3.5 h-3.5 text-[#0B57D0]" />
                3. Active Webhook Dispatch
              </h3>
              <span className="text-[11px] text-[#5F6368]">
                Slack · Discord · Zapier · Jira
              </span>
            </div>

            <form onSubmit={handleDispatchWebhook} className="space-y-3">
              <div>
                <label
                  htmlFor="webhook-url-input"
                  className="sr-only"
                >
                  Webhook URL
                </label>
                <input
                  id="webhook-url-input"
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => handleWebhookUrlChange(e.target.value)}
                  disabled={isDispatching}
                  placeholder="https://hooks.slack.com/services/... or Zapier webhook URL"
                  className="w-full bg-[#F8FAFD] border border-[#DDE3EA] focus:border-[#0B57D0] focus:bg-white focus:ring-2 focus:ring-[#D3E3FD] focus:outline-hidden rounded-xl px-3.5 py-2.5 text-xs text-[#1F1F1F] placeholder:text-[#5F6368] transition-all"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-[#444746] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={approvedOnly}
                    onChange={(e) => {
                      setApprovedOnly(e.target.checked);
                      setDispatchResult(null);
                    }}
                    className="w-4 h-4 rounded border-[#DDE3EA] accent-[#0B57D0] cursor-pointer"
                  />
                  <span>
                    Approved Action Items Only{' '}
                    <span className="text-[#5F6368]">
                      ({approvedOnly ? approvedCount : meeting.actionItems.length} of{' '}
                      {meeting.actionItems.length})
                    </span>
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={isDispatching || !webhookUrl.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-semibold bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-45 text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isDispatching ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Sending...
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      Send to Webhook
                    </>
                  )}
                </button>
              </div>

              {dispatchResult && (
                <div
                  role={dispatchResult.type === 'error' ? 'alert' : 'status'}
                  className={`p-3.5 rounded-2xl border text-xs flex items-start gap-2 ${
                    dispatchResult.type === 'success'
                      ? 'bg-[#E6F4EA] border-[#CEEAD6] text-[#137333]'
                      : 'bg-[#FCE8E6]/70 border-[#F5C2C0] text-[#B3261E]'
                  }`}
                >
                  {dispatchResult.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-[#137333] shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-[#B3261E] shrink-0 mt-0.5" />
                  )}
                  <span>{dispatchResult.message}</span>
                </div>
              )}
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
