import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const repo = 'Conflig/OmniTool';
const run = promisify(execFile);
const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;

export function selectRelease(data: any, current: string) {
  const tag = String(data?.tag_name || '');
  const version = tag.slice(1);
  if (!tag.startsWith('v') || !stable.test(version) || !stable.test(current) || data.draft || data.prerelease) {
    throw new Error('Expected a stable OmniTool release.');
  }
  const local = current.split('.').map(Number);
  const changes = version.split('.').map((n,i) => Number(n) - local[i]);
  if ((changes.find(n => n !== 0) || 0) <= 0) return null;
  const name = 'OmniTool-Setup-' + version + '.exe';
  const asset = data.assets?.find((a: any) => a.name === name && a.state === 'uploaded');
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 512 * 1024 * 1024) {
    throw new Error('A verified Windows installer is unavailable for this release.');
  }
  return { version, tag, name, size: Number(asset.size), digest: String(asset.digest),
    notes: String(data.body || '').slice(0, 12000) };
}

async function github(gh: string, args: string[], cwd: string, timeout: number) {
  try {
    const { stdout } = await run(gh, args, { cwd, windowsHide: true, timeout,
      env: { ...process.env, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } });
    return stdout;
  } catch {
    throw new Error('Cannot reach the private OmniTool release. Check your connection, GitHub CLI sign-in and repository access.');
  }
}

export async function latest(gh: string, current: string) {
  const raw = await github(gh, ['api', '--hostname', 'github.com', 'repos/' + repo + '/releases/latest'], path.dirname(gh), 30000);
  return selectRelease(JSON.parse(raw), current);
}

export async function verifyInstaller(file: string, size: number, digest: string) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size !== size) throw new Error('Unexpected installer size. Update stopped.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if ('sha256:' + hash.digest('hex') !== digest) throw new Error('Installer checksum mismatch. Update stopped.');
}

export async function download(gh: string, temp: string, release: NonNullable<ReturnType<typeof selectRelease>>) {
  const folder = await fs.mkdtemp(path.join(temp, 'OmniTool-update-'));
  const file = path.join(folder, release.name);
  await github(gh, ['release', 'download', release.tag, '--repo', 'github.com/' + repo,
    '--pattern', release.name, '--dir', folder], folder, 600000);
  await verifyInstaller(file, release.size, release.digest);
  return file;
}
