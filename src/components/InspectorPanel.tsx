import { Check, Copy, Download, FileCode, Image as ImageIcon, Loader2 } from 'lucide-react';
import { useState } from 'react';
import type { CrawledFileMeta, ExportOptions, FilePreviewResponse } from '../types.ts';
import { formatBytes, getZipFilename } from '../utils/format.ts';

interface InspectorPanelProps {
  hostname: string;
  selectedCount: number;
  selectedBytes: number;
  options: ExportOptions;
  onChangeOptions: (next: ExportOptions) => void;
  onDownloadZip: () => void;
  downloading: boolean;
  activeFile: CrawledFileMeta | null;
  preview: FilePreviewResponse | null;
  previewLoading: boolean;
  previewError: string | null;
}

export function InspectorPanel({
  hostname,
  selectedCount,
  selectedBytes,
  options,
  onChangeOptions,
  onDownloadZip,
  downloading,
  activeFile,
  preview,
  previewLoading,
  previewError,
}: InspectorPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyContent = async () => {
    if (!preview?.textContent) return;
    try {
      await navigator.clipboard.writeText(preview.textContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Export Options & Download Trigger */}
      <section
        id="export-options"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        aria-label="ZIP export options"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Archive Export Settings</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Customize how HTML routes and helper files are written into the ZIP package.
            </p>
          </div>
          <button
            type="button"
            onClick={onDownloadZip}
            disabled={downloading || selectedCount === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            {downloading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Building ZIP...</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                <span>Download {getZipFilename(hostname)}</span>
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
          <label className="flex items-start gap-2.5 p-2.5 rounded-lg hover:bg-slate-50 cursor-pointer transition-colors">
            <input
              type="checkbox"
              checked={options.stripPlatformBadge}
              onChange={(e) =>
                onChangeOptions({ ...options, stripPlatformBadge: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <span className="text-xs">
              <span className="block font-medium text-slate-900">Strip platform badge</span>
              <span className="block text-slate-500 mt-0.5">
                Removes injected Lovable badge markup and tracking script.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 p-2.5 rounded-lg hover:bg-slate-50 cursor-pointer transition-colors">
            <input
              type="checkbox"
              checked={options.rewriteRelativePaths}
              onChange={(e) =>
                onChangeOptions({ ...options, rewriteRelativePaths: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <span className="text-xs">
              <span className="block font-medium text-slate-900">Relative asset URLs</span>
              <span className="block text-slate-500 mt-0.5">
                Rewrites root asset links in HTML for subfolder hosting.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 p-2.5 rounded-lg hover:bg-slate-50 cursor-pointer transition-colors">
            <input
              type="checkbox"
              checked={options.includeServeReadme}
              onChange={(e) =>
                onChangeOptions({ ...options, includeServeReadme: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <span className="text-xs">
              <span className="block font-medium text-slate-900">Include README & serve script</span>
              <span className="block text-slate-500 mt-0.5">
                Adds README.txt and package.json for instant local preview.
              </span>
            </span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
          <span>
            Ready to archive <strong className="text-slate-900 tabular-nums">{selectedCount}</strong> files
          </span>
          <span className="tabular-nums">
            Uncompressed payload: <strong className="text-slate-900">{formatBytes(selectedBytes)}</strong>
          </span>
        </div>
      </section>

      {/* Live File Inspector */}
      <section
        id="inspector"
        className="flex-1 flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden"
        aria-label="File content preview"
      >
        <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-slate-200 bg-slate-50/70">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <FileCode className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-mono font-medium text-slate-900 truncate">
                {activeFile ? activeFile.archivePath : 'Select a file to inspect'}
              </h3>
            </div>
            {activeFile && (
              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                <span>HTTP {activeFile.status}</span>
                <span aria-hidden="true"> · </span>
                <span>{activeFile.contentType}</span>
                <span aria-hidden="true"> · </span>
                <span className="tabular-nums">{formatBytes(activeFile.size)}</span>
              </p>
            )}
          </div>

          {preview?.isText && preview.textContent && (
            <button
              type="button"
              onClick={handleCopyContent}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-green-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-500" />
                  <span>Copy</span>
                </>
              )}
            </button>
          )}
        </div>

        <div className="flex-1 min-h-[320px] max-h-[420px] overflow-auto bg-slate-950 text-slate-100">
          {!activeFile ? (
            <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center px-6 py-12 bg-white text-slate-500">
              <p className="text-sm font-medium text-slate-900">No file selected</p>
              <p className="text-xs text-slate-500 mt-1">
                Click any file in the left list to inspect its fetched HTML, CSS, JavaScript, or asset preview.
              </p>
            </div>
          ) : previewLoading ? (
            <div className="h-full min-h-[320px] flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading file preview...</span>
            </div>
          ) : previewError ? (
            <div className="h-full min-h-[320px] flex items-center justify-center px-6 text-xs text-red-400">
              {previewError}
            </div>
          ) : preview?.isText ? (
            <div className="p-4">
              {preview.truncated && (
                <p className="mb-3 text-[11px] font-mono text-amber-300">
                  Preview truncated to first 120,000 characters; the downloaded ZIP includes the complete file.
                </p>
              )}
              <pre className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-all text-slate-200">
                <code>{preview.textContent}</code>
              </pre>
            </div>
          ) : preview?.dataUrl ? (
            <div className="h-full min-h-[320px] flex flex-col items-center justify-center gap-3 p-6 bg-slate-900">
              <img
                src={preview.dataUrl}
                alt={`Preview of ${activeFile.archivePath}`}
                referrerPolicy="no-referrer"
                className="max-h-52 max-w-full object-contain rounded border border-slate-700 bg-white/5 p-2"
              />
              <span className="text-xs font-mono text-slate-400">{activeFile.archivePath}</span>
            </div>
          ) : (
            <div className="h-full min-h-[320px] flex flex-col items-center justify-center gap-2 text-slate-400 px-6 text-center">
              <ImageIcon className="h-6 w-6 text-slate-500" />
              <p className="text-xs">Binary asset ({activeFile.contentType}) will be included in the ZIP archive.</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
