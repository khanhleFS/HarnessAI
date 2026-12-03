import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-system-prompt';
import type { ToolExecution, ToolGuard } from '@deepseek-ai/dsh-tools';
import { tokenizeShell } from '../guard.ts';

const PERSONA_SECTION = 'deployment:persona';
const PERSONA_ORDER = 0;

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const AGENT_PRESETS_ROOT = path.join(PACKAGE_ROOT, 'agent-presets');

export type HarnessRoleKind = 'prd-planner' | 'spec-analyst' | 'implementer' | 'verifier';

export type PresetId =
  | 'jira-prd-planner'
  | 'jira-spec-analyst'
  | 'jira-implementer'
  | 'jira-verifier';

export interface RoleSpec {
  readonly role: HarnessRoleKind;
  readonly presetId: PresetId;
  readonly deniedTools: readonly string[];
}

export const WRITE_FILE_TOOLS = [
  'write',
  'edit',
  'write_file',
  'edit_file',
  'multi_edit',
  'str_replace_editor',
  'apply_patch',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
] as const;

export const ORCHESTRATOR_ONLY_TOOLS = [
  'jira_comment',
  'jira_transition',
  'jira_create',
  'ticket_lock',
] as const;

const SHELL_TOOL_NAMES = new Set([
  'bash',
  'Bash',
  'pwsh',
  'powershell',
  'PowerShell',
  'shell',
  'sh',
  'exec',
  'exec_command',
  'run_command',
  'terminal',
]);

const READONLY_BLOCKED_GIT_SUBCOMMANDS = new Set([
  'add',
  'am',
  'apply',
  'checkout',
  'cherry-pick',
  'clean',
  'commit',
  'merge',
  'pull',
  'push',
  'rebase',
  'reset',
  'restore',
  'revert',
  'rm',
  'stash',
  'switch',
  'tag',
]);

const IMPLEMENTER_BLOCKED_GIT_SUBCOMMANDS = new Set([
  'commit',
  'merge',
  'push',
  'rebase',
]);

const MUTATING_SHELL_VERBS = new Set([
  'chmod',
  'chown',
  'cp',
  'dd',
  'install',
  'ln',
  'mkdir',
  'mv',
  'rm',
  'rmdir',
  'tee',
  'touch',
  'truncate',
]);

export function loadRoleMarkdown(presetId: PresetId, presetsRoot: string = AGENT_PRESETS_ROOT): string {
  const roleFile = path.join(presetsRoot, presetId, 'ROLE.md');
  return readFileSync(roleFile, 'utf8').trim();
}

function stripDevNullRedirects(command: string): string {
  return command.replace(/[012]?>+\s*\/dev\/null\b/g, '').replace(/[012]?>&\d+/g, '');
}

