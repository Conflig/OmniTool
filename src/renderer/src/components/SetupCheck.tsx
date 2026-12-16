// "Setup check": what OmniTool found on this computer. Shown on first start and from the
// "Setup check" button. For each missing helper a "How to install" link opens its page of the
// Getting started guide in the Wiki tab. Uses the same discovery as resolveEnvironment.ts
// (and scripts/doctor.mjs): desktop app (URL protocol), CLI on PATH, data folder, Python.
import React from 'react';
import type { IntegrationCheck, AgentStartReport, DiscoveredEnvironment, GuideWikiInfo, VendorId } from '@shared/types';

interface Props {
  checks: IntegrationCheck[];
  healthError: boolean;
  onVerify: (confirm: { vendor: VendorId; version: string }) => void;
  env: DiscoveredEnvironment | null;
  guide: GuideWikiInfo | null;
  /** What happened to the agent desktop apps when OmniTool started. */
  agentStart: AgentStartReport | null;
  projectsRoot: string;
  projectCount: number;
  demo: boolean;
  onOpenGuide: (url: string) => void;
  onRefresh: () => void;
  onSetupPaths: () => void;
  onClose: () => void;
}

const NAMES: Record<VendorId, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

const Mark = ({ ok, warn }: { ok: boolean; warn?: boolean }) => (
  <span className={`setup-check-mark ${ok ? 'ok' : warn ? 'warn' : 'missing'}`}>{ok ? '✓' : warn ? '!' : '✕'}</span>
);

const START_TEXT: Record<string, string> = {
  running: 'running',
  started: 'started',
  'not-installed': 'not installed',
  disabled: 'turned off',
  off: 'not started (setting off)',
  skipped: 'not checked',
  failed: 'failed to start'
};

export default function SetupCheck({ checks, healthError, onVerify, env, guide, agentStart, projectsRoot, projectCount, demo, onOpenGuide, onRefresh, onSetupPaths, onClose }: Props) {
  const link = (url: string | null | undefined, text = 'How to install') =>
    url ? (
      <button className="setup-check-link" onClick={() => onOpenGuide(url)}>{text} →</button>
    ) : (
      <span className="setup-check-dim">(guide not packed)</span>
    );
  const vendors: VendorId[] = ['claude', 'codex', 'antigravity'];
  const anyAgent = env ? vendors.some((v) => env[v].protocolRegistered || env[v].binary) : false;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel setup-check" role="dialog" aria-label="Setup check" onClick={(e) => e.stopPropagation()}>
        <div className="setup-check-head">
          <h2>Setup check</h2>
          <button className="icon-mini-btn" onClick={onClose} title="Close">✕</button>
        </div>
        <p className="setup-check-intro">
          OmniTool shows and opens the chats of Claude, Codex and Antigravity. It needs at least one of them installed.
          {!anyAgent && ' None was found yet: install one, then press Check again.'}
        </p>
        {!env && <p className="setup-check-dim">Checking…</p>}
        {env && (
          <table className="setup-check-table">
            <thead>
              <tr><th>Helper</th><th>Desktop app</th><th>CLI</th><th>Data folder</th><th title="What happened to the desktop app when OmniTool started">At start</th><th /></tr>
            </thead>
            <tbody>
              {vendors.map((v) => {
                const desktop = env[v].protocolRegistered, cli = Boolean(env[v].binary), data = env.dataDirsFound?.[v] ?? false;
                return (
                  <tr key={v}>
                    <td><b>{NAMES[v]}</b></td>
                    <td><Mark ok={desktop} /> {desktop ? 'found' : 'not found'}</td>
                    <td title={env[v].binary || ''}><Mark ok={cli} /> {cli ? 'found' : 'not found'}</td>
                    <td title={env[v].dataDir}><Mark ok={data} warn={!data && (desktop || cli)} /> {data ? 'found' : 'not used yet'}</td>
                    {(() => {
                      const e = agentStart?.entries.find((x) => x.vendor === v);
                      return <td title={e?.detail || ''} className="setup-check-dim">{e ? START_TEXT[e.state] || e.state : agentStart ? '…' : '—'}</td>;
                    })()}
                    <td>{desktop || cli ? (cli && !desktop ? <span className="setup-check-dim">opens in a terminal window</span> : <span className="setup-check-dim">ready</span>) : link(guide?.pages[v])}</td>
                  </tr>
                );
              })}
              <tr>
                <td><b>Remote Control</b></td>
                <td colSpan={5} className="setup-check-remote">
                  <div title="remoteControlAtStartup in Claude's settings.json; OmniTool only reads it">
                    Claude: {env.claudeRemoteControl === true ? 'on' : env.claudeRemoteControl === false ? 'off' : 'off (not set)'}
                    <span className="setup-check-dim"> · remoteControlAtStartup in Claude settings; CLI chats OmniTool opens use --remote-control</span>
                  </div>
                  <div>Codex: pair in ChatGPT app &gt; Settings &gt; Connections</div>
                  <div>Antigravity: set in the app<span className="setup-check-dim"> · CLI chats OmniTool opens use --remote-control</span></div>
                </td>
              </tr>
              <tr>
                <td><b>Python</b></td>
                <td colSpan={4} title={env.python || ''}><Mark ok={Boolean(env.python)} warn /> {env.python ? `found (${env.python})` : 'not found: only needed for "Rebuild wiki"'}</td>
                <td>{env.python ? <span className="setup-check-dim">ready</span> : link(guide?.pages.python)}</td>
              </tr>
              <tr>
                <td><b>Projects folder</b></td>
                <td colSpan={4}><Mark ok={Boolean(projectsRoot)} warn /> {projectsRoot || 'not set yet'}{projectCount ? ` · ${projectCount} project${projectCount === 1 ? '' : 's'}` : ' · no projects yet'}</td>
                <td><button className="setup-check-link" onClick={onSetupPaths}>Setup &amp; Paths →</button></td>
              </tr>
            </tbody>
          </table>
        )}
        <h3>Desktop compatibility</h3>
        <p className="setup-check-intro">OmniTool checks launch settings and local chat data every ten minutes. Before confirming a version, open a project, dock the app, switch chats and compare usage.</p>
        {healthError ? <p>Compatibility check failed. Try Check again.</p> :
          checks.map(c => (
            <div className="health-row" key={c.vendor}>
              <span><b>{NAMES[c.vendor]}</b> {c.changed && c.previous + ' → '}{c.version || '—'} · {c.state}
                {c.issues.length > 0 && <div>{c.issues.join(' · ')}</div>}
              </span>
              {c.version && !c.issues.length && c.state !== 'Verified' &&
                <button className="mini-btn" onClick={() => onVerify({ vendor: c.vendor, version: c.version! })}>I tested this version</button>}
            </div>
          ))}
        {demo && <p className="setup-check-demo"><span className="demo-badge">DEMO DATA</span> Demo: ON shows made-up agents. Turn it off with the "Demo: ON" button at the top.</p>}
        <div className="setup-check-actions">
          {guide?.indexUrl && <button className="mini-btn" onClick={() => onOpenGuide(guide.indexUrl!)}>Open Getting started</button>}
          <button className="mini-btn" onClick={onRefresh}>Check again</button>
          <button className="mini-btn" onClick={onClose}>Continue</button>
        </div>
      </div>
    </div>
  );
}
