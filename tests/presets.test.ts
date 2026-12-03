import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import type { CallId } from '@deepseek-ai/dsh-llm';
import { createScope } from '@deepseek-ai/dsh-scope';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import type { ToolExecution } from '@deepseek-ai/dsh-tools';
import ToolRegistry, { defineTool } from '@deepseek-ai/dsh-tools';
import { BUNDLED_PRESET_IDS, installAgentPresets, listBundledPresets } from '../src/presets.ts';
import implementerRole, { IMPLEMENTER_ROLE } from '../src/roles/implementer.ts';
import prdPlannerRole, { PRD_PLANNER_ROLE } from '../src/roles/prd-planner.ts';
import {
  checkRoleBashCommand,
  createRoleGuard,
  loadRoleMarkdown,
} from '../src/roles/shared.ts';
import specAnalystRole, { SPEC_ANALYST_ROLE } from '../src/roles/spec-analyst.ts';
import verifierRole, { VERIFIER_ROLE } from '../src/roles/verifier.ts';

function createRoleTestContext(): Context {
  const ctx = new Context();
  return ctx;
}

async function setupRoleContext(
  rolePlugin: typeof prdPlannerRole | typeof specAnalystRole | typeof implementerRole | typeof verifierRole,
): Promise<{ tools: ToolRegistry; agent: object }> {
  const ctx = createRoleTestContext();
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(ToolRegistry);

  const registerDummy = (name: string, argName?: string) => {
    ctx.tools.register(
      defineTool({
        name,
        description: `Dummy ${name} tool`,
        parameters: argName ? { [argName]: { type: 'string' } } : {},
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: String(value) }],
        },
        async execute(args: Record<string, unknown>) {
          return `ok:${name}:${argName ? String(args[argName] ?? '') : ''}`;
        },
      }),
    );
  };

  registerDummy('bash', 'command');
  registerDummy('read', 'path');
  registerDummy('write', 'path');
  registerDummy('edit', 'path');
  registerDummy('write_file', 'path');
  registerDummy('jira_get', 'key');
  registerDummy('jira_search', 'jql');
  registerDummy('jira_create', 'summary');
  registerDummy('jira_comment', 'key');
  registerDummy('jira_transition', 'key');
  registerDummy('ticket_lock', 'key');
  registerDummy('verify_repo', 'cwd');

  const agent = { role: rolePlugin.name };
  const agentScope = createScope(ctx, agent);
  await agentScope.ctx.plugin(rolePlugin);
  return { tools: ctx.tools, agent };
}

describe('dsh-jira-harness bundled presets & installer', () => {
  it('lists all 4 bundled presets with existing files and non-empty ROLE.md', () => {
    const presets = listBundledPresets();
    assert.deepEqual(
      presets.map((p) => p.id),
      [...BUNDLED_PRESET_IDS],
    );

    for (const preset of presets) {
      assert.ok(preset.name.length > 0, `Missing name for ${preset.id}`);
      assert.ok(preset.description.length > 0, `Missing description for ${preset.id}`);
      assert.equal(existsSync(preset.presetYmlPath), true, `Missing ${preset.presetYmlPath}`);
      assert.equal(existsSync(preset.cordisYmlPath), true, `Missing ${preset.cordisYmlPath}`);
      assert.equal(existsSync(preset.roleMdPath), true, `Missing ${preset.roleMdPath}`);
      assert.ok(loadRoleMarkdown(preset.id).length > 0, `Empty ROLE.md for ${preset.id}`);
    }
  });

  it('installs all 4 presets into <dshHome>/.agent-presets/', () => {
    const tempHome = mkdtempSync(path.join(os.tmpdir(), 'dsh-presets-test-'));
    try {
      const result = installAgentPresets({ dshHome: tempHome });
      assert.deepEqual(result.installed, [...BUNDLED_PRESET_IDS]);
      for (const id of BUNDLED_PRESET_IDS) {
        const destDir = path.join(tempHome, '.agent-presets', id);
        assert.equal(existsSync(path.join(destDir, 'preset.yml')), true);
        assert.equal(existsSync(path.join(destDir, 'agent.cordis.yml')), true);
        assert.equal(existsSync(path.join(destDir, 'ROLE.md')), true);
      }
    } finally {
      rmSync(tempHome, { recursive: true, force: true });
    }
  });
});

