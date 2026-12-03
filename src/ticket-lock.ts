import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateKey } from './jira.ts';

export interface LockMeta {
  pid: number;
  startedAt: number;
  host: string;
}

export interface LockOptions {
  stateDir?: string;
  ttlMinutes?: number;
}

export interface AcquireLockResult {
  acquired: boolean;
  meta: LockMeta | Record<string, never>;
  path: string;
}

export function resolveStateDir(override?: string): string {
  const fromEnv = process.env.HARNESS_STATE_DIR;
  if (override) {
    return override;
  }
  if (fromEnv) {
    return fromEnv;
  }
  return path.join(os.homedir(), '.dsh-jira-harness', 'locks');
}

export function lockPath(rawKey: string, stateDir?: string): string {
  const key = validateKey(rawKey);
  return path.join(resolveStateDir(stateDir), `${key}.lock`);
}

export function readLockMeta(dirPath: string): LockMeta | null {
  try {
    const parsed = JSON.parse(readFileSync(path.join(dirPath, 'meta.json'), 'utf8')) as Partial<LockMeta>;
    if (typeof parsed.pid === 'number' && typeof parsed.startedAt === 'number') {
      return {
        pid: parsed.pid,
        startedAt: parsed.startedAt,
        host: typeof parsed.host === 'string' ? parsed.host : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function currentHost(): string {
  return process.env.COMPUTERNAME || process.env.HOSTNAME || os.hostname() || '';
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Acquire an atomic directory-based per-ticket lock outside the target repository.
 * Stale locks older than `ttlMinutes` (default 120) or held by a dead PID on the same host are reclaimed automatically.
 */
export function acquireLock(rawKey: string, options: LockOptions = {}): AcquireLockResult {
  const target = lockPath(rawKey, options.stateDir);
  const ttlMinutes = options.ttlMinutes ?? 120;
  const host = currentHost();
  mkdirSync(path.dirname(target), { recursive: true });

  try {
    mkdirSync(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EEXIST') {
      throw error;
    }
    const existing = readLockMeta(target);
    const started = existing?.startedAt ?? 0;
    const nowSeconds = Date.now() / 1000;
    const ageMinutes = started > 0 ? (nowSeconds - started) / 60 : null;
    const sameHostDead = Boolean(
      existing && existing.host && existing.host === host && !isProcessAlive(existing.pid),
    );

    if (!started || (ageMinutes !== null && ageMinutes > ttlMinutes) || sameHostDead) {
      rmSync(target, { recursive: true, force: true });
      try {
        mkdirSync(target);
      } catch {
        return { acquired: false, meta: existing ?? {}, path: target };
      }
    } else {
      return { acquired: false, meta: existing ?? {}, path: target };
    }
  }

  const meta: LockMeta = {
    pid: process.pid,
    startedAt: Date.now() / 1000,
    host,
  };
  writeFileSync(path.join(target, 'meta.json'), JSON.stringify(meta), 'utf8');
  return { acquired: true, meta, path: target };
}

export function releaseLock(rawKey: string, options: Pick<LockOptions, 'stateDir'> = {}): void {
  const target = lockPath(rawKey, options.stateDir);
  rmSync(target, { recursive: true, force: true });
}

export function getLockStatus(rawKey: string, options: Pick<LockOptions, 'stateDir'> = {}): LockMeta | null {
  return readLockMeta(lockPath(rawKey, options.stateDir));
}
