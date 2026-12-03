import type { Context } from '@deepseek-ai/cordis';
import {
  mountHarnessRole,
  ORCHESTRATOR_ONLY_TOOLS,
  type RoleSpec,
  WRITE_FILE_TOOLS,
} from './shared.ts';

export const PRD_PLANNER_ROLE: RoleSpec = {
  role: 'prd-planner',
  presetId: 'jira-prd-planner',
  deniedTools: [...WRITE_FILE_TOOLS, ...ORCHESTRATOR_ONLY_TOOLS, 'verify_repo'],
};

export const name = 'dsh-jira-harness:role:prd-planner';
export const inject = ['tools', 'systemPrompt'];

export function apply(ctx: Context): void {
  mountHarnessRole(ctx, PRD_PLANNER_ROLE);
}

export default {
  name,
  inject,
  apply,
};

