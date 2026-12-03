#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveHarnessConfig, type ResolvedHarnessConfig } from './config.ts';
import { commentTicket, createTicket, getTicket, resolveBaseUrl, searchTickets, transitionTicket, validateKey } from './jira.ts';
import { runPreflight } from './preflight.ts';
import { installAgentPresets, listBundledPresets } from './presets.ts';
import { collectRuntimeSecrets, redactSecrets } from './redact.ts';
import { resolveUserEnvPath, writeUserEnvEntries } from './secrets.ts';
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
  dsh-jira-harness auth status
  dsh-jira-harness auth set <https://site.atlassian.net> <email> <api-token|->
  dsh-jira-harness auth clear
  dsh-jira-harness preflight <PROJ-123>
  dsh-jira-harness jira get <PROJ-123>
  dsh-jira-harness jira comment <PROJ-123> <text|-> [--dry-run]
  dsh-jira-harness jira transition <PROJ-123> <status> [--dry-run]
  dsh-jira-harness jira search [--project <PROJ>] [--status "To Do"] [--label ai-ready] [--unblocked] [--jql "..."] [--limit 20]
  dsh-jira-harness jira create --project <PROJ> --summary "..." --description "..." [--type Task] [--parent EPIC-1] [--blocked-by K1,K2] [--no-dedupe] [--no-required-label] [--dry-run]
  dsh-jira-harness lock <acquire|release|status> <PROJ-123>
  dsh-jira-harness verify [repo-dir]
  dsh-jira-harness install-presets [dsh-home]
  dsh-jira-harness presets
  dsh-jira-harness headless <PROJ-123> [--json] [--worktree]
  dsh-jira-harness loop [PROJECT] [--max 5] [--status "To Do"] [--json] [--worktree] [--dry-run]