describe('dsh-jira-harness role guards (unit)', () => {
  it('checkRoleBashCommand enforces read-only boundaries on prd-planner, spec-analyst, and verifier', () => {
    for (const role of ['prd-planner', 'spec-analyst', 'verifier'] as const) {
      for (const blocked of [
        'git commit -m "wip"',
        'git -C /tmp/repo commit -m "wip"',
        'git checkout -b ai/DEMO-1',
        'git add .',
        'rm -rf tmp',
        'touch foo.txt',
        "sed -i 's/a/b/' file.ts",
        'echo hi > out.txt',
        'gh pr create --title x',
        'gh pr merge 12',
        'gh pr close 12',
      ]) {
        const reason = checkRoleBashCommand(role, blocked);
        assert.ok(reason, `Expected ${role} to block: ${blocked}`);
      }

      for (const allowed of [
        'git status --short',
        'git diff',
        'git -C /tmp/repo log -n 5',
        'echo ok >/dev/null 2>&1',
      ]) {
        assert.equal(checkRoleBashCommand(role, allowed), undefined, `Expected ${role} to allow: ${allowed}`);
      }
    }
  });

  it('checkRoleBashCommand prevents implementer from committing, pushing, branching, or PR ops', () => {
    for (const blocked of [
      'git commit -m "feat"',
      'git -C /tmp/repo commit -m "feat"',
      'git push -u origin HEAD',
      'git -C /tmp/repo push origin HEAD',
      'git checkout -b ai/new',
      'git switch -c ai/new',
      'gh pr create --draft',
      'gh pr merge 5',
      'gh pr close 5',
    ]) {
      const reason = checkRoleBashCommand('implementer', blocked);
      assert.ok(reason, `Expected implementer to block: ${blocked}`);
    }

    for (const allowed of [
      'git status --short',
      'git diff',
      'git add src/index.ts',
      'npm test',
    ]) {
      assert.equal(checkRoleBashCommand('implementer', allowed), undefined, `Expected implementer to allow: ${allowed}`);
    }
  });

  it('createRoleGuard blocks denied tools per role including lowercase write/edit', () => {
    const exec = (name: string): ToolExecution => ({
      callId: `c-${name}` as CallId,
      rootCallId: `c-${name}` as CallId,
      name,
      arguments: {},
      signal: new AbortController().signal,
      token: undefined as never,
    });

    const prdGuard = createRoleGuard(PRD_PLANNER_ROLE);
    for (const tool of ['write', 'edit', 'write_file', 'edit_file', 'jira_create', 'jira_comment', 'jira_transition', 'ticket_lock', 'verify_repo']) {
      assert.match(prdGuard(exec(tool)) ?? '', /BLOCKED/);
    }
    assert.equal(prdGuard(exec('read')), undefined);
    assert.equal(prdGuard(exec('jira_get')), undefined);
    assert.equal(prdGuard(exec('jira_search')), undefined);

    const specGuard = createRoleGuard(SPEC_ANALYST_ROLE);
    for (const tool of ['write', 'edit', 'write_file', 'edit_file', 'jira_create', 'jira_comment', 'jira_transition', 'ticket_lock', 'verify_repo']) {
      assert.match(specGuard(exec(tool)) ?? '', /BLOCKED/);
    }
    assert.equal(specGuard(exec('read')), undefined);
    assert.equal(specGuard(exec('jira_get')), undefined);
    assert.equal(specGuard(exec('jira_search')), undefined);

    const verifierGuard = createRoleGuard(VERIFIER_ROLE);
    for (const tool of ['write', 'edit', 'write_file', 'edit_file', 'jira_create', 'jira_comment', 'jira_transition', 'ticket_lock']) {
      assert.match(verifierGuard(exec(tool)) ?? '', /BLOCKED/);
    }
    assert.equal(verifierGuard(exec('verify_repo')), undefined);
    assert.equal(verifierGuard(exec('read')), undefined);
    assert.equal(verifierGuard(exec('jira_get')), undefined);

    const implGuard = createRoleGuard(IMPLEMENTER_ROLE);
    for (const tool of ['jira_create', 'jira_comment', 'jira_transition', 'ticket_lock']) {
      assert.match(implGuard(exec(tool)) ?? '', /BLOCKED/);
    }
    for (const tool of ['write', 'edit', 'write_file', 'edit_file', 'verify_repo']) {
      assert.equal(implGuard(exec(tool)), undefined);
    }

    const pwshExec = (command: string): ToolExecution => ({
      callId: 'c-pwsh' as CallId,
      rootCallId: 'c-pwsh' as CallId,
      name: 'pwsh',
      arguments: { command },
      signal: new AbortController().signal,
      token: undefined as never,
    });
    assert.match(prdGuard(pwshExec('git commit -m x')) ?? '', /BLOCKED/);
    assert.match(specGuard(pwshExec('git commit -m x')) ?? '', /BLOCKED/);
    assert.match(verifierGuard(pwshExec('git commit -m x')) ?? '', /BLOCKED/);
    assert.match(implGuard(pwshExec('git commit -m x')) ?? '', /BLOCKED/);
    assert.equal(prdGuard(pwshExec('git status')), undefined);
    assert.equal(specGuard(pwshExec('git status')), undefined);
    assert.equal(verifierGuard(pwshExec('git status')), undefined);
    assert.equal(implGuard(pwshExec('git status')), undefined);
  });
});

