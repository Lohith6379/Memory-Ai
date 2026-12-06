import { AlertCircle, Check, Copy, Download, Globe, Loader2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { FileTreePanel } from './components/FileTreePanel.tsx';
import { InspectorPanel } from './components/InspectorPanel.tsx';
import type {
  CrawledFileMeta,
  ExportOptions,
  FileCategory,
  FilePreviewResponse,
  ScanResponse,
} from './types.ts';
import { formatBytes, getZipFilename } from './utils/format.ts';

const DEFAULT_TARGET_URL = 'https://memory-atlas-file-finder.lovable.app/';

export default function App() {
  const [urlInput, setUrlInput] = useState(DEFAULT_TARGET_URL);
  const [scan, setScan] = useState<ScanResponse | null>(null);
  const [scanning, setScanning] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FileCategory>('all');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [preview, setPreview] = useState<FilePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [options, setOptions] = useState<ExportOptions>({
    stripPlatformBadge: true,
    rewriteRelativePaths: false,
    includeServeReadme: true,
  });

  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [lastDownloadUrl, setLastDownloadUrl] = useState<string | null>(null);
  const [lastDownloadName, setLastDownloadName] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const lastBlobUrlRef = useRef<string | null>(null);

  const loadPreview = useCallback(async (scanId: string, archivePath: string) => {
    setActiveFilePath(archivePath);
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const params = new URLSearchParams({ scanId, path: archivePath });
      const res = await fetch(`/api/file?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not load file preview.');
      }
      setPreview(data as FilePreviewResponse);
    } catch (err) {
      setPreview(null);
      setPreviewError(err instanceof Error ? err.message : 'Could not load file preview.');
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  const runScan = useCallback(
    async (targetUrl: string) => {
      setScanning(true);
      setScanError(null);
      setDownloadError(null);
      try {
        const res = await fetch('/api/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to scan website.');
        }

        const result = data as ScanResponse;
        setScan(result);
        setSelectedPaths(new Set(result.files.map((f) => f.archivePath)));

        const defaultPreview =
          result.files.find((f) => f.archivePath === 'index.html') || result.files[0];
        if (defaultPreview) {
          void loadPreview(result.scanId, defaultPreview.archivePath);
        } else {
          setActiveFilePath(null);
          setPreview(null);
        }
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Failed to scan website.');
      } finally {
        setScanning(false);
      }
    },
    [loadPreview]
  );

  useEffect(() => {
    void runScan(DEFAULT_TARGET_URL);
    return () => {
      if (lastBlobUrlRef.current) {
        URL.revokeObjectURL(lastBlobUrlRef.current);
      }
    };
  }, [runScan]);

  const handleScanSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim() || scanning) return;
    void runScan(urlInput.trim());
  };

  const handleToggleFile = (archivePath: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(archivePath)) {
        next.delete(archivePath);
      } else {
        next.add(archivePath);
      }
      return next;
    });
  };

  const visibleFiles = useMemo(() => {
    if (!scan) return [];
    const q = searchQuery.trim().toLowerCase();
    return scan.files.filter((file) => {
      if (categoryFilter !== 'all' && file.category !== categoryFilter) return false;
      if (q && !file.archivePath.toLowerCase().includes(q) && !file.contentType.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [scan, searchQuery, categoryFilter]);

  const handleSelectAllFiltered = () => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (const file of visibleFiles) {
        next.add(file.archivePath);
      }
      return next;
    });
  };

  const handleDeselectAllFiltered = () => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      for (const file of visibleFiles) {
        next.delete(file.archivePath);
      }
      return next;
    });
  };

  const handleDownloadZip = async () => {
    if (!scan || selectedPaths.size === 0 || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const res = await fetch('/api/download-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scanId: scan.scanId,
          url: scan.targetUrl,
          selectedPaths: Array.from(selectedPaths),
          options,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'ZIP build failed.' }));
        throw new Error(errData.error || 'ZIP build failed.');
      }

      const blob = await res.blob();
      if (lastBlobUrlRef.current) {
        URL.revokeObjectURL(lastBlobUrlRef.current);
      }
      const objectUrl = URL.createObjectURL(blob);
      lastBlobUrlRef.current = objectUrl;

      const filename = getZipFilename(scan.hostname);
      setLastDownloadUrl(objectUrl);
      setLastDownloadName(filename);

      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Could not download ZIP archive.');
    } finally {
      setDownloading(false);
    }
  };

  const stats = useMemo(() => {
    const files = scan?.files || [];
    let htmlCount = 0;
    let assetCount = 0;
    let selectedBytes = 0;

    for (const file of files) {
      if (file.category === 'html') htmlCount++;
      else assetCount++;
      if (selectedPaths.has(file.archivePath)) {
        selectedBytes += file.size;
      }
    }

    return {
      totalFiles: files.length,
      totalBytes: scan?.totalBytes || 0,
      htmlCount,
      assetCount,
      selectedBytes,
    };
  }, [scan, selectedPaths]);

  const activeFile: CrawledFileMeta | null = useMemo(() => {
    if (!scan || !activeFilePath) return null;
    return scan.files.find((f) => f.archivePath === activeFilePath) || null;
  }, [scan, activeFilePath]);

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      setTimeout(() => setCopiedCmd(null), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  const hostname = scan?.hostname || 'memory-atlas-file-finder.lovable.app';
  const zipFilename = getZipFilename(hostname);
  const folderName = hostname.replace(/\.lovable\.app$/, '').replace(/[^a-z0-9-]/gi, '-');

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: Brand wordmark — Nav links — Primary CTA */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#archive"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            SiteZip
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600" aria-label="Primary navigation">
            <a href="#archive" className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Archive
            </a>
            <a href="#file-tree" className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              File Tree
            </a>
            <a href="#inspector" className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Inspector
            </a>
            <a href="#run-guide" className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">
              Run Guide
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={downloading || scanning || selectedPaths.size === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              {downloading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>Download ZIP</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Hero & Target URL Form */}
        <section id="archive" className="space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="max-w-2xl">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                Package your published website into a clean ZIP archive
              </h1>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Crawls same-origin HTML routes, compiled JavaScript modules, stylesheets, and static assets so you can inspect every file and download a ready-to-serve archive.
              </p>
            </div>
            {scan && (
              <p className="text-xs text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                <span>Target: {scan.hostname}</span>
                <span aria-hidden="true"> · </span>
                <span>Scanned {new Date(scan.scannedAt).toLocaleTimeString()}</span>
              </p>
            )}
          </div>

          <form
            onSubmit={handleScanSubmit}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 bg-white border border-slate-200 rounded-xl p-3"
          >
            <div className="relative flex-1 flex items-center">
              <Globe className="h-4 w-4 text-slate-400 absolute left-3.5 pointer-events-none" />
              <input
                type="url"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/"
                aria-label="Website URL to package"
                className="w-full pl-10 pr-4 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={scanning}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {scanning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Scanning...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-4 w-4" />
                    <span>Rescan Site</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadZip}
                disabled={downloading || scanning || selectedPaths.size === 0}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {downloading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Packaging...</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    <span>Download ZIP</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {scanError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800"
            >
              <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
              <div className="flex-1">
                <p className="font-medium">Could not scan website</p>
                <p className="text-xs text-red-700 mt-0.5">{scanError}</p>
              </div>
              <button
                type="button"
                onClick={() => void runScan(urlInput)}
                className="px-3 py-1.5 text-xs font-medium text-red-800 bg-white border border-red-200 hover:bg-red-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}

          {downloadError && (
            <div
              role="alert"
              className="flex items-center gap-2.5 p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
              <span>{downloadError}</span>
            </div>
          )}

          {lastDownloadUrl && lastDownloadName && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900">
              <div className="flex items-center gap-2">
                <Check className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>
                  Archive <strong>{lastDownloadName}</strong> generated and downloaded.
                </span>
              </div>
              <a
                href={lastDownloadUrl}
                download={lastDownloadName}
                className="font-medium text-emerald-800 underline underline-offset-2 hover:text-emerald-950 whitespace-nowrap"
              >
                Save {lastDownloadName} again
              </a>
            </div>
          )}
        </section>

        {/* Full-Width 4-Column Summary Strip */}
        <section
          aria-label="Archive summary metrics"
          className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x-0 sm:divide-x divide-slate-200"
        >
          <div className="p-4 sm:p-5">
            <p className="text-xs text-slate-500">Total Files Captured</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {scanning ? '—' : stats.totalFiles}
            </p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="text-xs text-slate-500">Uncompressed Size</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {scanning ? '—' : formatBytes(stats.totalBytes)}
            </p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="text-xs text-slate-500">HTML Routes</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {scanning ? '—' : stats.htmlCount}
            </p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="text-xs text-slate-500">Scripts, CSS &amp; Assets</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
              {scanning ? '—' : stats.assetCount}
            </p>
          </div>
        </section>

        {/* Two-Column Split Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-5 flex flex-col">
            <FileTreePanel
              files={scan?.files || []}
              loading={scanning}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              categoryFilter={categoryFilter}
              onCategoryFilterChange={setCategoryFilter}
              selectedPaths={selectedPaths}
              activeFilePath={activeFilePath}
              onToggleFile={handleToggleFile}
              onSelectFileForPreview={(archivePath) => {
                if (scan) void loadPreview(scan.scanId, archivePath);
              }}
              onSelectAllFiltered={handleSelectAllFiltered}
              onDeselectAllFiltered={handleDeselectAllFiltered}
            />
          </div>

          <div className="lg:col-span-7 flex flex-col">
            <InspectorPanel
              hostname={hostname}
              selectedCount={selectedPaths.size}
              selectedBytes={stats.selectedBytes}
              options={options}
              onChangeOptions={setOptions}
              onDownloadZip={handleDownloadZip}
              downloading={downloading}
              activeFile={activeFile}
              preview={preview}
              previewLoading={previewLoading}
              previewError={previewError}
            />
          </div>
        </div>

        {/* Run Guide */}
        <section
          id="run-guide"
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          aria-label="How to extract and run your archive"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Running the downloaded website locally
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Published sites use ES module imports, so serve the extracted folder over HTTP rather than opening HTML via file://.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
            {[
              {
                step: '01. Extract the ZIP',
                desc: 'Unpack the archive into a clean directory.',
                cmd: `unzip ${zipFilename} -d ${folderName}`,
              },
              {
                step: '02. Start a static server',
                desc: 'Launch any local HTTP server in that folder.',
                cmd: `cd ${folderName} && npx serve .`,
              },
              {
                step: '03. Need original JSX source?',
                desc: 'Published .lovable.app URLs serve compiled JS bundles. Export uncompiled TSX via Lovable GitHub Sync.',
                cmd: null,
              },
            ].map((item) => (
              <div key={item.step} className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">{item.step}</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{item.desc}</p>
                {item.cmd && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-950 text-slate-100 rounded-lg">
                    <code className="text-[11px] font-mono truncate">{item.cmd}</code>
                    <button
                      type="button"
                      onClick={() => void handleCopyCommand(item.cmd)}
                      aria-label={`Copy command ${item.cmd}`}
                      className="text-slate-400 hover:text-white transition-colors shrink-0 cursor-pointer"
                    >
                      {copiedCmd === item.cmd ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>SiteZip Website Archiver</span>
          <span>Same-origin static mirror and ZIP packager</span>
        </div>
      </footer>
    </div>
  );
}
