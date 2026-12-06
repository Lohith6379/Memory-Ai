import { CheckSquare, FileCode2, FileImage, FileText, FileType2, Search, Square } from 'lucide-react';
import type { CrawledFileMeta, FileCategory } from '../types.ts';
import { formatBytes } from '../utils/format.ts';

interface FileTreePanelProps {
  files: CrawledFileMeta[];
  loading: boolean;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  categoryFilter: 'all' | FileCategory;
  onCategoryFilterChange: (category: 'all' | FileCategory) => void;
  selectedPaths: Set<string>;
  activeFilePath: string | null;
  onToggleFile: (archivePath: string) => void;
  onSelectFileForPreview: (archivePath: string) => void;
  onSelectAllFiltered: () => void;
  onDeselectAllFiltered: () => void;
}

const FILTER_TABS: Array<{ key: 'all' | FileCategory; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'html', label: 'HTML' },
  { key: 'js', label: 'JS' },
  { key: 'css', label: 'CSS' },
  { key: 'asset', label: 'Assets' },
];

function CategoryIcon({ category }: { category: FileCategory }) {
  switch (category) {
    case 'html':
      return <FileText className="h-4 w-4 text-blue-600 shrink-0" aria-hidden="true" />;
    case 'js':
      return <FileCode2 className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />;
    case 'css':
      return <FileType2 className="h-4 w-4 text-indigo-600 shrink-0" aria-hidden="true" />;
    case 'asset':
      return <FileImage className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />;
  }
}

export function FileTreePanel({
  files,
  loading,
  searchQuery,
  onSearchChange,
  categoryFilter,
  onCategoryFilterChange,
  selectedPaths,
  activeFilePath,
  onToggleFile,
  onSelectFileForPreview,
  onSelectAllFiltered,
  onDeselectAllFiltered,
}: FileTreePanelProps) {
  const query = searchQuery.trim().toLowerCase();

  const filteredFiles = files.filter((file) => {
    if (categoryFilter !== 'all' && file.category !== categoryFilter) {
      return false;
    }
    if (query && !file.archivePath.toLowerCase().includes(query) && !file.contentType.toLowerCase().includes(query)) {
      return false;
    }
    return true;
  });

  const allFilteredSelected =
    filteredFiles.length > 0 && filteredFiles.every((file) => selectedPaths.has(file.archivePath));

  return (
    <section
      id="file-tree"
      className="flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden"
      aria-label="Discovered website files"
    >
      <div className="p-4 border-b border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-900">Discovered Files</h2>
          <div className="flex items-center gap-3 text-xs font-medium">
            <button
              type="button"
              onClick={allFilteredSelected ? onDeselectAllFiltered : onSelectAllFiltered}
              disabled={loading || filteredFiles.length === 0}
              className="text-blue-600 hover:text-blue-700 disabled:text-slate-400 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded px-1 py-0.5"
            >
              {allFilteredSelected ? 'Deselect visible' : 'Select visible'}
            </button>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <span className="text-slate-600 tabular-nums whitespace-nowrap">
              {selectedPaths.size} of {files.length} selected
            </span>
          </div>
        </div>

        <div className="relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter files by path or MIME type..."
            aria-label="Filter files by path or MIME type"
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto" role="tablist" aria-label="Filter by file category">
          {FILTER_TABS.map((tab) => {
            const active = categoryFilter === tab.key;
            const count =
              tab.key === 'all' ? files.length : files.filter((f) => f.category === tab.key).length;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onCategoryFilterChange(tab.key)}
                className={`flex-1 min-w-fit px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label} <span className="text-slate-400 tabular-nums ml-0.5">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-[380px] max-h-[560px] overflow-y-auto divide-y divide-slate-100">
        {loading ? (
          <div className="divide-y divide-slate-100" aria-busy="true" aria-label="Scanning website files">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="flex items-center justify-between gap-3 px-4 py-3 animate-pulse">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="h-4 w-4 bg-slate-200 rounded" />
                  <div className="h-4 w-4 bg-slate-200 rounded" />
                  <div className="h-4 bg-slate-200 rounded w-3/5" />
                </div>
                <div className="h-4 w-14 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
        ) : filteredFiles.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center px-6 py-16">
            <p className="text-sm font-medium text-slate-900">No matching files</p>
            <p className="mt-1 text-xs text-slate-500 max-w-xs">
              {files.length === 0
                ? 'Scan a website URL above to discover its HTML routes, scripts, stylesheets, and media assets.'
                : 'Clear your search query or switch category tabs to view all captured files.'}
            </p>
            {(searchQuery || categoryFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onCategoryFilterChange('all');
                }}
                className="mt-4 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
        ) : (
          filteredFiles.map((file) => {
            const isChecked = selectedPaths.has(file.archivePath);
            const isActive = activeFilePath === file.archivePath;
            return (
              <div
                key={file.archivePath}
                className={`flex items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                  isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onToggleFile(file.archivePath)}
                    aria-label={isChecked ? `Exclude ${file.archivePath}` : `Include ${file.archivePath}`}
                    aria-pressed={isChecked}
                    className="p-1.5 -ml-1.5 rounded text-slate-500 hover:text-slate-900 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    {isChecked ? (
                      <CheckSquare className="h-4 w-4 text-blue-600" />
                    ) : (
                      <Square className="h-4 w-4 text-slate-300" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectFileForPreview(file.archivePath)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded py-0.5"
                  >
                    <CategoryIcon category={file.category} />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs font-mono truncate ${
                          isActive ? 'text-blue-700 font-medium' : 'text-slate-900'
                        }`}
                        title={file.archivePath}
                      >
                        {file.archivePath}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        <span>{file.category.toUpperCase()}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{file.contentType}</span>
                      </p>
                    </div>
                  </button>
                </div>

                <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                  {formatBytes(file.size)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
