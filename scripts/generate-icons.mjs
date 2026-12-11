import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

// Wrap one or more PNG buffers into a standard Windows multi-resolution .ICO file
function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = 1 (ICO)
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;
  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

function blendPixel(buf, w, h, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const idx = (y * w + x) * 4;
  const sa = Math.min(1, a);
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * sa + buf[idx] * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((g * sa + buf[idx + 1] * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((b * sa + buf[idx + 2] * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function hexSdf(px, py, r) {
  const x = Math.abs(px);
  const y = Math.abs(py);
  return Math.max(x * 0.8660254 + y * 0.5, y) - r;
}

function renderOmniToolPng(size, accent, brightCore = true) {
  const buf = new Uint8Array(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const s = size / 64;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - cx) / s;
      const dy = (y + 0.5 - cy) / s;
      const dist = Math.hypot(dx, dy);

      // Dark obsidian circular disc with crisp metallic rim
      const bgAlpha = Math.max(0, Math.min(1, (30.5 - dist) * 1.2 * s));
      if (bgAlpha > 0) {
        blendPixel(buf, size, size, x, y, 16, 17, 22, bgAlpha);
      }
      const rimDist = Math.abs(dist - 29.0);
      const rimAlpha = Math.max(0, Math.min(1, (1.6 - rimDist) * 0.8));
      if (rimAlpha > 0) {
        blendPixel(buf, size, size, x, y, accent[0], accent[1], accent[2], rimAlpha * 0.65);
      }

      // Outer Omni-Tool hexagonal holographic ring + glow
      const hOuter = hexSdf(dx, dy, 20.5);
      const glow = Math.exp(-Math.abs(hOuter) * 0.24) * (brightCore ? 0.58 : 0.35);
      if (glow > 0.02 && dist < 30) {
        blendPixel(buf, size, size, x, y, accent[0], accent[1], accent[2], glow);
      }

      const ringAlpha = Math.max(0, Math.min(1, (2.8 - Math.abs(hOuter)) * 0.95));
      if (ringAlpha > 0) {
        blendPixel(buf, size, size, x, y, accent[0], accent[1], accent[2], ringAlpha);
      }

      // Inner bright core node
      const coreR = brightCore ? 8.8 : 7.2;
      const coreAlpha = Math.max(0, Math.min(1, (coreR - dist) * 0.9));
      if (coreAlpha > 0) {
        const mix = brightCore ? 0.45 : 0.28;
        const r = Math.min(255, Math.round(accent[0] + (255 - accent[0]) * mix));
        const g = Math.min(255, Math.round(accent[1] + (255 - accent[1]) * mix));
        const b = Math.min(255, Math.round(accent[2] + (255 - accent[2]) * mix));
        blendPixel(buf, size, size, x, y, r, g, b, coreAlpha);
      }
    }
  }
  return encodeRgbaPng(size, size, buf);
}

function renderOverlayBadgePng(bg, withExclamation) {
  const size = 16;
  const buf = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dist = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
      const borderA = Math.max(0, Math.min(1, (7.8 - dist) * 1.4));
      if (borderA > 0) blendPixel(buf, size, size, x, y, 10, 10, 14, borderA);
      const fillA = Math.max(0, Math.min(1, (6.4 - dist) * 1.4));
      if (fillA > 0) blendPixel(buf, size, size, x, y, bg[0], bg[1], bg[2], fillA);
    }
  }
  if (withExclamation) {
    for (let y = 3; y <= 9; y++) {
      blendPixel(buf, size, size, 7, y, 255, 255, 255, 1);
      blendPixel(buf, size, size, 8, y, 255, 255, 255, 1);
    }
    for (let y = 11; y <= 12; y++) {
      blendPixel(buf, size, size, 7, y, 255, 255, 255, 1);
      blendPixel(buf, size, size, 8, y, 255, 255, 255, 1);
    }
  }
  return encodeRgbaPng(size, size, buf);
}

const root = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(root, 'build');
const iconsDir = path.join(root, 'resources', 'icons');
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(iconsDir, { recursive: true });

const makeIco = (accent, bright, sizes) =>
  encodeIco(sizes.map((size) => ({ size, png: renderOmniToolPng(size, accent, bright) })));

// Main EXE icon (iconic Mass Effect Omni-Tool orange!)
fs.writeFileSync(path.join(buildDir, 'icon.ico'), makeIco([255, 142, 36], true, [256, 64, 48, 32, 16]));
fs.writeFileSync(path.join(buildDir, 'icon.png'), renderOmniToolPng(256, [255, 142, 36], true));

// Live taskbar state icons (.ico for crisp native Win32 HICON loading)
fs.writeFileSync(path.join(iconsDir, 'idle.ico'), makeIco([255, 142, 36], false, [64, 32, 16]));
fs.writeFileSync(path.join(iconsDir, 'working.ico'), makeIco([255, 178, 48], true, [64, 32, 16]));
fs.writeFileSync(path.join(iconsDir, 'reply.ico'), makeIco([42, 224, 165], true, [64, 32, 16]));
fs.writeFileSync(path.join(iconsDir, 'asking.ico'), makeIco([255, 72, 102], true, [64, 32, 16]));

// 16x16 Windows Taskbar overlay badges
fs.writeFileSync(path.join(iconsDir, 'badge-working.png'), renderOverlayBadgePng([255, 165, 42], false));
fs.writeFileSync(path.join(iconsDir, 'badge-reply.png'), renderOverlayBadgePng([42, 224, 165], false));
fs.writeFileSync(path.join(iconsDir, 'badge-asking.png'), renderOverlayBadgePng([255, 72, 102], true));

console.log('Generated OmniTool icons in build/ and resources/icons/');
