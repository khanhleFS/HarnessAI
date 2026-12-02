import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-commands';
import { type HarnessPluginConfig, resolveHarnessConfig } from './config.ts';
import { installAgentPresets } from './presets.ts';
import { runPreflight } from './preflight.ts';
import { acquireLock, getLockStatus, releaseLock } from './ticket-lock.ts';

export function registerHarnessCommands(ctx: Context, pluginConfig: HarnessPluginConfig = {}): () => void {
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
        const resolved = resolveHarnessConfig(pluginConfig, cwd);
        const report = await runPreflight(key, resolved, cwd, signal);
        return {
          kind: report.passed ? 'success' : 'error',
          text: report.formatted,
        };
      },
    }),
  );

  // 2. /ticket-lock <status|acquire|release> PROJ-123 — direct lock inspection/cleanup
  disposers.push(
    ctx.commands.register({
      name: 'ticket-lock',
      description: 'Inspect, acquire, or release a per-ticket lock directly (/ticket-lock status PROJ-123).',
      input: { hint: '<status|acquire|release> PROJ-123' },
      handler({ agent, rawInput }) {
        const parts = rawInput.trim().split(/\s+/).filter(Boolean);
        if (parts.length !== 2) {
          return {
            kind: 'error',
            text: 'Usage: /ticket-lock <status|acquire|release> PROJ-123',
          };
        }
        const [action, key] = parts as [string, string];
        const cwd = agent.session.header.cwd || process.cwd();
        const resolved = resolveHarnessConfig(pluginConfig, cwd);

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

  // 3. /install-presets [dsh-home] — install bundled Agent Presets into ~/.dsh/.agent-presets/
  disposers.push(
    ctx.commands.register({
      name: 'install-presets',
      description:
        'Install bundled DSH Agent Presets (jira-spec-analyst, jira-implementer, jira-verifier) into ~/.dsh/.agent-presets/.',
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
