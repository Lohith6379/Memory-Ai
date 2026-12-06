export type FileCategory = 'html' | 'js' | 'css' | 'asset';

export interface CrawledFileMeta {
  archivePath: string;
  sourceUrl: string;
  contentType: string;
  category: FileCategory;
  size: number;
  status: number;
  isText: boolean;
}

export interface ScanResponse {
  scanId: string;
  targetUrl: string;
  hostname: string;
  scannedAt: string;
  totalBytes: number;
  files: CrawledFileMeta[];
  skippedCount: number;
  warnings: string[];
}

export interface FilePreviewResponse {
  archivePath: string;
  contentType: string;
  isText: boolean;
  textContent?: string;
  dataUrl?: string;
  truncated?: boolean;
}

export interface ExportOptions {
  stripPlatformBadge: boolean;
  rewriteRelativePaths: boolean;
  includeServeReadme: boolean;
}
