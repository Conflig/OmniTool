// How hard the whole computer is working, for the CPU / GPU / RAM dials in the Mind view.
// Nothing runs in the background: a reading is taken when the view asks. RAM comes from Node.
// CPU on Windows is the counter Task Manager shows, read by one typeperf run; elsewhere, or if
// that fails, it is Node's share of processor time. The GPU comes from one nvidia-smi run per
// reading. Other GPUs have no reading; unknown is reported as null, never as idle.
// Ported from the MIT-licensed constellation plugin (see THIRD_PARTY_NOTICES.md).
import { execFile } from 'node:child_process';
import os from 'node:os';
import type { MindVitalsReading } from '../../shared/types';

const MIB = 1024 * 1024;
// Readings closer together than this are the same reading.
const FRESH_MS = 1500;
// A CPU baseline older than this would average a long gap, so it is taken again.
const STALE_BASE_MS = 5000;
const SETTLE_MS = 250;
const NO_TOOL_RETRY_MS = 60_000;
const FAILED_RETRY_MS = 10_000;
const GPU_TIMEOUT_MS = 4000;
const GPU_ARGS = ['-i', '0', '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'];
// The counter's name is translated on some Windows languages; there the read fails and Node's figure stands in.
const UTILITY_ARGS = ['\\Processor Information(_Total)\\% Processor Utility', '-sc', '1'];
// The run takes about a second, so a poll uses the latest finished one, if it is this recent.
const UTILITY_FRESH_MS = 5000;
const UTILITY_RETRY_MS = 60_000;
const UTILITY_TIMEOUT_MS = 5000;

function cpuTimes(cpus: os.CpuInfo[]) {
  let busy = 0;
  let total = 0;
  for (const { times } of cpus) {
    const all = times.user + times.nice + times.sys + times.idle + times.irq;
    total += all;
    busy += all - times.idle;
  }
  return { busy, total };
}

function parseGpu(line: string): MindVitalsReading['gpu'] {
  const parts = String(line).trim().split(/\s*,\s*/);
  if (parts.length < 5 || !parts[0]) return null;
  const figure = (text: string) => {
    const value = Number(text);
    return text !== '' && Number.isFinite(value) ? value : null;
  };
  const [load, used, total, temp] = parts.slice(1, 5).map(figure);
  if (load === null) return null;
  return { name: parts[0], load, memUsed: used === null ? null : used * MIB, memTotal: total === null ? null : total * MIB, temp };
}

// The figure from typeperf's CSV: the last quoted value on the line after its header.
// Processor Utility passes 100 while the CPU boosts; Task Manager stops at 100, so this does too.
function parseUtility(output: string): number | null {
  const row = String(output).split(/\r?\n/).filter((line) => line.startsWith('"'))[1];
  const text = row?.match(/"([^"]*)"\s*$/)?.[1].trim().replace(',', '.');
  const value = text ? Number(text) : NaN;
  return Number.isFinite(value) && value >= 0 ? Math.min(100, value) : null;
}

const run = (tool: string, args: string[], timeout: number) =>
  new Promise<string>((resolve, reject) => {
    execFile(tool, args, { timeout, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });

export class MindVitals {
  private latest: MindVitalsReading | null = null;
  private pending: Promise<MindVitalsReading> | null = null;
  private base: { busy: number; total: number } | null = null;
  private baseAt = 0;
  private gpuRetryAt = 0;
  private utilityValue: number | null = null;
  private utilityAt = 0;
  private utilityBusy = false;
  private utilityRetryAt = 0;

  /** Polls from any number of views land on one reading. */
  read(): Promise<MindVitalsReading> {
    if (this.pending) return this.pending;
    if (this.latest && Date.now() - this.latest.at < FRESH_MS) return Promise.resolve(this.latest);
    this.pending = this.sample().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async sample(): Promise<MindVitalsReading> {
    const [load, gpu] = await Promise.all([this.sampleCpu(), this.sampleGpu()]);
    const total = os.totalmem();
    const free = os.freemem();
    this.latest = { at: Date.now(), cpu: { load, threads: os.cpus().length }, ram: { used: total - free, total }, gpu };
    return this.latest;
  }

  private async sampleCpu(): Promise<number | null> {
    if (!this.base || Date.now() - this.baseAt > STALE_BASE_MS) {
      this.base = cpuTimes(os.cpus());
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    }
    const after = cpuTimes(os.cpus());
    const total = after.total - this.base.total;
    const load = total > 0 ? Math.max(0, Math.min(100, ((after.busy - this.base.busy) / total) * 100)) : null;
    this.base = after;
    this.baseAt = Date.now();
    this.refreshUtility();
    return this.utilityValue !== null && Date.now() - this.utilityAt < UTILITY_FRESH_MS ? this.utilityValue : load;
  }

  // Starts a read of Task Manager's counter for the next poll to use; a poll never waits for it.
  private refreshUtility(): void {
    if (process.platform !== 'win32' || this.utilityBusy || Date.now() < this.utilityRetryAt) return;
    this.utilityBusy = true;
    const failed = () => {
      this.utilityValue = null;
      this.utilityRetryAt = Date.now() + UTILITY_RETRY_MS;
    };
    run('typeperf', UTILITY_ARGS, UTILITY_TIMEOUT_MS)
      .then((output) => {
        const value = parseUtility(output);
        if (value === null) failed();
        else {
          this.utilityValue = value;
          this.utilityAt = Date.now();
        }
      }, failed)
      .finally(() => {
        this.utilityBusy = false;
      });
  }

  private async sampleGpu(): Promise<MindVitalsReading['gpu']> {
    if (Date.now() < this.gpuRetryAt) return null;
    try {
      const gpu = parseGpu(await run('nvidia-smi', GPU_ARGS, GPU_TIMEOUT_MS));
      if (!gpu) this.gpuRetryAt = Date.now() + FAILED_RETRY_MS;
      return gpu;
    } catch (error) {
      this.gpuRetryAt = Date.now() + ((error as NodeJS.ErrnoException)?.code === 'ENOENT' ? NO_TOOL_RETRY_MS : FAILED_RETRY_MS);
      return null;
    }
  }
}
