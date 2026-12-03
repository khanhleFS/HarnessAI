import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type SchemaType from '@deepseek-ai/schemastery';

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

export interface ResolvedHarnessConfig {
  jiraBaseUrl: string;
  jiraEmail: string;
  jiraApiToken: string;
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
        jiraBaseUrl: schemaRuntime.string().description('Jira Cloud base URL (falls back to JIRA_BASE_URL).'),
        jiraEmail: schemaRuntime.string().description('Jira bot account email (falls back to JIRA_EMAIL).'),
        jiraApiToken: schemaRuntime.string().role('secret').description('Jira bot API token (falls back to JIRA_API_TOKEN).'),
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
 * Load KEY=VALUE pairs from a `.env` file into `env` without overriding existing variables.
 */
export function loadDotenv(dotenvPath = '.env', env: NodeJS.ProcessEnv = process.env): void {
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
      if (key && env[key] === undefined) {
        env[key] = value;
      }
    }
  } catch {
    // Missing .env is expected when variables come from shell/Cordis config.
  }
}

export function resolveHarnessConfig(
  pluginConfig: HarnessPluginConfig = {},
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): ResolvedHarnessConfig {
  const scopedEnv: NodeJS.ProcessEnv = { ...env };
  loadDotenv(path.join(cwd, '.env'), scopedEnv);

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
    jiraApiToken: (scopedEnv.JIRA_API_TOKEN ?? pluginConfig.jiraApiToken ?? '').trim(),
    requiredLabel,
    allowedTransitions: envTransitions ?? pluginConfig.allowedTransitions ?? ['In Review'],
    defaultProject: (scopedEnv.JIRA_DEFAULT_PROJECT ?? pluginConfig.defaultProject ?? '').trim(),
    defaultIssueType:
      (scopedEnv.JIRA_DEFAULT_ISSUE_TYPE ?? pluginConfig.defaultIssueType ?? 'Task').trim() || 'Task',
    branchPrefix: scopedEnv.HARNESS_BRANCH_PREFIX || pluginConfig.branchPrefix || 'ai/',
    maxFixRounds: Number.isFinite(maxFixRoundsRaw) && maxFixRoundsRaw > 0
      ? maxFixRoundsRaw
      : (pluginConfig.maxFixRounds ?? 3),
    lockTtlMinutes: Number.isFinite(lockTtlRaw) && lockTtlRaw > 0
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
