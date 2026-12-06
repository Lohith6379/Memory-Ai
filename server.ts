import express from 'express';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import type {
  CrawledFileMeta,
  ExportOptions,
  FileCategory,
  FilePreviewResponse,
  ScanResponse,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_FILES = 120;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024;
const CRAWL_CONCURRENCY = 6;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_CACHED_SCANS = 6;

interface StoredFile {
  meta: CrawledFileMeta;
  buffer: Buffer;
}

interface StoredScan {
  summary: ScanResponse;
  filesByPath: Map<string, StoredFile>;
}

const scanCache = new Map<string, StoredScan>();

function saveScanToCache(scan: StoredScan): void {
  if (scanCache.size >= MAX_CACHED_SCANS) {
    const oldestKey = scanCache.keys().next().value;
    if (oldestKey) {
      scanCache.delete(oldestKey);
    }
  }
  scanCache.set(scan.summary.scanId, scan);
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (normalized.startsWith('fe80:')) return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isPrivateIp(mapped);
    }
    return false;
  }

  return true;
}

async function validatePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    const trimmed = rawUrl.trim();
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Please enter a valid http:// or https:// website URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS websites are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local and internal hostnames cannot be archived.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Private or loopback IP addresses cannot be archived.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records.length) {
    throw new Error(`Could not resolve hostname: ${host}`);
  }
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error('Target domain resolves to a restricted private IP address.');
    }
  }

  return parsed;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function classifyFile(pathname: string, contentType: string): { category: FileCategory; isText: boolean } {
  const lowerType = contentType.toLowerCase();
  const lowerPath = pathname.toLowerCase();

  if (lowerType.includes('text/html') || lowerPath.endsWith('.html') || lowerPath.endsWith('.htm')) {
    return { category: 'html', isText: true };
  }
  if (
    lowerType.includes('javascript') ||
    lowerType.includes('ecmascript') ||
    lowerPath.endsWith('.js') ||
    lowerPath.endsWith('.mjs')
  ) {
    return { category: 'js', isText: true };
  }
  if (lowerType.includes('text/css') || lowerPath.endsWith('.css')) {
    return { category: 'css', isText: true };
  }

  const isText =
    lowerType.startsWith('text/') ||
    lowerType.includes('json') ||
    lowerType.includes('xml') ||
    lowerType.includes('svg') ||
    lowerPath.endsWith('.svg') ||
    lowerPath.endsWith('.json') ||
    lowerPath.endsWith('.webmanifest') ||
    lowerPath.endsWith('.txt') ||
    lowerPath.endsWith('.xml');

  return { category: 'asset', isText };
}

