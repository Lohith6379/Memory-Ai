export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function getZipFilename(hostname: string): string {
  const safe = hostname.replace(/[^a-z0-9.-]/gi, '_');
  return `${safe || 'website-archive'}.zip`;
}
