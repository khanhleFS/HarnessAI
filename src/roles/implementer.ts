import type { Context } from '@deepseek-ai/cordis';
import { mountHarnessRole, ORCHESTRATOR_ONLY_TOOLS, type RoleSpec } from './shared.ts';

export const IMPLEMENTER_ROLE: RoleSpec = {
  role: 'implementer',
  presetId: 'jira-implementer',
  deniedTools: [...ORCHESTRATOR_ONLY_TOOLS],
};

export const name = 'dsh-jira-harness:role:implementer';
export const inject = ['tools', 'systemPrompt'];

export function apply(ctx: Context): void {
  mountHarnessRole(ctx, IMPLEMENTER_ROLE);
}

export default {
  name,
  inject,
  apply,
};
