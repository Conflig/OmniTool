/**
 * Zero-dependency Protobuf wire-format decoder tailored for Google Antigravity's
 * SQLite `gen_metadata.data` column (`conversations/<uuid>.db`):
 *  - f1.f4: usage (f2=input, f3=output, f5=cache_read, f9=thinking, f10=response)
 *  - f1.f9.f10: context window (f1=estimated_used, f4=window_max)
 *  - f1.f11: google.protobuf.Duration (f1=seconds, f2=nanos) -> TTFT
 *  - f1.f12: google.protobuf.Duration (f1=seconds, f2=nanos) -> Streaming duration
 *  - f1.f19: base model ID string
 *  - f1.f21: display model label string
 */

export interface DecodedAgyGenMetadata {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  thinkingTokens: number;
  responseTokens: number;
  contextUsed: number | null;
  contextMax: number | null;
  ttftSeconds: number | null;
  durationSeconds: number | null;
  modelId: string | null;
  modelLabel: string | null;
}

interface RawField {
  fieldNo: number;
  wireType: number;
  varint?: number;
  bytes?: Uint8Array;
}

function readVarint(buf: Uint8Array, offset: number): { value: number; next: number } | null {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buf.length) {
    const byte = BigInt(buf[pos++]);
    result |= (byte & 0x7fn) << shift;
    if ((byte & 0x80n) === 0n) {
      return { value: Number(result), next: pos };
    }
    shift += 7n;
    if (shift > 70n) return null;
  }
  return null;
}

function parseMessageFields(buf: Uint8Array): RawField[] {
  const fields: RawField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    if (!tag) break;
    pos = tag.next;
    const fieldNo = tag.value >>> 3;
    const wireType = tag.value & 0x07;
    if (fieldNo === 0) break;

    if (wireType === 0) {
      const v = readVarint(buf, pos);
      if (!v) break;
      pos = v.next;
      fields.push({ fieldNo, wireType, varint: v.value });
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len || len.value < 0 || len.next + len.value > buf.length) break;
      const slice = buf.subarray(len.next, len.next + len.value);
      pos = len.next + len.value;
      fields.push({ fieldNo, wireType, bytes: slice });
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function parseDurationSeconds(bytes?: Uint8Array): number | null {
  if (!bytes) return null;
  const sub = parseMessageFields(bytes);
  let sec = 0;
  let nanos = 0;
  for (const f of sub) {
    if (f.fieldNo === 1 && f.varint !== undefined) sec = f.varint;
    if (f.fieldNo === 2 && f.varint !== undefined) nanos = f.varint;
  }
  const total = sec + nanos / 1e9;
  return total > 0 ? total : null;
}

function decodeUtf8(bytes?: Uint8Array): string | null {
  if (!bytes || bytes.length === 0) return null;
  return Buffer.from(bytes).toString('utf8');
}

export function decodeAgyGenMetadata(blob: Uint8Array | Buffer): DecodedAgyGenMetadata | null {
  const rootFields = parseMessageFields(blob instanceof Uint8Array ? blob : new Uint8Array(blob));
  const f1 = rootFields.find(f => f.fieldNo === 1 && f.bytes);
  if (!f1?.bytes) return null;

  const inner = parseMessageFields(f1.bytes);
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let thinkingTokens = 0;
  let responseTokens = 0;
  let contextUsed: number | null = null;
  let contextMax: number | null = null;
  let ttftSeconds: number | null = null;
  let durationSeconds: number | null = null;
  let modelId: string | null = null;
  let modelLabel: string | null = null;

  for (const field of inner) {
    if (field.fieldNo === 4 && field.bytes) {
      for (const u of parseMessageFields(field.bytes)) {
        if (u.fieldNo === 2 && u.varint !== undefined) inputTokens = u.varint;
        if (u.fieldNo === 3 && u.varint !== undefined) outputTokens = u.varint;
        if (u.fieldNo === 5 && u.varint !== undefined) cacheReadTokens = u.varint;
        if (u.fieldNo === 9 && u.varint !== undefined) thinkingTokens = u.varint;
        if (u.fieldNo === 10 && u.varint !== undefined) responseTokens = u.varint;
      }
    } else if (field.fieldNo === 9 && field.bytes) {
      const f9Sub = parseMessageFields(field.bytes).find(x => x.fieldNo === 10 && x.bytes);
      if (f9Sub?.bytes) {
        for (const c of parseMessageFields(f9Sub.bytes)) {
          if (c.fieldNo === 1 && c.varint !== undefined) contextUsed = c.varint;
          if (c.fieldNo === 4 && c.varint !== undefined) contextMax = c.varint;
        }
      }
    } else if (field.fieldNo === 11 && field.bytes) {
      ttftSeconds = parseDurationSeconds(field.bytes);
    } else if (field.fieldNo === 12 && field.bytes) {
      durationSeconds = parseDurationSeconds(field.bytes);
    } else if (field.fieldNo === 19 && field.bytes) {
      modelId = decodeUtf8(field.bytes);
    } else if (field.fieldNo === 21 && field.bytes) {
      modelLabel = decodeUtf8(field.bytes);
    }
  }

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    thinkingTokens,
    responseTokens,
    contextUsed,
    contextMax,
    ttftSeconds,
    durationSeconds,
    modelId,
    modelLabel
  };
}
