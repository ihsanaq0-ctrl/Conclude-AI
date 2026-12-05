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
      <div className="w-full max-w-xl bg-white border border-gray-200 rounded-2xl shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="export-modal-title"
              className="text-base font-bold text-[#111827] tracking-tight"
            >
              Export &amp; Dispatch
            </h2>
            <p className="text-xs text-[#6B7280] truncate mt-0.5">
              {meeting.title} · {meeting.date}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-gray-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {/* SECTION 1: Download Reports */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                1. Download Reports
              </h3>
              {downloadFeedback && (
                <span
                  role="status"
                  className="text-xs font-medium text-emerald-700"
                >
                  {downloadFeedback}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={handlePdfExport}
                className="flex flex-col items-start gap-2 p-3.5 rounded-xl bg-[#F9FAFB] hover:bg-white border border-gray-200 hover:border-gray-300 text-left transition-all cursor-pointer group"
              >
                <span className="w-8 h-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-[#111827] group-hover:text-[#2563EB] group-hover:border-blue-200 transition-colors">
                  <FileDown className="w-4 h-4" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#111827]">
                    Save as PDF
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    Print-ready audit doc
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={handleMarkdownExport}
                className="flex flex-col items-start gap-2 p-3.5 rounded-xl bg-[#F9FAFB] hover:bg-white border border-gray-200 hover:border-gray-300 text-left transition-all cursor-pointer group"
              >
                <span className="w-8 h-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-[#111827] group-hover:text-[#2563EB] group-hover:border-blue-200 transition-colors">
                  <FileText className="w-4 h-4" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#111827]">
                    Download Markdown
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    Clean .md MoM file
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={handleIcsExport}
                className="flex flex-col items-start gap-2 p-3.5 rounded-xl bg-[#F9FAFB] hover:bg-white border border-gray-200 hover:border-gray-300 text-left transition-all cursor-pointer group"
              >
                <span className="w-8 h-8 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-[#111827] group-hover:text-[#2563EB] group-hover:border-blue-200 transition-colors">
                  <CalendarPlus className="w-4 h-4" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-[#111827]">
                    Add to Calendar
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    Action items (.ics)
                  </p>
                </div>
              </button>
            </div>
          </section>

          {/* SECTION 2: Quick Copy */}
          <section className="space-y-2.5 pt-1 border-t border-gray-100">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] pt-3">
              2. Quick Copy
            </h3>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F9FAFB] border border-gray-200">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-[#111827]">
                  Slack, Jira &amp; Email Summary
                </p>
                <p className="text-[11px] text-[#6B7280]">
                  Copies decisions &amp; {approvedCount > 0 ? `${approvedCount} approved` : `${meeting.actionItems.length}`} action items ready to paste.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopySummary}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  copied
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-white hover:bg-gray-50 text-[#111827] border-gray-200'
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
          <section className="space-y-3 pt-1 border-t border-gray-100">
            <div className="flex items-center justify-between pt-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] flex items-center gap-1.5">
                <Webhook className="w-3.5 h-3.5 text-[#2563EB]" />
                3. Active Webhook Dispatch
              </h3>
              <span className="text-[11px] text-[#6B7280]">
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
                  className="w-full bg-[#F9FAFB] border border-gray-200 focus:border-[#111827] focus:bg-white focus:outline-hidden rounded-xl px-3.5 py-2.5 text-xs text-[#111827] placeholder:text-gray-400 transition-colors"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-[#374151] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={approvedOnly}
                    onChange={(e) => {
                      setApprovedOnly(e.target.checked);
                      setDispatchResult(null);
                    }}
                    className="w-4 h-4 rounded border-gray-300 text-[#111827] focus:ring-[#111827] cursor-pointer"
                  />
                  <span>
                    Approved Action Items Only{' '}
                    <span className="text-[#6B7280]">
                      ({approvedOnly ? approvedCount : meeting.actionItems.length} of{' '}
                      {meeting.actionItems.length})
                    </span>
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={isDispatching || !webhookUrl.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#111827] hover:bg-gray-800 disabled:opacity-45 text-white transition-colors cursor-pointer whitespace-nowrap"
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
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    dispatchResult.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {dispatchResult.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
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
