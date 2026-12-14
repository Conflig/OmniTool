// The Wiki tab's "Unfinished work" strip: chats that stopped on a usage limit (notes in
// <project folder>/docs/unfinished, written by OmniTool or by an agent), plus the early warning
// when a plan window is nearly full while chats work. Done ✓ removes only OmniTool's own notes.
import type { UnfinishedNoteInfo, UsageAlert, VendorId } from '@shared/types';

const VENDOR_NAME: Record<VendorId, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

function when(iso: string | null): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function UsageAlertBanner({ alerts, onDismiss }: { alerts: UsageAlert[]; onDismiss: (key: string) => void }) {
  if (!alerts.length) return null;
  return (
    <div className="usage-alerts">
      {alerts.map((a) => (
        <div key={a.key} className={`usage-alert vendor-${a.vendor}`} title={a.resetsAt ? `Resets ${when(a.resetsAt)}` : undefined}>
          <span>⚠ {a.text}{a.resetsAt ? ` · resets ${when(a.resetsAt)}` : ''}. Ask them to write their few-point summary now.</span>
          <button className="mini-btn" onClick={() => onDismiss(a.key)} title="Hide until the next window">
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

export default function UnfinishedNotices({
  notes,
  hasWikiConfig,
  onOpen,
  onDone
}: {
  notes: UnfinishedNoteInfo[];
  hasWikiConfig: boolean;
  onOpen: (note: UnfinishedNoteInfo) => void;
  onDone: (note: UnfinishedNoteInfo) => void;
}) {
  if (!notes.length) return null;
  return (
    <div className="unfinished-strip">
      <div className="unfinished-head">
        <b>
          {notes.length} unfinished task{notes.length === 1 ? '' : 's'}
        </b>
        <span>
          {hasWikiConfig
            ? 'Chats that stopped on a usage limit. They are also at the top of the wiki main page.'
            : 'Chats that stopped on a usage limit (this project has no wiki.config.json, so they show only here).'}
        </span>
      </div>
      {notes.map((n) => (
        <div key={n.fileName} className={`unfinished-row vendor-${n.vendor || 'none'}`}>
          <span className="unfinished-dot" />
          <span className="unfinished-vendor">{n.vendor ? VENDOR_NAME[n.vendor] : 'Agent'}</span>
          <button className="unfinished-title" title={`Open ${n.fullPath}`} onClick={() => onOpen(n)}>
            {n.title}
          </button>
          <span className="unfinished-meta">
            {n.stoppedAt ? `stopped ${when(n.stoppedAt)}` : `note updated ${new Date(n.updatedAt).toLocaleString()}`}
            {n.reason ? ` · ${n.reason}` : ''}
            {n.resetsAt ? ` · resets ${when(n.resetsAt)}` : ''}
            {n.ownedByOmniTool && n.hasAgentSummary ? ' · has agent summary' : ''}
          </span>
          {n.ownedByOmniTool ? (
            <button className="mini-btn" title="The work is finished: remove this note (and rebuild the wiki)" onClick={() => onDone(n)}>
              Done ✓
            </button>
          ) : (
            <span className="unfinished-meta" title="Written by an agent: the agent removes it when the work is finished">
              agent's note
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