function toSafeArchivePath(urlObj: URL, contentType: string): string {
  let rawPath = decodeURIComponent(urlObj.pathname || '/');
  if (!rawPath.startsWith('/')) rawPath = `/${rawPath}`;

  const segments = rawPath
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .map((seg) => seg.replace(/[<>:"|?*\\]/g, '_'));

  const isHtml = contentType.toLowerCase().includes('text/html');

  if (segments.length === 0) {
    return 'index.html';
  }

  const lastSegment = segments[segments.length - 1];
  const hasExtension = /\.[a-z0-9]{1,10}$/i.test(lastSegment);

  if (isHtml && !hasExtension) {
    return `${segments.join('/')}/index.html`;
  }

  return segments.join('/');
}

function resolveSameOriginUrl(candidate: string, baseUrl: URL, rootOrigin: string): URL | null {
  const cleaned = decodeHtmlEntities(candidate).trim();
  if (
    !cleaned ||
    cleaned.startsWith('#') ||
    cleaned.startsWith('data:') ||
    cleaned.startsWith('blob:') ||
    cleaned.startsWith('mailto:') ||
    cleaned.startsWith('tel:') ||
    cleaned.startsWith('javascript:')
  ) {
    return null;
  }

  try {
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.origin !== rootOrigin) return null;
    resolved.hash = '';
    return resolved;
  } catch {
    return null;
  }
}

function extractHtmlLinks(html: string, pageUrl: URL, rootOrigin: string): { assets: URL[]; routes: URL[] } {
  const assets: URL[] = [];
  const routes: URL[] = [];

  const attrRegex = /<(a|link|script|img|source|video|audio|meta)\b([^>]*)>/gi;
  let match: RegExpExecArray | null;

  while ((match = attrRegex.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const attrs = match[2];

    const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const posterMatch = /\bposter\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const contentMatch = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const relMatch = /\brel\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const propMatch = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(attrs);

    if (tag === 'a' && hrefMatch) {
      const target = resolveSameOriginUrl(hrefMatch[1], pageUrl, rootOrigin);
      if (target) {
        const lowerPath = target.pathname.toLowerCase();
        if (/\.(pdf|png|jpe?g|webp|gif|svg|ico|css|js|json|woff2?|ttf|mp4|webm)$/i.test(lowerPath)) {
          assets.push(target);
        } else {
          routes.push(target);
        }
      }
      continue;
    }

    if (tag === 'link' && hrefMatch) {
      const rel = (relMatch?.[1] || '').toLowerCase();
      if (rel === 'canonical' || rel === 'preconnect' || rel === 'dns-prefetch') continue;
      const target = resolveSameOriginUrl(hrefMatch[1], pageUrl, rootOrigin);
      if (target) assets.push(target);
      continue;
    }

    if (tag === 'meta' && contentMatch && propMatch) {
      const prop = propMatch[1].toLowerCase();
      if (prop.includes('image') || prop === 'msapplication-tileimage') {
        const target = resolveSameOriginUrl(contentMatch[1], pageUrl, rootOrigin);
        if (target) assets.push(target);
      }
      continue;
    }

    if (srcMatch) {
      const target = resolveSameOriginUrl(srcMatch[1], pageUrl, rootOrigin);
      if (target) assets.push(target);
    }
    if (posterMatch) {
      const target = resolveSameOriginUrl(posterMatch[1], pageUrl, rootOrigin);
      if (target) assets.push(target);
    }
  }

  return { assets, routes };
}

function extractJsDependencies(jsCode: string, moduleUrl: URL, rootOrigin: string): URL[] {
  const discovered: URL[] = [];
  const patterns = [
    /\bfrom\s*["'](\.{1,2}\/[^"']+\.(?:m?js|css|json|svg|png|jpe?g|webp|woff2?))["']/g,
    /\bimport\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g,
    /\bimport\s*["'](\.{1,2}\/[^"']+\.(?:m?js|css))["']/g,
    /["'](\/assets\/[^"'\s`<>]+\.(?:m?js|css|json|svg|png|jpe?g|webp|woff2?|ttf|ico))["']/g,
  ];

  for (const regex of patterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(jsCode)) !== null) {
      const target = resolveSameOriginUrl(match[1], moduleUrl, rootOrigin);
      if (target) discovered.push(target);
    }
  }

  return discovered;
}

function extractCssDependencies(cssCode: string, cssUrl: URL, rootOrigin: string): URL[] {
  const discovered: URL[] = [];
  const urlRegex = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;
  const importRegex = /@import\s+["']([^"']+)["']/gi;

  let match: RegExpExecArray | null;
  while ((match = urlRegex.exec(cssCode)) !== null) {
    const target = resolveSameOriginUrl(match[1], cssUrl, rootOrigin);
    if (target) discovered.push(target);
  }
  while ((match = importRegex.exec(cssCode)) !== null) {
    const target = resolveSameOriginUrl(match[1], cssUrl, rootOrigin);
    if (target) discovered.push(target);
  }

  return discovered;
}

async function crawlWebsite(rawUrl: string): Promise<StoredScan> {
  const entryUrl = await validatePublicUrl(rawUrl);
  const rootOrigin = entryUrl.origin;

  const visited = new Set<string>();
  const queue: Array<{ url: URL; isRouteSeed: boolean }> = [];
  const enqueued = new Set<string>();
  const warnings: string[] = [];
  let skippedCount = 0;

  const enqueue = (urlObj: URL, isRouteSeed = false) => {
    const normalized = urlObj.toString();
    if (enqueued.has(normalized) || visited.has(normalized)) return;
    if (enqueued.size >= MAX_FILES * 2) return;
    enqueued.add(normalized);
    queue.push({ url: urlObj, isRouteSeed });
  };

  enqueue(new URL('/', rootOrigin), true);
  if (entryUrl.pathname && entryUrl.pathname !== '/') {
    enqueue(entryUrl, true);
  }

  const filesByPath = new Map<string, StoredFile>();
  let totalBytes = 0;

  const worker = async () => {
    while (queue.length > 0) {
      if (filesByPath.size >= MAX_FILES || totalBytes >= MAX_TOTAL_BYTES) {
        return;
      }

      const next = queue.shift();
      if (!next) return;

      const targetStr = next.url.toString();
      if (visited.has(targetStr)) continue;
      visited.add(targetStr);

      try {
        const res = await fetch(targetStr, {
          headers: {
            'User-Agent': 'SiteZip-Archiver/1.0 (+https://ai.studio)',
            Accept: '*/*',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (!res.ok) {
          skippedCount++;
          continue;
        }

        const finalUrl = new URL(res.url);
        if (finalUrl.origin !== rootOrigin) {
          skippedCount++;
          continue;
        }

        const arrayBuf = await res.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);

        if (buffer.length > MAX_SINGLE_FILE_BYTES) {
          skippedCount++;
          warnings.push(`Skipped oversized file (${Math.round(buffer.length / 1024 / 1024)} MB): ${finalUrl.pathname}`);
          continue;
        }

        if (totalBytes + buffer.length > MAX_TOTAL_BYTES) {
          skippedCount++;
          warnings.push('Archive reached 40 MB safety cap; remaining assets skipped.');
          continue;
        }

        const contentType = (res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
        const { category, isText } = classifyFile(finalUrl.pathname, contentType);
        const archivePath = toSafeArchivePath(finalUrl, contentType);

        if (!filesByPath.has(archivePath)) {
          totalBytes += buffer.length;
          filesByPath.set(archivePath, {
            meta: {
              archivePath,
              sourceUrl: finalUrl.toString(),
              contentType,
              category,
              size: buffer.length,
              status: res.status,
              isText,
            },
            buffer,
          });
        }

        if (category === 'html') {
          const html = buffer.toString('utf8');
          const { assets, routes } = extractHtmlLinks(html, finalUrl, rootOrigin);
          for (const asset of assets) enqueue(asset, false);
          for (const route of routes) enqueue(route, true);
        } else if (category === 'js') {
          const js = buffer.toString('utf8');
          const deps = extractJsDependencies(js, finalUrl, rootOrigin);
          for (const dep of deps) enqueue(dep, false);
        } else if (category === 'css') {
          const css = buffer.toString('utf8');
          const deps = extractCssDependencies(css, finalUrl, rootOrigin);
          for (const dep of deps) enqueue(dep, false);
        } else if (archivePath.endsWith('.webmanifest') || archivePath.endsWith('manifest.json')) {
          try {
            const parsedManifest = JSON.parse(buffer.toString('utf8')) as { icons?: Array<{ src?: string }> };
            for (const icon of parsedManifest.icons || []) {
              if (icon.src) {
                const target = resolveSameOriginUrl(icon.src, finalUrl, rootOrigin);
                if (target) enqueue(target, false);
              }
            }
          } catch {
            // ignore non-standard manifests
          }
        }
      } catch {
        skippedCount++;
      }
    }
  };

  await Promise.all(Array.from({ length: CRAWL_CONCURRENCY }, () => worker()));

  if (filesByPath.size === 0) {
    throw new Error('No downloadable files were found at that URL.');
  }

  const files = Array.from(filesByPath.values())
    .map((entry) => entry.meta)
    .sort((a, b) => a.archivePath.localeCompare(b.archivePath));

  const scanId = crypto.randomUUID();
  const scan: StoredScan = {
    summary: {
      scanId,
      targetUrl: entryUrl.toString(),
      hostname: entryUrl.hostname,
      scannedAt: new Date().toISOString(),
      totalBytes,
      files,
      skippedCount,
      warnings,
    },
    filesByPath,
  };

  saveScanToCache(scan);
  return scan;
}

function stripInjectedBadgeFromHtml(html: string): string {
  return html
    .replace(/<style>[^<]*#lovable-badge[\s\S]*?<\/style>/gi, '')
    .replace(/<aside[^>]*id=["']lovable-badge["'][\s\S]*?<\/aside>/gi, '')
    .replace(/<div[^>]*id=["']lovable-badge["'][\s\S]*?<\/div>/gi, '')
    .replace(/<script[^>]*src=["']\/__l5e\/[^"']*["'][^>]*><\/script>/gi, '');
}

function rewriteHtmlRootRelativePaths(html: string, archivePath: string): string {
  const depth = Math.max(0, archivePath.split('/').length - 1);
  const prefix = depth === 0 ? './' : '../'.repeat(depth);

  return html.replace(
    /\b(href|src|poster)=["']\/(?!\/)([^"']+)["']/gi,
    (_full, attr: string, rest: string) => `${attr}="${prefix}${rest}"`
  );
}

function buildReadmeText(targetUrl: string, hostname: string, fileCount: number): string {
  return [
    `Website Archive: ${hostname}`,
    `Source URL: ${targetUrl}`,
    `Exported Files: ${fileCount}`,
    `Generated: ${new Date().toISOString()}`,
    '',
    'HOW TO RUN LOCALLY',
    '------------------',
    '1. Extract this ZIP archive into a folder.',
    '2. Open a terminal inside the extracted folder and run one of:',
    '   - npx serve .',
    '   - python3 -m http.server 8080',
    '3. Open http://localhost:3000 (or http://localhost:8080) in your browser.',
    '',
    'NOTE ON BUNDLED ASSETS',
    '----------------------',
    'This archive contains the complete published production build served by',
    `${targetUrl} (HTML routes, compiled ES module bundles, stylesheets, and assets).`,
    'If you need the original uncompiled TypeScript/JSX source repository, export',
    'the project directly via Lovable -> GitHub Sync inside your Lovable dashboard.',
    '',
  ].join('\n');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/scan', async (req, res) => {
    try {
      const targetUrl = typeof req.body?.url === 'string' ? req.body.url : '';
      if (!targetUrl.trim()) {
        res.status(400).json({ error: 'Please provide a website URL to scan.' });
        return;
      }
      const scan = await crawlWebsite(targetUrl);
      res.json(scan.summary);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to scan website.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/file', (req, res) => {
    const scanId = typeof req.query.scanId === 'string' ? req.query.scanId : '';
    const archivePath = typeof req.query.path === 'string' ? req.query.path : '';

    const scan = scanCache.get(scanId);
    if (!scan) {
      res.status(404).json({ error: 'Scan session expired. Please rescan the website.' });
      return;
    }

    const file = scan.filesByPath.get(archivePath);
    if (!file) {
      res.status(404).json({ error: 'File not found in archive.' });
      return;
    }

    const payload: FilePreviewResponse = {
      archivePath: file.meta.archivePath,
      contentType: file.meta.contentType,
      isText: file.meta.isText,
    };

    if (file.meta.isText) {
      const maxChars = 120_000;
      const fullText = file.buffer.toString('utf8');
      payload.truncated = fullText.length > maxChars;
      payload.textContent = payload.truncated ? fullText.slice(0, maxChars) : fullText;
    } else if (file.meta.contentType.startsWith('image/') && file.buffer.length <= 2 * 1024 * 1024) {
      payload.dataUrl = `data:${file.meta.contentType};base64,${file.buffer.toString('base64')}`;
    }

    res.json(payload);
  });

  app.post('/api/download-zip', async (req, res) => {
    try {
      const scanId = typeof req.body?.scanId === 'string' ? req.body.scanId : '';
      const url = typeof req.body?.url === 'string' ? req.body.url : '';
      const selectedPaths = Array.isArray(req.body?.selectedPaths)
        ? req.body.selectedPaths.filter((p: unknown): p is string => typeof p === 'string')
        : null;
      const options: ExportOptions = {
        stripPlatformBadge: Boolean(req.body?.options?.stripPlatformBadge ?? true),
        rewriteRelativePaths: Boolean(req.body?.options?.rewriteRelativePaths ?? false),
        includeServeReadme: Boolean(req.body?.options?.includeServeReadme ?? true),
      };

      let scan = scanId ? scanCache.get(scanId) : undefined;
      if (!scan) {
        if (!url.trim()) {
          res.status(400).json({ error: 'Missing scanId or target URL.' });
          return;
        }
        scan = await crawlWebsite(url);
      }

      const zip = new JSZip();
      const selectedSet = selectedPaths ? new Set(selectedPaths) : null;
      let includedCount = 0;

      for (const [archivePath, file] of scan.filesByPath.entries()) {
        if (selectedSet && !selectedSet.has(archivePath)) continue;
        if (options.stripPlatformBadge && archivePath.startsWith('__l5e/')) continue;

        let content: Buffer | string = file.buffer;
        if (file.meta.category === 'html') {
          let html = file.buffer.toString('utf8');
          if (options.stripPlatformBadge) {
            html = stripInjectedBadgeFromHtml(html);
          }
          if (options.rewriteRelativePaths) {
            html = rewriteHtmlRootRelativePaths(html, archivePath);
          }
          content = html;
        }

        zip.file(archivePath, content);
        includedCount++;
      }

      if (includedCount === 0) {
        res.status(400).json({ error: 'Select at least one file to export.' });
        return;
      }

      if (options.includeServeReadme) {
        if (!scan.filesByPath.has('README.txt')) {
          zip.file('README.txt', buildReadmeText(scan.summary.targetUrl, scan.summary.hostname, includedCount));
        }
        if (!scan.filesByPath.has('package.json')) {
          zip.file(
            'package.json',
            JSON.stringify(
              {
                name: scan.summary.hostname.replace(/[^a-z0-9-]/gi, '-').toLowerCase(),
                private: true,
                scripts: {
                  serve: 'npx serve .',
                },
              },
              null,
              2
            )
          );
        }
      }

      const zipBuffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      const safeFilename = `${scan.summary.hostname.replace(/[^a-z0-9.-]/gi, '_')}.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to build ZIP archive.';
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`SiteZip server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
