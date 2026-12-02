import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Schema from '@deepseek-ai/schemastery';

export interface HarnessPluginConfig {
  jiraBaseUrl?: string;
  jiraEmail?: string;
  jiraApiToken?: string;
  requiredLabel?: string;
  allowedTransitions?: string[];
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
  branchPrefix: string;
  maxFixRounds: number;
  lockTtlMinutes: number;
  stateDir: string;
  commentDedupe: boolean;
  allowHttp: boolean;
  allowCiEdit: boolean;
  allowOtherPr: boolean;
}

export const Config: Schema<HarnessPluginConfig> = Schema.object({
  jiraBaseUrl: Schema.string().description('Jira Cloud base URL (falls back to JIRA_BASE_URL).'),
  jiraEmail: Schema.string().description('Jira bot account email (falls back to JIRA_EMAIL).'),
  jiraApiToken: Schema.string().role('secret').description('Jira bot API token (falls back to JIRA_API_TOKEN).'),
  requiredLabel: Schema.string().default('ai-ready').description('Only pick up tickets with this label (empty disables check).'),
  allowedTransitions: Schema.array(Schema.string()).default(['In Review']).description('Allowed Jira workflow transitions.'),
  branchPrefix: Schema.string().default('ai/').description('Required git branch prefix for automated commits/pushes.'),
  maxFixRounds: Schema.natural().default(3).description('Maximum implement-verify fix rounds per ticket.'),
  lockTtlMinutes: Schema.natural().default(120).description('Minutes before a per-ticket lock is treated as stale.'),
  stateDir: Schema.string().description('Directory for per-ticket locks outside target repositories.'),
  commentDedupe: Schema.boolean().default(true).description('Skip posting duplicate Jira comments.'),
  allowHttp: Schema.boolean().default(false).description('Allow plain http:// Jira base URL for local test stubs.'),
  allowCiEdit: Schema.boolean().default(false).description('Allow editing CI workflows, git internals, or guard configs.'),
  allowOtherPr: Schema.boolean().default(false).description('Allow /fix-review to operate on PRs not authored by the bot.'),
});

/**
 * Load KEY=VALUE pairs from a `.env` file into `env` without overriding existing variables.
 */
export function loadDotenv(dotenvPath = '.env', env: NodeJS.ProcessEnv = process.env): void {
  try {
    const raw = readFileSync(dotenvPath, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || !line.includes('=')) {
        continue;
      }
      const eqIndex = line.indexOf('=');
      const key = line.slice(0, eqIndex).trim();
      let value = line.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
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
  loadDotenv(path.join(cwd, '.env'), env);

  const envTransitions = env.JIRA_ALLOWED_TRANSITIONS
    ? env.JIRA_ALLOWED_TRANSITIONS.split(',').map((item) => item.trim()).filter(Boolean)
    : undefined;

  const requiredLabel =
    env.JIRA_REQUIRED_LABEL !== undefined
      ? env.JIRA_REQUIRED_LABEL
      : (pluginConfig.requiredLabel ?? 'ai-ready');

  const maxFixRoundsRaw = Number.parseInt(env.HARNESS_MAX_FIX_ROUNDS ?? '', 10);
  const lockTtlRaw = Number.parseInt(env.HARNESS_LOCK_TTL_MINUTES ?? '', 10);

  return {
    jiraBaseUrl: (env.JIRA_BASE_URL ?? pluginConfig.jiraBaseUrl ?? '').trim(),
    jiraEmail: (env.JIRA_EMAIL ?? pluginConfig.jiraEmail ?? '').trim(),
    jiraApiToken: (env.JIRA_API_TOKEN ?? pluginConfig.jiraApiToken ?? '').trim(),
    requiredLabel,
    allowedTransitions: envTransitions ?? pluginConfig.allowedTransitions ?? ['In Review'],
    branchPrefix: env.HARNESS_BRANCH_PREFIX || pluginConfig.branchPrefix || 'ai/',
    maxFixRounds: Number.isFinite(maxFixRoundsRaw) && maxFixRoundsRaw > 0
      ? maxFixRoundsRaw
      : (pluginConfig.maxFixRounds ?? 3),
    lockTtlMinutes: Number.isFinite(lockTtlRaw) && lockTtlRaw > 0
      ? lockTtlRaw
      : (pluginConfig.lockTtlMinutes ?? 120),
    stateDir:
      env.HARNESS_STATE_DIR ||
      pluginConfig.stateDir ||
      path.join(os.homedir(), '.dsh-jira-harness', 'locks'),
    commentDedupe:
      env.JIRA_COMMENT_DEDUPE !== undefined
        ? env.JIRA_COMMENT_DEDUPE !== '0'
        : (pluginConfig.commentDedupe ?? true),
    allowHttp:
      env.JIRA_ALLOW_HTTP !== undefined
        ? env.JIRA_ALLOW_HTTP === '1'
        : (pluginConfig.allowHttp ?? false),
    allowCiEdit:
      env.HARNESS_ALLOW_CI_EDIT !== undefined
        ? env.HARNESS_ALLOW_CI_EDIT === '1'
        : (pluginConfig.allowCiEdit ?? false),
    allowOtherPr:
      env.HARNESS_ALLOW_OTHER_PR !== undefined
        ? env.HARNESS_ALLOW_OTHER_PR === '1'
        : (pluginConfig.allowOtherPr ?? false),
  };
}
