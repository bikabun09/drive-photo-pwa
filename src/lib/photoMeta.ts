import exifr from 'exifr';

const pad2 = (n: number) => String(n).padStart(2, '0');

export function formatDatePrefix(date: Date): string {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `${y}${m}${d}_${hh}${mm}${ss}`;
}

export function buildDatedFilename(originalName: string, date: Date): string {
  if (/^\d{8}_\d{6}_/.test(originalName)) {
    return originalName;
  }
  const safeName = originalName.replace(/[/\\:*?"<>|]/g, '_');
  return `${formatDatePrefix(date)}_${safeName}`;
}

export function parseExifTimeString(raw?: string): Date | null {
  if (!raw) return null;
  // Google Drive imageMediaMetadata.time format: "YYYY:MM:DD HH:mm:ss"
  const match = raw.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss] = match;
  const dt = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function parseFilenameDate(name: string): Date | null {
  const match = name.match(/^(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss] = match;
  const dt = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export async function extractTakenAt(
  file: File
): Promise<{ date: Date; source: 'exif' | 'lastModified' }> {
  try {
    const parsed = await Promise.race([
      exifr.parse(file, ['DateTimeOriginal', 'CreateDate', 'ModifyDate']),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
    const candidate = parsed?.DateTimeOriginal ?? parsed?.CreateDate ?? parsed?.ModifyDate;
    if (candidate instanceof Date && !Number.isNaN(candidate.getTime())) {
      return { date: candidate, source: 'exif' };
    }
    if (typeof candidate === 'string') {
      const dt = parseExifTimeString(candidate) ?? new Date(candidate);
      if (!Number.isNaN(dt.getTime())) {
        return { date: dt, source: 'exif' };
      }
    }
  } catch {
    // EXIF not present or unsupported container (e.g. PNG/video)
  }
  return { date: new Date(file.lastModified || Date.now()), source: 'lastModified' };
}

export async function computeFileHash(file: File): Promise<string> {
  // For large videos (>10MB), hash first 2MB + file size so Safari stays fast
  const maxChunk = 2 * 1024 * 1024;
  const slice = file.size > 10 * 1024 * 1024 ? file.slice(0, maxChunk) : file;
  const buffer = await slice.arrayBuffer();

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const sizeBytes = new TextEncoder().encode(`:${file.size}`);
    const combined = new Uint8Array(buffer.byteLength + sizeBytes.byteLength);
    combined.set(new Uint8Array(buffer), 0);
    combined.set(sizeBytes, buffer.byteLength);
    const digest = await crypto.subtle.digest('SHA-256', combined);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return hex.slice(0, 24);
  }
  // Fallback when not on HTTPS/localhost (crypto.subtle unavailable)
  return `sz${file.size}_lm${file.lastModified}`;
}
