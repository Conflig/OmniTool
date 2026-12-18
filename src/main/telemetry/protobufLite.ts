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

export interface DecodedAgySummaryMetadata {
  agentName: string | null;
  parentConversationId: string | null;
  rootConversationId: string | null;
  subagentType: string | null;
  subagentRole: string | null;
  workflowParentId: string | null;
  workflowRole: string | null;
}

/**
 * Decodes `conversation_summaries.raw_summary` field 17 (`TrajectorySummaryMetadata`):
 *  - f17.f4.f1: agent name (e.g. "image-generator", "self")
 *  - f17.f5: direct parent conversation ID (`invoke_subagent`)
 *  - f17.f6: root conversation ID (equals conversation_id on main chats; equals parent/root ID on subagents & workflow children)
 *  - f17.f8: subagent descriptor (f1=type_name, f2=role title)
 *  - f17.f12.f1: workflow agent descriptor (f1=parent conversation ID, f4=role title)
 */
export function decodeAgySummaryMetadata(blob: Uint8Array | Buffer): DecodedAgySummaryMetadata | null {
  const rootFields = parseMessageFields(blob instanceof Uint8Array ? blob : new Uint8Array(blob));
  const f17 = rootFields.find((f) => f.fieldNo === 17 && f.bytes);
  if (!f17?.bytes) return null;

  let agentName: string | null = null;
  let parentConversationId: string | null = null;
  let rootConversationId: string | null = null;
  let subagentType: string | null = null;
  let subagentRole: string | null = null;
  let workflowParentId: string | null = null;
  let workflowRole: string | null = null;

  for (const field of parseMessageFields(f17.bytes)) {
    if (field.fieldNo === 4 && field.bytes) {
      const a = parseMessageFields(field.bytes).find((x) => x.fieldNo === 1 && x.bytes);
      agentName = decodeUtf8(a?.bytes) || agentName;
    } else if (field.fieldNo === 5 && field.bytes) {
      parentConversationId = decodeUtf8(field.bytes) || parentConversationId;
    } else if (field.fieldNo === 6 && field.bytes) {
      rootConversationId = decodeUtf8(field.bytes) || rootConversationId;
    } else if (field.fieldNo === 8 && field.bytes) {
      for (const s of parseMessageFields(field.bytes)) {
        if (s.fieldNo === 1 && s.bytes) subagentType = decodeUtf8(s.bytes) || subagentType;
        if (s.fieldNo === 2 && s.bytes) subagentRole = decodeUtf8(s.bytes) || subagentRole;
      }
    } else if (field.fieldNo === 12 && field.bytes) {
      const wf = parseMessageFields(field.bytes).find((x) => x.fieldNo === 1 && x.bytes);
      if (wf?.bytes) {
        for (const w of parseMessageFields(wf.bytes)) {
          if (w.fieldNo === 1 && w.bytes) workflowParentId = decodeUtf8(w.bytes) || workflowParentId;
          if (w.fieldNo === 4 && w.bytes) workflowRole = decodeUtf8(w.bytes) || workflowRole;
        }
      }
    }
  }

  return {
    agentName,
    parentConversationId,
    rootConversationId,
    subagentType,
    subagentRole,
    workflowParentId,
    workflowRole
  };
}
