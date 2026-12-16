import type { SessionSummary } from '../../../shared/types';

export type ChatOrder = { rows: string[]; pins: string[] };
export const chatKey = (s: SessionSummary) => s.vendor + ':' + s.id;

export function orderedChats(rows: SessionSummary[], order: ChatOrder) {
  const ranks = new Map([...order.pins, ...order.rows.filter(key => !order.pins.includes(key))].map((k,i) => [k,i]));
  const rank = (s: SessionSummary) => ranks.get(chatKey(s)) ?? ranks.size;
  return [...rows].sort((a,b) => rank(a) - rank(b));
}

export function readChatOrder(project: string): ChatOrder {
  try {
    const saved = JSON.parse(localStorage.getItem('chat-order:' + project) || 'null');
    if (Array.isArray(saved?.rows) && Array.isArray(saved?.pins)) return saved;
  } catch {}
  return { rows: [], pins: [] };
}

export function moveChat(order: ChatOrder, source: string, target: string): ChatOrder {
  if (source === target || !order.rows.includes(source) || !order.rows.includes(target)) return order;
  const pinned = order.pins.includes(target);
  const pins = order.pins.filter(key => key !== source);
  const rows = order.rows.filter(key => key !== source);
  if (pinned) pins.splice(pins.indexOf(target), 0, source);
  rows.splice(rows.indexOf(target), 0, source);
  return { rows, pins };
}