`;

interface ParsedCliFlags {
  values: Map<string, string>;
  booleans: Set<string>;
  positionals: string[];
}

function parseCliArgs(argv: string[], valueFlags: ReadonlySet<string>): ParsedCliFlags {
  const values = new Map<string, string>();
  const booleans = new Set<string>();
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const eqIndex = token.indexOf('=');
    if (eqIndex > 2) {
      const flagName = token.slice(0, eqIndex);
      values.set(flagName, token.slice(eqIndex + 1));
      continue;
    }
    if (valueFlags.has(token)) {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error(`Flag '${token}' requires a value`);
      }
      values.set(token, next);
      i += 1;
      continue;
    }
    booleans.add(token);
  }

  return { values, booleans, positionals };
}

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
  const valueFlags = new Set([
    '--project',
    '--status',
    '--label',
    '--jql',
    '--limit',
    '--summary',
    '--description',
    '--type',
    '--parent',
    '--blocked-by',
    '--priority',
    '--max',
  ]);
  const parsed = parseCliArgs(argv, valueFlags);
  const dryRun = parsed.booleans.has('--dry-run');
  const jsonFlag = parsed.booleans.has('--json');
  const useWorktree = parsed.booleans.has('--worktree');
  const args = parsed.positionals;

  if (args.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return 0;
  }

  const config = resolveHarnessConfig({}, process.cwd());
  const sub = args[0];

  if (sub === 'auth') {
    const action = args[1] || 'status';
    if (action === 'status' && args.length <= 2) {
      console.log(`Jira Base URL : ${config.jiraBaseUrl || '(not set)'}`);
      console.log(`Jira Email    : ${config.jiraEmail || '(not set)'}`);
      console.log(
        `API Token     : ${config.jiraApiToken ? `configured (source: ${config.tokenSource})` : '(not set)'}`,
      );
      console.log(`User Env File : ${resolveUserEnvPath()}`);
      if (config.ignoredRepoSecretKeys.length > 0) {
        console.warn(
          `Warning       : Ignored [${config.ignoredRepoSecretKeys.join(', ')}] inside ${process.cwd()}/.env (move secrets out of target repos).`,
        );
      }
      return 0;
    }
    if (action === 'set' && args.length === 5) {
      const validatedUrl = resolveBaseUrl({ jiraBaseUrl: args[2]!, allowHttp: config.allowHttp });
      const email = args[3]!.trim();
      if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
        throw new Error(`Invalid email address: ${email}`);
      }
      const token = (args[4] === '-' ? readFileSync(0, 'utf8') : args[4]!).trim();
      if (!token) {
        throw new Error('Jira API token cannot be empty');
      }
      const envFile = writeUserEnvEntries({
        JIRA_BASE_URL: validatedUrl,
        JIRA_EMAIL: email,
        JIRA_API_TOKEN: token,
      });
      console.log(`Saved Jira credentials outside target repos -> ${envFile}`);
      return 0;
    }
    if (action === 'clear' && args.length === 2) {
      const envFile = writeUserEnvEntries({ JIRA_API_TOKEN: null });
      console.log(`Cleared JIRA_API_TOKEN from ${envFile}`);
      return 0;
    }
    console.error(USAGE);
    return 2;
  }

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
    if (action === 'search' && args.length === 2) {
      const limitRaw = parsed.values.get('--limit');
      const maxResults = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : undefined;
      const res = await searchTickets(
        {
          jql: parsed.values.get('--jql'),
          projectKey: parsed.values.get('--project'),
          label: parsed.values.get('--label'),
          status: parsed.values.get('--status'),
          onlyUnblocked: parsed.booleans.has('--unblocked'),
          maxResults: Number.isFinite(maxResults) ? maxResults : undefined,
        },
        config,
      );
      if (jsonFlag) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(res.markdown);
      }
      return 0;
    }
    if (action === 'create' && args.length === 2) {
      const projectKey = parsed.values.get('--project') ?? config.defaultProject;
      const summary = parsed.values.get('--summary') ?? '';
      const rawDesc = parsed.values.get('--description') ?? '';
      const description = rawDesc === '-' ? readFileSync(0, 'utf8') : rawDesc;
      const blockedByRaw = parsed.values.get('--blocked-by');
      const blockedByKeys = blockedByRaw
        ? blockedByRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
      const labelsRaw = parsed.values.get('--label');
      const labels = labelsRaw
        ? labelsRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
      const res = await createTicket(
        {
          projectKey,
          summary,
          description,
          issueType: parsed.values.get('--type'),
          labels,
          attachRequiredLabel: !parsed.booleans.has('--no-required-label'),
          parentKey: parsed.values.get('--parent'),
          blockedByKeys,
          priority: parsed.values.get('--priority'),
          dedupe: !parsed.booleans.has('--no-dedupe'),
        },
        config,
        { dryRun },
      );
      if (jsonFlag) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(res.message);
      }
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

  if (sub === 'loop' && (args.length === 1 || args.length === 2)) {
    const projectKey = args[1] ?? config.defaultProject;
    const maxRaw = parsed.values.get('--max');
    const parsedMax = maxRaw !== undefined ? Number.parseInt(maxRaw, 10) : 5;
    const maxTickets = Math.max(1, Math.min(20, Number.isFinite(parsedMax) ? parsedMax : 5));
    const statusFilter = parsed.values.get('--status') ?? 'To Do';

    const queue = await searchTickets(
      {
        projectKey,
        status: statusFilter,
        onlyUnblocked: true,
        maxResults: maxTickets,
      },
      config,
    );

    if (dryRun) {
      console.log(`Ready queue (${queue.issues.length} issue(s) for JQL: ${queue.jql}):`);
      console.log(queue.markdown);
      return 0;
    }

    if (queue.issues.length === 0) {
      console.log(`No unblocked issues found for JQL: ${queue.jql}`);
      return 0;
    }

    let hardFailure = false;
    const results: Array<{ key: string; exitCode: number }> = [];
    for (const issue of queue.issues) {
      console.error(`[dsh-jira-harness loop] Starting ${issue.key}: ${issue.summary}`);
      const code = await runHeadless(issue.key, { jsonOutput: jsonFlag, useWorktree }, config);
      results.push({ key: issue.key, exitCode: code });
      if (code !== 0 && code !== 3) {
        hardFailure = true;
      }
    }

    console.log('Loop summary:');
    for (const entry of results) {
      console.log(`- ${entry.key}: exit ${entry.exitCode}`);
    }
    return hardFailure ? 1 : 0;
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
