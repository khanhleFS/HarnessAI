import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { acquireLock, getLockStatus, lockPath, releaseLock } from '../src/ticket-lock.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('per-ticket lock', () => {
  let tempStateDir = '';

  beforeEach(() => {
    tempStateDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-lock-'));
  });

  afterEach(() => {
    rmSync(tempStateDir, { recursive: true, force: true });
  });

  it('supports acquire, contention block, status, and release cycle', () => {
    const first = acquireLock('PROJ-1', { stateDir: tempStateDir });
    assert.equal(first.acquired, true);
    assert.equal(getLockStatus('PROJ-1', { stateDir: tempStateDir })?.pid, process.pid);

    const second = acquireLock('PROJ-1', { stateDir: tempStateDir });
    assert.equal(second.acquired, false);
    assert.equal('pid' in second.meta ? second.meta.pid : 0, process.pid);

    releaseLock('PROJ-1', { stateDir: tempStateDir });
    assert.equal(getLockStatus('PROJ-1', { stateDir: tempStateDir }), null);

    const third = acquireLock('PROJ-1', { stateDir: tempStateDir });
    assert.equal(third.acquired, true);
  });

  it('keeps locks independent across different tickets', () => {
    assert.equal(acquireLock('PROJ-1', { stateDir: tempStateDir }).acquired, true);
    assert.equal(acquireLock('PROJ-2', { stateDir: tempStateDir }).acquired, true);
  });

  it('reclaims stale locks past ttlMinutes', () => {
    acquireLock('PROJ-1', { stateDir: tempStateDir });
    const metaFile = path.join(lockPath('PROJ-1', tempStateDir), 'meta.json');
    const meta = JSON.parse(readFileSync(metaFile, 'utf8')) as Record<string, unknown>;
    meta.startedAt = 1;
    writeFileSync(metaFile, JSON.stringify(meta), 'utf8');

    const reclaimed = acquireLock('PROJ-1', { stateDir: tempStateDir, ttlMinutes: 1 });
    assert.equal(reclaimed.acquired, true);
  });

  it('reclaims fresh locks held by a dead PID on the same host', () => {
    const deadChild = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' });
    assert.ok(deadChild.pid && deadChild.pid > 0);

    acquireLock('PROJ-1', { stateDir: tempStateDir });
    const metaFile = path.join(lockPath('PROJ-1', tempStateDir), 'meta.json');
    const meta = JSON.parse(readFileSync(metaFile, 'utf8')) as Record<string, unknown>;
    meta.pid = deadChild.pid;
    meta.startedAt = Date.now() / 1000;
    writeFileSync(metaFile, JSON.stringify(meta), 'utf8');

    const reclaimed = acquireLock('PROJ-1', { stateDir: tempStateDir, ttlMinutes: 120 });
    assert.equal(reclaimed.acquired, true);
  });

  it('defaults lock storage outside the repository root', () => {
    const prev = process.env.HARNESS_STATE_DIR;
    delete process.env.HARNESS_STATE_DIR;
    try {
      const defaultLock = lockPath('PROJ-1');
      assert.equal(defaultLock.startsWith(REPO_ROOT), false);
    } finally {
      if (prev !== undefined) {
        process.env.HARNESS_STATE_DIR = prev;
      }
    }
  });
});