function cleanToken(token: string): string {
  return token.trim().replace(/^[\$\("'']+/, '').replace(/^`+/, '').replace(/[\)"'`;]+$/, '');
}

function baseName(raw: string): string {
  const normalized = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

const GIT_VALUE_FLAGS = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
]);

function extractGitSubcommand(tokens: string[]): string | undefined {
  let i = 1;
  while (i < tokens.length) {
    const tok = cleanToken(tokens[i]!);
    if (!tok) {
      i += 1;
      continue;
    }
    if (GIT_VALUE_FLAGS.has(tok)) {
      i += 2;
      continue;
    }
    if (tok.startsWith('-')) {
      i += 1;
      continue;
    }
    return tok;
  }
  return undefined;
}

/**
 * Role-specific shell command check enforcing read-only / non-committing boundaries.
 */
export function checkRoleBashCommand(role: HarnessRoleKind, command: string): string | undefined {
  const segments = command
    .split(/&&|\|\||;|\n|\|/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const tokens = tokenizeShell(segment);
    if (tokens.length === 0) {
      continue;
    }
    const first = baseName(cleanToken(tokens[0]!));

    if (first === 'git') {
      const sub = extractGitSubcommand(tokens);
      if (role === 'prd-planner' || role === 'spec-analyst' || role === 'verifier') {
        if (sub && READONLY_BLOCKED_GIT_SUBCOMMANDS.has(sub)) {
          return `role '${role}' is read-only and cannot run 'git ${sub}'.`;
        }
        if (sub === 'branch' && tokens.some((t) => /^-[dDmMcC]$/.test(cleanToken(t)))) {
          return `role '${role}' is read-only and cannot mutate git branches.`;
        }
      } else if (role === 'implementer') {
        if (sub && IMPLEMENTER_BLOCKED_GIT_SUBCOMMANDS.has(sub)) {
          return `role 'implementer' cannot run 'git ${sub}' (commit/push is reserved for the orchestrator).`;
        }
        if (
          (sub === 'checkout' && tokens.some((t) => cleanToken(t) === '-b' || cleanToken(t) === '-B')) ||
          (sub === 'switch' && tokens.some((t) => cleanToken(t) === '-c' || cleanToken(t) === '-C'))
        ) {
          return `role 'implementer' cannot create new branches; stay on the assigned ai/* branch.`;
        }
      }
    }

    if (first === 'gh') {
      const rest = tokens.slice(1).map(cleanToken);
      if (
        rest[0] === 'pr' &&
        (rest[1] === 'create' ||
          rest[1] === 'edit' ||
          rest[1] === 'comment' ||
          rest[1] === 'ready' ||
          rest[1] === 'merge' ||
          rest[1] === 'close')
      ) {
        return `role '${role}' cannot run 'gh pr ${rest[1]}' (PR operations belong to the orchestrator).`;
      }
    }

    if (role === 'prd-planner' || role === 'spec-analyst' || role === 'verifier') {
      if (MUTATING_SHELL_VERBS.has(first)) {
        return `role '${role}' is read-only and cannot run mutating command '${first}'.`;
      }
      if (
        first === 'sed' &&
        tokens.slice(1).some((t) => cleanToken(t) === '--in-place' || /^-[a-zA-Z]*i/.test(cleanToken(t)))
      ) {
        return `role '${role}' is read-only and cannot run 'sed -i'.`;
      }
    }
  }

  if (role === 'prd-planner' || role === 'spec-analyst' || role === 'verifier') {
    const withoutDevNull = stripDevNullRedirects(command);
    if (/(^|[^<>])>>?\s*\S/.test(withoutDevNull)) {
      return `role '${role}' is read-only and cannot redirect output to files.`;
    }
  }

  return undefined;
}

export function createRoleGuard(spec: RoleSpec): ToolGuard {
  const deniedSet = new Set(spec.deniedTools);

  return (exec: Readonly<ToolExecution>): string | undefined => {
    if (deniedSet.has(exec.name)) {
      return `[dsh-jira-harness:${spec.role}] BLOCKED: tool '${exec.name}' is not permitted for role '${spec.role}'.`;
    }
    if (SHELL_TOOL_NAMES.has(exec.name)) {
      const args =
        exec.arguments && typeof exec.arguments === 'object'
          ? (exec.arguments as Record<string, unknown>)
          : {};
      const cmd =
        (typeof args.command === 'string' && args.command) ||
        (typeof args.cmd === 'string' && args.cmd) ||
        (typeof args.script === 'string' && args.script) ||
        '';
      if (cmd) {
        const reason = checkRoleBashCommand(spec.role, cmd);
        if (reason) {
          return `[dsh-jira-harness:${spec.role}] BLOCKED: ${reason}`;
        }
      }
    }
    return undefined;
  };
}

/**
 * Mount a role's persona, scoped `ctx.tools.restrict`, and monotonic `ctx.tools.guard`
 * into an agent/preset Cordis scope (`createScope` / `agent.ctx`).
 */
export function mountHarnessRole(ctx: Context, spec: RoleSpec): void {
  ctx.effect(() => {
    const disposers: Array<() => void> = [];

    // 1. Shadow deployment:persona with this role's dedicated ROLE.md instructions
    disposers.push(
      ctx.systemPrompt.section({
        name: PERSONA_SECTION,
        order: PERSONA_ORDER,
        text: loadRoleMarkdown(spec.presetId),
      }),
    );

    // 2. Dynamically restrict inherited forbidden tools whenever global tools change
    let activeRestrictDispose: (() => void) | undefined;
    let activeKey = '';

    const syncRestriction = () => {
      const presentToDeny = spec.deniedTools
        .filter((toolName) => ctx.tools.get(toolName) !== undefined)
        .sort();
      const nextKey = presentToDeny.join(',');
      if (nextKey === activeKey) {
        return;
      }
      activeRestrictDispose?.();
      activeRestrictDispose = undefined;
      activeKey = nextKey;
      if (presentToDeny.length > 0) {
        activeRestrictDispose = ctx.tools.restrict({ deny: presentToDeny });
      }
    };

    syncRestriction();
    disposers.push(ctx.on('tools/change', syncRestriction));
    disposers.push(() => {
      activeRestrictDispose?.();
      activeRestrictDispose = undefined;
    });

    // 3. Monotonic scoped tool guard (enforces both tool denials and bash subcommand boundaries)
    disposers.push(ctx.tools.guard(createRoleGuard(spec)));

    return () => {
      for (const dispose of disposers.reverse()) {
        dispose();
      }
    };
  }, `dsh-jira-harness:role:${spec.role}`);
}
