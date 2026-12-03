import type { Context } from '@deepseek-ai/cordis';
import { registerHarnessCommands } from './commands.ts';
import { Config, type HarnessPluginConfig } from './config.ts';
import { registerHarnessSkills } from './skills.ts';
import { registerHarnessTools } from './tools.ts';

export const name = 'dsh-jira-harness';
export const inject = ['tools'];
export { Config, type HarnessPluginConfig, type ResolvedHarnessConfig, loadDotenv, resolveHarnessConfig } from './config.ts';
export * from './guard.ts';
export * from './jira.ts';
export * from './preflight.ts';
export * from './presets.ts';
export * from './redact.ts';
export * from './roles/shared.ts';
export * from './skills.ts';
export * from './ticket-lock.ts';
export * from './tools.ts';
export * from './verify.ts';
export * from './worktree.ts';

/**
 * Cordis plugin entry point for DeepSeek Harness (`dsh`).
 *
 * - Installs the monotonic security guard (`ctx.tools.guard`) and Jira/lock/verify tools (`ctx.tools.register`)
 * - Registers `/ticket`, `/fix-review`, and `jira-ticket-workflow` skills when `@deepseek-ai/dsh-skill` is present
 * - Registers `/preflight` and `/ticket-lock` human slash commands when `@deepseek-ai/dsh-commands` is present
 */
export function apply(ctx: Context, config: HarnessPluginConfig = {}): void {
  ctx.effect(() => registerHarnessTools(ctx, config), 'dsh-jira-harness:tools');

  ctx.inject(['skills'], (skillCtx) => {
    skillCtx.effect(() => registerHarnessSkills(skillCtx, config), 'dsh-jira-harness:skills');
  });

  ctx.inject(['commands'], (cmdCtx) => {
    cmdCtx.effect(() => registerHarnessCommands(cmdCtx, config), 'dsh-jira-harness:commands');
  });
}

export default {
  name,
  inject,
  Config,
  apply,
};