describe('dsh-jira-harness role plugins (Cordis runtime)', () => {
  it('jira-prd-planner enforces read-only tools and blocks jira_create & git commit in Cordis', async () => {
    const { tools, agent } = await setupRoleContext(prdPlannerRole);
    const signal = new AbortController().signal;

    for (const denied of ['write', 'edit', 'write_file', 'jira_create', 'jira_comment', 'jira_transition', 'ticket_lock', 'verify_repo']) {
      const res = await tools.execute({
        callId: `prd-deny-${denied}` as CallId,
        name: denied,
        arguments: { path: 'a.ts', key: 'DEMO-1', summary: 'x', cwd: '.' },
        signal,
        agent: agent as never,
      });
      assert.equal(res.isError, true, `Expected prd-planner to block ${denied}`);
    }

    const bashBlocked = await tools.execute({
      callId: 'prd-bash-deny' as CallId,
      name: 'bash',
      arguments: { command: 'git -C repo commit -m x' },
      signal,
      agent: agent as never,
    });
    assert.equal(bashBlocked.isError, true);

    for (const allowed of [
      { name: 'read', arguments: { path: 'README.md' } },
      { name: 'jira_get', arguments: { key: 'DEMO-1' } },
      { name: 'jira_search', arguments: { jql: 'project = DEMO' } },
    ]) {
      const res = await tools.execute({
        callId: `prd-ok-${allowed.name}` as CallId,
        name: allowed.name,
        arguments: allowed.arguments,
        signal,
        agent: agent as never,
      });
      assert.equal(res.isError, false, `Expected prd-planner to allow ${allowed.name}`);
    }
  });
  it('jira-spec-analyst enforces read-only tools and blocks git -C commit in Cordis', async () => {
    const { tools, agent } = await setupRoleContext(specAnalystRole);
    const signal = new AbortController().signal;

    for (const denied of ['write', 'edit', 'write_file', 'jira_comment', 'jira_transition', 'ticket_lock', 'verify_repo']) {
      const res = await tools.execute({
        callId: `spec-deny-${denied}` as CallId,
        name: denied,
        arguments: { path: 'a.ts', key: 'DEMO-1', cwd: '.' },
        signal,
        agent: agent as never,
      });
      assert.equal(res.isError, true, `Expected spec-analyst to block ${denied}`);
    }

    const bashBlocked = await tools.execute({
      callId: 'spec-bash-deny' as CallId,
      name: 'bash',
      arguments: { command: 'git -C repo commit -m x' },
      signal,
      agent: agent as never,
    });
    assert.equal(bashBlocked.isError, true);

    const readOk = await tools.execute({
      callId: 'spec-read' as CallId,
      name: 'read',
      arguments: { path: 'README.md' },
      signal,
      agent: agent as never,
    });
    assert.equal(readOk.isError, false);

    const jiraGetOk = await tools.execute({
      callId: 'spec-jira' as CallId,
      name: 'jira_get',
      arguments: { key: 'DEMO-1' },
      signal,
      agent: agent as never,
    });
    assert.equal(jiraGetOk.isError, false);
  });

  it('jira-verifier enforces read-only file tools while allowing verify_repo in Cordis', async () => {
    const { tools, agent } = await setupRoleContext(verifierRole);
    const signal = new AbortController().signal;

    for (const denied of ['write', 'edit', 'write_file', 'jira_comment', 'jira_transition', 'ticket_lock']) {
      const res = await tools.execute({
        callId: `ver-deny-${denied}` as CallId,
        name: denied,
        arguments: { path: 'a.ts', key: 'DEMO-1' },
        signal,
        agent: agent as never,
      });
      assert.equal(res.isError, true, `Expected verifier to block ${denied}`);
    }

    const bashBlocked = await tools.execute({
      callId: 'ver-bash-deny' as CallId,
      name: 'bash',
      arguments: { command: 'git -C repo commit -m x' },
      signal,
      agent: agent as never,
    });
    assert.equal(bashBlocked.isError, true);

    for (const allowed of [
      { name: 'read', arguments: { path: 'README.md' } },
      { name: 'jira_get', arguments: { key: 'DEMO-1' } },
      { name: 'verify_repo', arguments: { cwd: '.' } },
    ]) {
      const res = await tools.execute({
        callId: `ver-ok-${allowed.name}` as CallId,
        name: allowed.name,
        arguments: allowed.arguments,
        signal,
        agent: agent as never,
      });
      assert.equal(res.isError, false, `Expected verifier to allow ${allowed.name}`);
    }
  });

  it('jira-implementer allows write/edit/verify_repo while blocking orchestrator tools & git commit/push in Cordis', async () => {
    const { tools, agent } = await setupRoleContext(implementerRole);
    const signal = new AbortController().signal;

    for (const denied of ['jira_comment', 'jira_transition', 'ticket_lock']) {
      const res = await tools.execute({
        callId: `impl-deny-${denied}` as CallId,
        name: denied,
        arguments: { key: 'DEMO-1' },
        signal,
        agent: agent as never,
      });
      assert.equal(res.isError, true, `Expected implementer to block ${denied}`);
    }

    const bashBlocked = await tools.execute({
      callId: 'impl-bash-deny' as CallId,
      name: 'bash',
      arguments: { command: 'git -C repo commit -m x' },
      signal,
      agent: agent as never,
    });
    assert.equal(bashBlocked.isError, true);

    for (const allowed of [
      { name: 'write', arguments: { path: 'src/a.ts' } },
      { name: 'edit', arguments: { path: 'src/a.ts' } },
      { name: 'verify_repo', arguments: { cwd: '.' } },
    ]) {
      const res = await tools.execute({
        callId: `impl-ok-${allowed.name}` as CallId,
        name: allowed.name,
        arguments: allowed.arguments,
        signal,
        agent: agent as never,
      });
      assert.equal(res.isError, false, `Expected implementer to allow ${allowed.name}`);
    }
  });
});
