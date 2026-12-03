import { execFileSync } from 'node:child_process';
import type { ResolvedHarnessConfig } from './config.ts';
import { jiraRequest, toText, validateKey } from './jira.ts';

export type PreflightLevel = 'PASS' | 'WARN' | 'FAIL';

export interface PreflightItem {
  level: PreflightLevel;
  name: string;
  detail: string;
}

export interface PreflightReport {
  key: string;
  passed: boolean;
  failureCount: number;
  items: PreflightItem[];
  formatted: string;
}

function execSafe(cmd: string, args: string[], cwd: string): { ok: boolean; stdout: string } {
  try {
    const stdout = execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10_000,
    }).trim();
    return { ok: true, stdout };
  } catch {
    return { ok: false, stdout: '' };
  }
}

/**
 * Read-only preflight check for a real-Jira run in DeepSeek Harness.
 * Never comments, transitions, or pushes.
 */
export async function runPreflight(
  rawKey: string,
  config: ResolvedHarnessConfig,
  cwd: string = process.cwd(),
  signal?: AbortSignal,
): Promise<PreflightReport> {
  const items: PreflightItem[] = [];
  let failureCount = 0;

  const record = (level: PreflightLevel, name: string, detail: string) => {
    if (level === 'FAIL') {
      failureCount += 1;
    }
    items.push({ level, name, detail });
  };

  let key = rawKey;
  try {
    key = validateKey(rawKey);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    record('FAIL', 'ticket key', message);
    return buildReport(rawKey, items, failureCount);
  }

  record('PASS', 'node runtime', `${process.version} (${process.platform}/${process.arch})`);

  // 1. Environment / config check
  if (config.ignoredRepoSecretKeys && config.ignoredRepoSecretKeys.length > 0) {
    record(
      'WARN',
      'repo .env secret',
      `ignored [${config.ignoredRepoSecretKeys.join(', ')}] inside target repo .env — move secrets to ~/.dsh-jira-harness/.env or run '/jira-auth set' (see ENV-SETUP.md)`,
    );
  }

  const missing: string[] = [];
  if (!config.jiraBaseUrl) missing.push('JIRA_BASE_URL');
  if (!config.jiraEmail) missing.push('JIRA_EMAIL');
  if (!config.jiraApiToken) missing.push('JIRA_API_TOKEN');

  if (missing.length > 0) {
    record(
      'FAIL',
      'env',
      `missing ${missing.join(', ')} (run '/jira-auth set <url> <email> <token>' in DSH or 'dsh-jira-harness auth set ...'; see ENV-SETUP.md)`,
    );
  } else {
    record(
      'PASS',
      'env',
      `JIRA_BASE_URL / JIRA_EMAIL / JIRA_API_TOKEN are set (token source: ${config.tokenSource ?? 'configured'})`,
    );
    try {
      const parsed = new URL(config.jiraBaseUrl);
      if (parsed.protocol !== 'https:') {
        record('WARN', 'env', `JIRA_BASE_URL is not https (${parsed.protocol}); fine only for a local stub`);
      }
    } catch {
      record('FAIL', 'env', `JIRA_BASE_URL is invalid: ${config.jiraBaseUrl}`);
    }
    if (!config.commentDedupe) {
      record('WARN', 'env', 'commentDedupe is disabled; retries may post duplicate comments');
    }
  }

  // 2. Jira account, ticket, and transitions
  if (missing.length === 0) {
    try {
      const me = await jiraRequest<{
        displayName?: string;
        name?: string;
        accountType?: string;
      }>('GET', '/rest/api/2/myself', config, undefined, { signal });
      const displayName = me.displayName || me.name || '?';
      const kind = me.accountType || '?';
      record('PASS', 'jira auth', `${displayName} (${kind})`);
      if (kind === 'atlassian') {
        record('WARN', 'jira auth', 'this looks like a human account; use a dedicated bot/service account');
      }
    } catch (error) {
      record('FAIL', 'jira auth', error instanceof Error ? error.message : String(error));
    }

    try {
      const data = await jiraRequest<{ fields?: Record<string, unknown> }>(
        'GET',
        `/rest/api/2/issue/${key}?fields=summary,description,status,labels,issuetype`,
        config,
        undefined,
        { signal },
      );
      const issue = data.fields ?? {};
      const labels = Array.isArray(issue.labels)
        ? issue.labels.filter((item): item is string => typeof item === 'string')
        : [];
      const summary = typeof issue.summary === 'string' ? issue.summary : '';
      const status =
        ((issue.status as Record<string, unknown> | undefined)?.name as string | undefined) ?? '?';
      record('PASS', 'ticket', `${key} [${status}] ${summary}`);

      if (config.requiredLabel && !labels.includes(config.requiredLabel)) {
        record(
          'FAIL',
          'ticket label',
          `missing label '${config.requiredLabel}' (labels: ${labels.length ? labels.join(', ') : 'none'})`,
        );
      } else if (config.requiredLabel) {
        record('PASS', 'ticket label', `'${config.requiredLabel}' present`);
      }

      const descriptionText = toText(issue.description);
      if (!descriptionText.trim()) {
        record('FAIL', 'acceptance', 'description is empty; spec-analyst phase will ask for clarification');
      } else if (/(acceptance|tiêu chí|yêu cầu|criteria)/i.test(descriptionText)) {
        record('PASS', 'acceptance', 'acceptance criteria section found in description');
      } else {
        record(
          'WARN',
          'acceptance',
          'no explicit acceptance-criteria heading found; ticket may be judged NEEDS_CLARIFICATION',
        );
      }
    } catch (error) {
      record('FAIL', 'ticket', `${key}: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      const transData = await jiraRequest<{ transitions?: Array<{ name?: string }> }>(
        'GET',
        `/rest/api/2/issue/${key}/transitions`,
        config,
        undefined,
        { signal },
      );
      const availableNames = (transData.transitions ?? []).map((item) => item.name ?? '').filter(Boolean);
      const availableLower = new Set(availableNames.map((name) => name.toLowerCase()));
      const allowedTargets = config.allowedTransitions.map((item) => item.trim()).filter(Boolean);
      const unreachable = allowedTargets.filter((item) => !availableLower.has(item.toLowerCase()));

      if (unreachable.length > 0) {
        record(
          'FAIL',
          'transitions',
          `target ${JSON.stringify(unreachable)} not available from current status; available: ${JSON.stringify(availableNames)}`,
        );
      } else {
        record(
          'PASS',
          'transitions',
          `available: ${JSON.stringify(availableNames)}; allowed target reachable`,
        );
      }
    } catch (error) {
      record('FAIL', 'transitions', error instanceof Error ? error.message : String(error));
    }
  } else {
    record('WARN', 'jira checks', 'skipped because Jira env vars are incomplete');
  }

  // 3. Git repository checks
  const insideGit = execSafe('git', ['rev-parse', '--is-inside-work-tree'], cwd);
  if (!insideGit.ok || insideGit.stdout !== 'true') {
    record('FAIL', 'git', `not inside a git repository (${cwd})`);
  } else {
    const branch = execSafe('git', ['symbolic-ref', '--short', 'HEAD'], cwd);
    record('PASS', 'git branch', branch.stdout || 'detached HEAD');

    const status = execSafe('git', ['status', '--porcelain'], cwd);
    if (status.stdout) {
      record('WARN', 'git status', 'working tree is not clean; the ticket workflow stops on a dirty repo');
    } else {
      record('PASS', 'git status', 'clean');
    }

    const remote = execSafe('git', ['remote', 'get-url', 'origin'], cwd);
    if (!remote.ok || !remote.stdout) {
      record('FAIL', 'git remote', 'origin is not configured');
    } else {
      record('PASS', 'git remote', remote.stdout);
    }
  }

  // 4. GitHub CLI check
  const ghVersion = execSafe('gh', ['--version'], cwd);
  if (!ghVersion.ok) {
    record('FAIL', 'gh', 'GitHub CLI (gh) not found; PR creation will fail');
  } else {
    const ghAuth = execSafe('gh', ['auth', 'status'], cwd);
    if (!ghAuth.ok) {
      record('FAIL', 'gh auth', 'not logged in; run: gh auth login');
    } else {
      record('PASS', 'gh auth', 'logged in');
    }
  }

  return buildReport(key, items, failureCount);
}

function buildReport(key: string, items: PreflightItem[], failureCount: number): PreflightReport {
  const lines = [`dsh-jira-harness preflight for ${key}`, ''];
  for (const item of items) {
    lines.push(`[${item.level.padEnd(4)}] ${item.name}: ${item.detail}`);
  }
  lines.push('');
  if (failureCount > 0) {
    lines.push(`${failureCount} check(s) failed. Fix them before running /ticket ${key}.`);
  } else {
    lines.push('All required checks passed.');
  }

  return {
    key,
    passed: failureCount === 0,
    failureCount,
    items,
    formatted: lines.join('\n'),
  };
}
