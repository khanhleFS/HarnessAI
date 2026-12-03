import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type SchemaType from '@deepseek-ai/schemastery';
import { SENSITIVE_ENV_KEYS, SENSITIVE_ENV_NAME_RE } from './redact.ts';
import { resolveUserEnvPath } from './secrets.ts';

export interface HarnessPluginConfig {
  jiraBaseUrl?: string;
  jiraEmail?: string;
  jiraApiToken?: string;
  requiredLabel?: string;
  allowedTransitions?: string[];
  defaultProject?: string;
  defaultIssueType?: string;
  branchPrefix?: string;
  maxFixRounds?: number;
  lockTtlMinutes?: number;
  stateDir?: string;
  commentDedupe?: boolean;
  allowHttp?: boolean;
  allowCiEdit?: boolean;
  allowOtherPr?: boolean;
}

export type JiraTokenSource =
  | 'dsh-vault'
  | 'process-env'
  | 'user-env'
  | 'plugin-config'
  | 'repo-env-legacy'
  | 'none';

export interface ResolvedHarnessConfig {
  jiraBaseUrl: string;
  jiraEmail: string;
  jiraApiToken: string;
  tokenSource: JiraTokenSource;
  ignoredRepoSecretKeys: string[];
  requiredLabel: string;
  allowedTransitions: string[];
  defaultProject: string;
  defaultIssueType: string;
  branchPrefix: string;
  maxFixRounds: number;
  lockTtlMinutes: number;
  stateDir: string;
  commentDedupe: boolean;
  allowHttp: boolean;
  allowCiEdit: boolean;
  allowOtherPr: boolean;
}

export interface ResolveConfigOptions {
  /** Decrypted token read from DSH's encrypted `credentials` service. */
  vaultToken?: string;
  /** Explicit user-level `.env` path (`~/.dsh-jira-harness/.env`), or `false` to disable. */
  userEnvPath?: string | false;
  /** Allow secret keys inside target `<cwd>/.env` (default false unless `HARNESS_ALLOW_REPO_SECRETS=1`). */
  allowRepoSecrets?: boolean;
}

let schemaRuntime: typeof SchemaType | undefined;
try {
  schemaRuntime = (await import('@deepseek-ai/schemastery')).default;
} catch {
  schemaRuntime = undefined;
}

export const Config: SchemaType<HarnessPluginConfig> | undefined =
  schemaRuntime === undefined
    ? undefined
    : schemaRuntime.object({
        jiraBaseUrl: schemaRuntime.string().description('Jira Cloud base URL (falls back to ~/.dsh-jira-harness/.env or JIRA_BASE_URL).'),
        jiraEmail: schemaRuntime.string().description('Jira bot account email (falls back to ~/.dsh-jira-harness/.env or JIRA_EMAIL).'),
        jiraApiToken: schemaRuntime.string().role('secret').description('Prefer /jira-auth set (DSH encrypted vault) or ~/.dsh-jira-harness/.env over storing here.'),
        requiredLabel: schemaRuntime.string().default('ai-ready').description('Only pick up tickets with this label (empty disables check).'),
        allowedTransitions: schemaRuntime.array(schemaRuntime.string()).default(['In Review']).description('Allowed Jira workflow transitions.'),
        defaultProject: schemaRuntime.string().description('Default Jira project key for /plan-prd and /run-backlog (falls back to JIRA_DEFAULT_PROJECT).'),
        defaultIssueType: schemaRuntime.string().default('Task').description('Default Jira issue type when creating tickets via jira_create (falls back to JIRA_DEFAULT_ISSUE_TYPE).'),
        branchPrefix: schemaRuntime.string().default('ai/').description('Required git branch prefix for automated commits/pushes.'),
        maxFixRounds: schemaRuntime.natural().default(3).description('Maximum implement-verify fix rounds per ticket.'),
        lockTtlMinutes: schemaRuntime.natural().default(120).description('Minutes before a per-ticket lock is treated as stale.'),
        stateDir: schemaRuntime.string().description('Directory for per-ticket locks outside target repositories.'),
        commentDedupe: schemaRuntime.boolean().default(true).description('Skip posting duplicate Jira comments.'),
        allowHttp: schemaRuntime.boolean().default(false).description('Allow plain http:// Jira base URL for local test stubs.'),
        allowCiEdit: schemaRuntime.boolean().default(false).description('Allow editing CI workflows, git internals, or guard configs.'),
        allowOtherPr: schemaRuntime.boolean().default(false).description('Allow /fix-review to operate on PRs not authored by the bot.'),
      });

