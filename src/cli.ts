#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveHarnessConfig, type ResolvedHarnessConfig } from './config.ts';
import { commentTicket, getTicket, transitionTicket, validateKey } from './jira.ts';
import { runPreflight } from './preflight.ts';
import { installAgentPresets, listBundledPresets } from './presets.ts';
import { collectRuntimeSecrets, redactSecrets } from './redact.ts';
import { renderHeadlessTicketPrompt } from './skills.ts';
import { acquireLock, currentHost, getLockStatus, isProcessAlive, releaseLock } from './ticket-lock.ts';
import { verifyRepo } from './verify.ts';
import {
  cleanupTicketWorktree,
  isWorktreeClean,
  prepareTicketWorktree,
  type TicketWorktreeResult,
} from './worktree.ts';

const USAGE = `Usage:
  dsh-jira-harness preflight <PROJ-123>
  dsh-jira-harness jira get <PROJ-123>
  dsh-jira-harness jira comment <PROJ-123> <text|-> [--dry-run]
  dsh-jira-harness jira transition <PROJ-123> <status> [--dry-run]
  dsh-jira-harness lock <acquire|release|status> <PROJ-123>
  dsh-jira-harness verify [repo-dir]
  dsh-jira-harness install-presets [dsh-home]
  dsh-jira-harness presets
  dsh-jira-harness headless <PROJ-123> [--json] [--worktree]
`;

async function runHeadless(
  rawKey: string,
  options: { jsonOutput: boolean; useWorktree: boolean },
  config: ResolvedHarnessConfig,
): Promise<number> {
  const key = validateKey(rawKey);
  const { jsonOutput, useWorktree } = options;

  const existing = getLockStatus(key, { stateDir: config.stateDir });
  if (existing) {
    const ageMinutes = (Date.now() / 1000 - existing.startedAt) / 60;
    const isFresh = ageMinutes <= config.lockTtlMinutes;
    const otherHostOrAlive = !existing.host || existing.host !== currentHost() || isProcessAlive(existing.pid);
    if (isFresh && otherHostOrAlive) {
      console.error(`Ticket ${key} is already locked by pid ${existing.pid}.`);
      return 3;
    }
  }

  const prompt = renderHeadlessTicketPrompt(key);
  const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const patchPath = process.env.DSH_PATCH_FILE || path.join(pkgRoot, 'cordis.patch.yml');
  const dshBin = process.env.DSH_BIN || 'dsh';

  const dshArgs = [
    '--profile',
    'headless',
    '--patch',
    patchPath,
    '--approval-policy',
    'never',
  ];
  if (jsonOutput) {
    dshArgs.push('--json');
  }
  dshArgs.push('-');

  const timeoutSec = Number.parseInt(process.env.HARNESS_TIMEOUT ?? '1800', 10);
  const timeoutMs = Number.isFinite(timeoutSec) && timeoutSec > 0 ? timeoutSec * 1000 : 1_800_000;

  let worktree: TicketWorktreeResult | undefined;
  let spawnCwd = process.cwd();
  if (useWorktree) {
    worktree = prepareTicketWorktree({
      repoRoot: process.cwd(),
      key,
      stateDir: config.stateDir,
      branchPrefix: config.branchPrefix,
    });
    spawnCwd = worktree.worktreePath;
    console.error(
      `[dsh-jira-harness] Using isolated worktree ${worktree.worktreePath} (branch ${worktree.branchName})`,
    );
  }

  return await new Promise<number>((resolve) => {
    const quotedCmd = [dshBin, ...dshArgs.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg))].join(' ');
    const child =
      process.platform === 'win32'
        ? spawn('cmd.exe', ['/d', '/s', '/c', quotedCmd], {
            cwd: spawnCwd,
            stdio: ['pipe', 'inherit', 'inherit'],
          })
        : spawn(dshBin, dshArgs, {
            cwd: spawnCwd,
            stdio: ['pipe', 'inherit', 'inherit'],
          });

    let settled = false;
    const cleanup = (exitCode?: number) => {
      clearTimeout(timer);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      if (child.pid !== undefined) {
        const meta = getLockStatus(key, { stateDir: config.stateDir });
        if (meta?.pid === child.pid) {
          releaseLock(key, { stateDir: config.stateDir });
        }
      }
      if (worktree && worktree.created && exitCode === 0) {
        try {
          if (isWorktreeClean(worktree.worktreePath)) {
            cleanupTicketWorktree({
              repoTopLevel: worktree.repoTopLevel,
              worktreePath: worktree.worktreePath,
            });
          }
        } catch {
          // Leave worktree intact if cleanup inspection fails
        }
      }
    };

    const onSignal = (sig: NodeJS.Signals) => {
      child.kill(sig);
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, timeoutMs);

    child.stdin.write(prompt, 'utf8');
    child.stdin.end();

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      console.error(`Failed to launch '${dshBin}': ${err.message}`);
      console.error('Ensure @deepseek-ai/dsh is installed (or set DSH_BIN).');
      resolve(2);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      const finalCode = code ?? 1;
      cleanup(finalCode);
      resolve(finalCode);
    });
  });
}

