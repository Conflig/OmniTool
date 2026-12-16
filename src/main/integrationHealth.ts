import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { IntegrationCheck, VendorId } from '../shared/types';

export type Versions = Partial<Record<VendorId, string>>;
export type Baseline = { seen: Versions; verified: Versions };

// Read-only capability checks. A successful query does not prove a UI action worked.
export function checkTable(file: string | null, query: string): string | null {
  if (!file || !fs.existsSync(file)) return 'No chat database found';
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.prepare(query).get();
    return null;
  } catch {
    return 'Chat database unavailable or its columns changed';
  } finally { db?.close(); }
}

export function classify(vendor: VendorId, version: string | undefined, previous: Baseline, issues: string[], broken: boolean): IntegrationCheck {
  const last = previous.verified[vendor] || previous.seen[vendor];
  const changed = Boolean(version && last && last !== version);
  const state = broken ? 'Broken' : issues.length ? 'Degraded' : changed ? 'Updated' :
    version && previous.verified[vendor] === version ? 'Verified' : 'Unverified';
  return { vendor, version: version || null, previous: last || null, changed, state, issues };
}

export function readBaseline(dir: string): Baseline {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'integrations.json'), 'utf8'));
    if (data?.seen && data?.verified) return data;
  } catch {}
  return { seen: {}, verified: {} };
}

export function recordChecks(dir: string, checks: IntegrationCheck[], confirm?: { vendor: VendorId; version: string }) {
  const baseline = readBaseline(dir);
  const before = JSON.stringify(baseline);
  for (const check of checks) {
    if (!check.version) continue;
    baseline.seen[check.vendor] ||= check.version;
    if (confirm?.vendor === check.vendor && confirm.version === check.version && !check.issues.length) {
      baseline.verified[check.vendor] = check.version;
    }
  }
  if (before !== JSON.stringify(baseline)) {
    const file = path.join(dir, 'integrations.json');
    fs.writeFileSync(file + '.tmp', JSON.stringify(baseline));
    fs.renameSync(file + '.tmp', file);
  }
  return baseline;
}
