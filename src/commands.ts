import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-commands';
import { type HarnessPluginConfig, resolveHarnessConfig } from './config.ts';
import { resolveBaseUrl } from './jira.ts';
import { installAgentPresets } from './presets.ts';
import { runPreflight } from './preflight.ts';
import {
  createSecretsStore,
  type HarnessSecretsStore,
  resolveUserEnvPath,
  writeUserEnvEntries,
} from './secrets.ts';
import { acquireLock, getLockStatus, releaseLock } from './ticket-lock.ts';

export function registerHarnessCommands(
  ctx: Context,
  pluginConfig: HarnessPluginConfig = {},
  secrets: HarnessSecretsStore = createSecretsStore(ctx),
): () => void {
  const disposers: Array<() => void> = [];

  // 1. /preflight PROJ-123 — instant zero-token read-only check in UI/TUI
  disposers.push(
    ctx.commands.register({
      name: 'preflight',
      description: 'Run read-only Jira + Git + GitHub preflight checks for a ticket without invoking the model.',
      input: { hint: 'PROJ-123' },
      async handler({ agent, rawInput, signal }) {
        const key = rawInput.trim();
        if (!key) {
          return {
            kind: 'error',
            text: 'Usage: /preflight PROJ-123',
          };
        }
        const cwd = agent.session.header.cwd || process.cwd();
        const vaultToken = await secrets.getToken();
        const resolved = resolveHarnessConfig(pluginConfig, cwd, process.env, { vaultToken });
        const report = await runPreflight(key, resolved, cwd, signal);
        return {
          kind: report.passed ? 'success' : 'error',
          text: report.formatted,
        };
      },
    }),
  );

  // 2. /jira-auth — store Jira credentials into DSH's encrypted vault without logging token or sending to LLM
  disposers.push(
    ctx.commands.register({
      name: 'jira-auth',
      description:
        'Manage Jira credentials in DSH encrypted vault outside target repos (/jira-auth status | set <url> <email> <token> | clear).',
      input: { hint: 'status | set <https://site.atlassian.net> <email> <api-token> | clear' },
      recordInput: false,
      async handler({ agent, rawInput }) {
        const trimmed = rawInput.trim();
        const parts = trimmed.split(/\s+/).filter(Boolean);
        const sub = parts[0] || 'status';
        const cwd = agent.session.header.cwd || process.cwd();

        if (sub === 'status' && parts.length <= 1) {
          const vaultToken = await secrets.getToken();
          const resolved = resolveHarnessConfig(pluginConfig, cwd, process.env, { vaultToken });
          const lines = [
            `Jira Base URL : ${resolved.jiraBaseUrl || '(not set)'}`,
            `Jira Email    : ${resolved.jiraEmail || '(not set)'}`,
            `API Token     : ${resolved.jiraApiToken ? `configured (source: ${resolved.tokenSource})` : '(not set)'}`,
            `User Env File : ${resolveUserEnvPath()}`,
          ];
          if (resolved.ignoredRepoSecretKeys.length > 0) {
            lines.push(
              `Warning       : Ignored [${resolved.ignoredRepoSecretKeys.join(', ')}] in ${cwd}/.env (secrets must live outside target repos).`,
            );
          }
          return { kind: 'success', text: lines.join('\n') };
        }

        if (sub === 'set' && parts.length === 4) {
          const [, rawUrl, rawEmail, rawToken] = parts as [string, string, string, string];
          try {
            const validatedUrl = resolveBaseUrl({
              jiraBaseUrl: rawUrl,
              allowHttp: pluginConfig.allowHttp ?? false,
            });
            if (!/^[^\s@]+@[^\s@]+$/.test(rawEmail)) {
              return { kind: 'error', text: `Invalid email address: ${rawEmail}` };
            }
            const vaultRes = await secrets.setToken(rawToken);
            const envFile = writeUserEnvEntries({
              JIRA_BASE_URL: validatedUrl,
              JIRA_EMAIL: rawEmail,
              // Only write token to ~/.dsh-jira-harness/.env (0o600) when DSH vault is absent;
              // when DSH vault is present, scrub any plaintext copy from ~/.dsh-jira-harness/.env!
              JIRA_API_TOKEN: vaultRes.savedToVault ? null : rawToken,
            });
            const where = vaultRes.savedToVault
              ? `DSH encrypted credential vault (URL & email saved to ${envFile})`
              : `${envFile} (mode 0600; DSH vault service not present in this profile)`;
            return {
              kind: 'success',
              text: `Jira credentials saved to ${where}. Input was NOT sent to the model or session log.`,
            };
          } catch (error) {
            return {
              kind: 'error',
              text: error instanceof Error ? error.message : String(error),
            };
          }
        }

        if (sub === 'clear' && parts.length === 1) {
          const vaultRes = await secrets.clearToken();
          const envFile = writeUserEnvEntries({ JIRA_API_TOKEN: null });
          return {
            kind: 'success',
            text: `Cleared Jira API token (${vaultRes.clearedFromVault ? 'DSH vault + ' : ''}${envFile}).`,
          };
        }

        return {
          kind: 'error',
          text: 'Usage:\n  /jira-auth status\n  /jira-auth set https://yourco.atlassian.net bot@yourco.com <API_TOKEN>\n  /jira-auth clear',
        };
      },
    }),
  );

  // 3. /ticket-lock <status|acquire|release> PROJ-123 — direct lock inspection/cleanup
  disposers.push(
    ctx.commands.register({
      name: 'ticket-lock',
      description: 'Inspect, acquire, or release a per-ticket lock directly (/ticket-lock status PROJ-123).',
      input: { hint: '<status|acquire|release> PROJ-123' },
      async handler({ agent, rawInput }) {
        const parts = rawInput.trim().split(/\s+/).filter(Boolean);
        if (parts.length !== 2) {
          return {
            kind: 'error',
            text: 'Usage: /ticket-lock <status|acquire|release> PROJ-123',
          };
        }
        const [action, key] = parts as [string, string];
        const cwd = agent.session.header.cwd || process.cwd();
        const vaultToken = await secrets.getToken();
        const resolved = resolveHarnessConfig(pluginConfig, cwd, process.env, { vaultToken });

        try {
          if (action === 'status') {
            const meta = getLockStatus(key, { stateDir: resolved.stateDir });
            return {
              kind: 'success',
              text: meta ? `Locked: ${JSON.stringify(meta)}` : `Ticket ${key} is unlocked.`,
            };
          }
          if (action === 'acquire') {
            const res = acquireLock(key, {
              stateDir: resolved.stateDir,
              ttlMinutes: resolved.lockTtlMinutes,
            });
            if (!res.acquired) {
              const holder = 'pid' in res.meta ? res.meta.pid : '?';
              return {
                kind: 'error',
                text: `Ticket ${key} is already locked by pid ${holder}.`,
              };
            }
            return {
              kind: 'success',
              text: `Lock acquired for ${key} (${res.path}).`,
            };
          }
          if (action === 'release') {
            releaseLock(key, { stateDir: resolved.stateDir });
            return {
              kind: 'success',
              text: `Lock released for ${key}.`,
            };
          }
          return {
            kind: 'error',
            text: `Unknown action '${action}'. Expected status, acquire, or release.`,
          };
        } catch (error) {
          return {
            kind: 'error',
            text: error instanceof Error ? error.message : String(error),
          };
        }
      },
    }),
  );

  // 4. /install-presets [dsh-home] — install bundled Agent Presets into ~/.dsh/.agent-presets/
  disposers.push(
    ctx.commands.register({
      name: 'install-presets',
      description:
        'Install bundled DSH Agent Presets (jira-prd-planner, jira-spec-analyst, jira-implementer, jira-verifier) into ~/.dsh/.agent-presets/.',
      input: { hint: '[optional-dsh-home]' },
      handler({ rawInput }) {
        try {
          const customHome = rawInput.trim() || undefined;
          const res = installAgentPresets({ dshHome: customHome });
          return {
            kind: 'success',
            text: `Installed ${res.installed.join(', ')} into ${res.targetRoot}`,
          };
        } catch (error) {
          return {
            kind: 'error',
            text: error instanceof Error ? error.message : String(error),
          };
        }
      },
    }),
  );

  return () => {
    for (const dispose of disposers.reverse()) {
      dispose();
    }
  };
}
