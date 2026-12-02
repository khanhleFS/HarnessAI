import type { Context } from '@deepseek-ai/cordis';
import {
  mountHarnessRole,
  ORCHESTRATOR_ONLY_TOOLS,
   type RoleSpec,
  WRITE_FILE_TOOLS,
} from './shared.ts';

export const SPEC_ANALYST_ROLE: RoleSpec = {
  role: 'spec-analyst',
  presetId: 'jira-spec-analyst',
  deniedTools: [...WRITE_FILE_TOOLS, ...ORCHESTRATOR_ONLY_TOOLS, 'verify_repo'],
};

export const name = 'dsh-jira-harness:role:spec-analyst';
export const inject = ['tools', 'systemPrompt'];

export function apply(ctx: Context): void {
  mountHarnessRole(ctx, SPEC_ANALYST_ROLE);
}

export default {
  name,
  inject,
  apply,
};