/**
 * Pure parser: read KEY=VALUE pairs from a `.env` file into a fresh object.
 * Never reads or mutates `process.env`.
 */
export function parseDotenvFile(dotenvPath: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  try {
    const raw = readFileSync(dotenvPath, 'utf8').replace(/^\uFEFF/, '');
    for (const rawLine of raw.split(/\r?\n/)) {
      let line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }
      if (line.startsWith('export ')) {
        line = line.slice('export '.length).trim();
      }
      if (!line.includes('=')) {
        continue;
      }
      const eqIndex = line.indexOf('=');
      const key = line.slice(0, eqIndex).trim();
      let value = line.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
      ) {
        value = value.slice(1, -1);
      } else {
        value = value.replace(/\s+#.*$/, '').trim();
      }
      if (key && parsed[key] === undefined) {
        parsed[key] = value;
      }
    }
  } catch {
    // Missing .env file is normal.
  }
  return parsed;
}

/**
 * Populate missing keys from `dotenvPath` into an explicit `target` map (never defaults to `process.env`).
 */
export function loadDotenv(dotenvPath: string, target: Record<string, string | undefined>): void {
  const entries = parseDotenvFile(dotenvPath);
  for (const [key, value] of Object.entries(entries)) {
    if (target[key] === undefined) {
      target[key] = value;
    }
  }
}

export function isRepoSecretKey(key: string): boolean {
  if (key === 'JIRA_EMAIL') {
    return false;
  }
  return SENSITIVE_ENV_KEYS.has(key) || SENSITIVE_ENV_NAME_RE.test(key);
}

/**
 * Resolve effective Harness configuration without mutating `process.env`.
 *
 * Precedence for non-secret settings:
 *   `env` -> `<cwd>/.env` (safe keys only) -> `~/.dsh-jira-harness/.env` -> `pluginConfig` -> defaults
 *
 * Precedence for `jiraApiToken` (kept outside target repos):
 *   `options.vaultToken` (DSH encrypted vault) -> `env.JIRA_API_TOKEN` -> `~/.dsh-jira-harness/.env` -> `pluginConfig.jiraApiToken`
 */
