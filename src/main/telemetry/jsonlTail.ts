import fs from 'node:fs';

// Reuse immutable parsed tails across polls. Bound both retained bytes and entry count.
const tails = new Map<string, { stamp: string; bytes: number; lines: Record<string, any>[] }>();
let bytes = 0;

/**
 * Safely reads complete newline-terminated JSONL lines from the tail of a file,
 * ignoring any partial trailing line currently being flushed by an active CLI/Desktop write.
 */
export function readRecentCompleteJsonlLines(filePath: string, maxBytes = 384 * 1024): Record<string, any>[] {
  if (!fs.existsSync(filePath)) return [];
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size === 0) return [];
    const readSize = Math.min(stat.size, maxBytes);
    const startOffset = stat.size - readSize;
    const key = filePath + ':' + maxBytes;
    const stamp = [stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino].join(':');
    const hit = tails.get(key);
    if (hit?.stamp === stamp) return hit.lines;

    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(readSize);
    fs.readSync(fd, buf, 0, readSize, startOffset);

    let raw = buf.toString('utf8');
    // Drop incomplete last line if file doesn't currently end with newline
    const lastNewline = raw.lastIndexOf('\n');
    if (lastNewline === -1) return [];
    raw = raw.slice(0, lastNewline);

    const lines = raw.split(/\r?\n/);
    // If we seeked mid-file, discard the potentially truncated first line
    if (startOffset > 0 && lines.length > 1) {
      lines.shift();
    }

    const parsed: Record<string, any>[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        parsed.push(JSON.parse(trimmed));
      } catch {
        // Ignore malformed record
      }
    }
    if (hit) bytes -= hit.bytes;
    tails.delete(key);
    tails.set(key, { stamp, bytes: readSize, lines: parsed });
    bytes += readSize;
    while (bytes > 20 * 1024 * 1024 || tails.size > 256) {
      const first = tails.keys().next().value!;
      bytes -= tails.get(first)!.bytes;
      tails.delete(first);
    }
    return parsed;
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}