async function main(argv: string[]): Promise<number> {
  const dryRun = argv.includes('--dry-run');
  const jsonFlag = argv.includes('--json');
  const useWorktree = argv.includes('--worktree');
  const args = argv.filter((arg) => arg !== '--dry-run' && arg !== '--json' && arg !== '--worktree');

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    console.log(USAGE);
    return 0;
  }

  const config = resolveHarnessConfig({}, process.cwd());
  const sub = args[0];

  if (sub === 'preflight' && args.length === 2) {
    const report = await runPreflight(args[1]!, config, process.cwd());
    console.log(report.formatted);
    return report.passed ? 0 : 1;
  }

  if (sub === 'jira') {
    const action = args[1];
    if (action === 'get' && args.length === 3) {
      const ticket = await getTicket(args[2]!, config, { dryRun });
      console.log(ticket.markdown);
      return 0;
    }
    if (action === 'comment' && args.length === 4) {
      const text = args[3] === '-' ? readFileSync(0, 'utf8') : args[3]!;
      const res = await commentTicket(args[2]!, text, config, { dryRun });
      console.log(res.message);
      return 0;
    }
    if (action === 'transition' && args.length === 4) {
      const res = await transitionTicket(args[2]!, args[3]!, config, { dryRun });
      console.log(res.message);
      return 0;
    }
    console.error(USAGE);
    return 2;
  }

  if (sub === 'lock' && args.length === 3) {
    const [, action, key] = args as [string, string, string];
    if (action === 'acquire') {
      const res = acquireLock(key, {
        stateDir: config.stateDir,
        ttlMinutes: config.lockTtlMinutes,
      });
      if (!res.acquired) {
        const holder = 'pid' in res.meta ? res.meta.pid : '?';
        console.error(`ticket ${key} is locked by pid ${holder}`);
        return 3;
      }
      console.log('lock acquired');
      return 0;
    }
    if (action === 'release') {
      releaseLock(key, { stateDir: config.stateDir });
      console.log('lock released');
      return 0;
    }
    if (action === 'status') {
      const meta = getLockStatus(key, { stateDir: config.stateDir });
      console.log(meta ? JSON.stringify(meta) : 'unlocked');
      return 0;
    }
    console.error(USAGE);
    return 2;
  }

  if (sub === 'verify') {
    const res = await verifyRepo(args[1]);
    console.log(res.summary);
    return res.exitCode;
  }

  if (sub === 'install-presets') {
    const res = installAgentPresets({ dshHome: args[1] });
    console.log(`Installed presets (${res.installed.join(', ')}) -> ${res.targetRoot}`);
    return 0;
  }

  if (sub === 'presets') {
    for (const preset of listBundledPresets()) {
      console.log(`${preset.id}: ${preset.name} — ${preset.description}`);
    }
    return 0;
  }

  if (sub === 'headless' && args.length === 2) {
    return await runHeadless(args[1]!, { jsonOutput: jsonFlag, useWorktree }, config);
  }

  console.error(USAGE);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(redactSecrets(msg, collectRuntimeSecrets()));
    process.exitCode = 1;
  },
);