export function resolveHarnessConfig(
  pluginConfig: HarnessPluginConfig = {},
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
  options: ResolveConfigOptions = {},
): ResolvedHarnessConfig {
  const effectiveUserEnvPath =
    options.userEnvPath === false
      ? undefined
      : options.userEnvPath ??
        (env === process.env || Boolean(env.HARNESS_USER_ENV_FILE || env.HARNESS_HOME_DIR)
          ? resolveUserEnvPath(undefined, env)
          : undefined);

  const userEnv = effectiveUserEnvPath ? parseDotenvFile(effectiveUserEnvPath) : {};
  const rawRepoEnv = parseDotenvFile(path.join(cwd, '.env'));

  const allowRepoSecrets =
    options.allowRepoSecrets ??
    (env.HARNESS_ALLOW_REPO_SECRETS === '1' || userEnv.HARNESS_ALLOW_REPO_SECRETS === '1');

  const safeRepoEnv: Record<string, string> = {};
  const ignoredRepoSecretKeys: string[] = [];

  for (const [key, value] of Object.entries(rawRepoEnv)) {
    if (!allowRepoSecrets && isRepoSecretKey(key)) {
      if (value.trim()) {
        ignoredRepoSecretKeys.push(key);
      }
      continue;
    }
    safeRepoEnv[key] = value;
  }

  // Merge non-secret layers: process/caller env > target repo safe .env > user ~/.dsh-jira-harness/.env
  const scopedEnv: Record<string, string | undefined> = {
    ...userEnv,
    ...safeRepoEnv,
    ...env,
  };

  // Resolve Jira API token strictly from trusted secret stores
  let jiraApiToken = '';
  let tokenSource: JiraTokenSource = 'none';

  if (options.vaultToken?.trim()) {
    jiraApiToken = options.vaultToken.trim();
    tokenSource = 'dsh-vault';
  } else if (env.JIRA_API_TOKEN?.trim()) {
    jiraApiToken = env.JIRA_API_TOKEN.trim();
    tokenSource = 'process-env';
  } else if (userEnv.JIRA_API_TOKEN?.trim()) {
    jiraApiToken = userEnv.JIRA_API_TOKEN.trim();
    tokenSource = 'user-env';
  } else if (pluginConfig.jiraApiToken?.trim()) {
    jiraApiToken = pluginConfig.jiraApiToken.trim();
    tokenSource = 'plugin-config';
  } else if (allowRepoSecrets && rawRepoEnv.JIRA_API_TOKEN?.trim()) {
    jiraApiToken = rawRepoEnv.JIRA_API_TOKEN.trim();
    tokenSource = 'repo-env-legacy';
  }

  const envTransitions = scopedEnv.JIRA_ALLOWED_TRANSITIONS
    ? scopedEnv.JIRA_ALLOWED_TRANSITIONS.split(',').map((item) => item.trim()).filter(Boolean)
    : undefined;

  const requiredLabel =
    scopedEnv.JIRA_REQUIRED_LABEL !== undefined
      ? scopedEnv.JIRA_REQUIRED_LABEL
      : (pluginConfig.requiredLabel ?? 'ai-ready');

  const maxFixRoundsRaw = Number.parseInt(scopedEnv.HARNESS_MAX_FIX_ROUNDS ?? '', 10);
  const lockTtlRaw = Number.parseInt(scopedEnv.HARNESS_LOCK_TTL_MINUTES ?? '', 10);

  return {
    jiraBaseUrl: (scopedEnv.JIRA_BASE_URL ?? pluginConfig.jiraBaseUrl ?? '').trim(),
    jiraEmail: (scopedEnv.JIRA_EMAIL ?? pluginConfig.jiraEmail ?? '').trim(),
    jiraApiToken,
    tokenSource,
    ignoredRepoSecretKeys,
    requiredLabel,
    allowedTransitions: envTransitions ?? pluginConfig.allowedTransitions ?? ['In Review'],
    defaultProject: (scopedEnv.JIRA_DEFAULT_PROJECT ?? pluginConfig.defaultProject ?? '').trim(),
    defaultIssueType:
      (scopedEnv.JIRA_DEFAULT_ISSUE_TYPE ?? pluginConfig.defaultIssueType ?? 'Task').trim() || 'Task',
    branchPrefix: scopedEnv.HARNESS_BRANCH_PREFIX || pluginConfig.branchPrefix || 'ai/',
    maxFixRounds:
      Number.isFinite(maxFixRoundsRaw) && maxFixRoundsRaw > 0
        ? maxFixRoundsRaw
        : (pluginConfig.maxFixRounds ?? 3),
    lockTtlMinutes:
      Number.isFinite(lockTtlRaw) && lockTtlRaw > 0
        ? lockTtlRaw
        : (pluginConfig.lockTtlMinutes ?? 120),
    stateDir:
      scopedEnv.HARNESS_STATE_DIR ||
      pluginConfig.stateDir ||
      path.join(os.homedir(), '.dsh-jira-harness', 'locks'),
    commentDedupe:
      scopedEnv.JIRA_COMMENT_DEDUPE !== undefined
        ? scopedEnv.JIRA_COMMENT_DEDUPE !== '0'
        : (pluginConfig.commentDedupe ?? true),
    allowHttp:
      scopedEnv.JIRA_ALLOW_HTTP !== undefined
        ? scopedEnv.JIRA_ALLOW_HTTP === '1'
        : (pluginConfig.allowHttp ?? false),
    allowCiEdit:
      scopedEnv.HARNESS_ALLOW_CI_EDIT !== undefined
        ? scopedEnv.HARNESS_ALLOW_CI_EDIT === '1'
        : (pluginConfig.allowCiEdit ?? false),
    allowOtherPr:
      scopedEnv.HARNESS_ALLOW_OTHER_PR !== undefined
        ? scopedEnv.HARNESS_ALLOW_OTHER_PR === '1'
        : (pluginConfig.allowOtherPr ?? false),
  };
}
