import type { Context } from '@deepseek-ai/cordis';
import {
  mountHarnessRole,
  ORCHESTRATOR_ONLY_TOOLS,
  type RoleSpec,
  WRITE_FILE_TOOLS,
} from './shared.ts';

export const VERIFIER_ROLE: RoleSpec = {
  role: 'verifier',
  presetId: 'jira-verifier',
  deniedTools: [...WRITE_FILE_TOOLS, ...ORCHESTRATOR_ONLY_TOOLS],
};

export const name = 'dsh-jira-harness:role:verifier';
export const inject = ['tools', 'systemPrompt'];

export function apply(ctx: Context): void {
  mountHarnessRole(ctx, VERIFIER_ROLE);
}

export default {
  name,
  inject,
  apply,
};
