import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { CallId } from '@deepseek-ai/dsh-llm';
import { createScope } from '@deepseek-ai/dsh-scope';
import SystemPrompt, { renderPrompt } from '@deepseek-ai/dsh-system-prompt';
import ToolRegistry, { defineTool } from '@deepseek-ai/dsh-tools';
import dshJiraHarness, {
  installAgentPresets,
  listBundledPresets,
  loadSkillMarkdown,
} from '../src/index.ts';
import implementerRole from '../src/roles/implementer.ts';
import specAnalystRole from '../src/roles/spec-analyst.ts';
import verifierRole from '../src/roles/verifier.ts';

function fakeAgent(id: string, cwd: string): Agent {
  return {
    id,
    session: {
      header: { cwd },
    },
  } as unknown as Agent;
}

describe('SKILL.md files and DSH Agent Presets', () => {
  let ctx: Context;
  let aiRepo = '';
  let tempPresetsDir = '';
  let analystAgent: Agent;
  let implementerAgent: Agent;
  let verifierAgent: Agent;

  before(async () => {
    aiRepo = mkdtempSync(path.join(os.tmpdir(), 'dsh-presets-repo-'));
    tempPresetsDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-presets-install-'));
    execFileSync('git', ['init', '-q', '-b', 'ai/PROJ-77-feature'], { cwd: aiRepo });

    ctx = new Context();
    await ctx.plugin(SystemPrompt, { persona: 'Default host persona.' });
    await ctx.plugin(ToolRegistry);

    for (const toolName of ['bash', 'read_file', 'write_file', 'edit_file'] as const) {
      ctx.tools.register(
        defineTool({
          name: toolName,
          description: `Mock ${toolName} tool`,
          parameters: {
            command: { type: 'string' },
            path: { type: 'string' },
            cwd: { type: 'string' },
          },
          output: {
            schema: { type: 'string' },
            render: (_args, value) => [{ type: 'text', text: value }],
          },
          async execute(args) {
            return `${toolName}:ok:${args.command ?? args.path ?? ''}`;
          },
        }),
      );
    }

    await ctx.plugin(dshJiraHarness, { branchPrefix: 'ai/' });

    analystAgent = fakeAgent('session-analyst', aiRepo);
    implementerAgent = fakeAgent('session-impl', aiRepo);
    verifierAgent = fakeAgent('session-verifier', aiRepo);

    const analystScope = createScope(ctx, analystAgent);
    await analystScope.ctx.plugin(specAnalystRole);

    const implementerScope = createScope(ctx, implementerAgent);
    await implementerScope.ctx.plugin(implementerRole);

    const verifierScope = createScope(ctx, verifierAgent);
    await verifierScope.ctx.plugin(verifierRole);
  });

  after(() => {
    rmSync(aiRepo, { recursive: true, force: true });
    rmSync(tempPresetsDir, { recursive: true, force: true });
  });

  it('loads all 3 SKILL.md files from disk with frontmatter policies', () => {
    const workflow = loadSkillMarkdown('jira-ticket-workflow');
    assert.ok(existsSync(workflow.filePath));
    assert.equal(workflow.invocation.modelInvocable, true);
    assert.equal(workflow.invocation.userInvocable, false);

    const ticket = loadSkillMarkdown('ticket');
    assert.ok(existsSync(ticket.filePath));
    assert.equal(ticket.invocation.modelInvocable, false);
    assert.equal(ticket.invocation.userInvocable, true);

    const fixReview = loadSkillMarkdown('fix-review');
    assert.ok(existsSync(fixReview.filePath));
    assert.equal(fixReview.invocation.modelInvocable, false);
    assert.equal(fixReview.invocation.userInvocable, true);
  });

  it('lists and installs all 3 bundled Agent Presets (preset.yml, agent.cordis.yml, ROLE.md)', () => {
    const presets = listBundledPresets();
    assert.equal(presets.length, 3);

    const installed = installAgentPresets({ targetPresetsDir: tempPresetsDir });
    assert.deepEqual(installed.installed, [
      'jira-spec-analyst',
      'jira-implementer',
      'jira-verifier',
    ]);

    for (const id of installed.installed) {
      assert.ok(existsSync(path.join(tempPresetsDir, id, 'preset.yml')));
      assert.ok(existsSync(path.join(tempPresetsDir, id, 'agent.cordis.yml')));
      assert.ok(existsSync(path.join(tempPresetsDir, id, 'ROLE.md')));
    }
  });

  it('shadows deployment:persona per preset scope from ROLE.md without affecting global prompt', async () => {
    const globalPrompt = renderPrompt(await ctx.systemPrompt.assemble());
    assert.match(globalPrompt, /Default host persona\./);

    const analystPrompt = renderPrompt(await ctx.systemPrompt.assemble({ scope: analystAgent }));
    assert.match(analystPrompt, /Jira Spec Analyst/);
    assert.doesNotMatch(analystPrompt, /Default host persona\./);

    const verifierPrompt = renderPrompt(await ctx.systemPrompt.assemble({ scope: verifierAgent }));
    assert.match(verifierPrompt, /Jira Verifier/);
  });

  it('enforces scoped ctx.tools.restrict visibility for each preset', () => {
    const analystTools = ctx.tools.schemas(analystAgent).map((s) => s.name);
    assert.ok(analystTools.includes('read_file'));
    assert.ok(analystTools.includes('bash'));
    assert.ok(analystTools.includes('jira_get'));
    assert.ok(!analystTools.includes('write_file'));
    assert.ok(!analystTools.includes('edit_file'));
    assert.ok(!analystTools.includes('jira_comment'));
    assert.ok(!analystTools.includes('ticket_lock'));
    assert.ok(!analystTools.includes('verify_repo'));

    const implementerTools = ctx.tools.schemas(implementerAgent).map((s) => s.name);
    assert.ok(implementerTools.includes('write_file'));
    assert.ok(implementerTools.includes('edit_file'));
    assert.ok(!implementerTools.includes('jira_comment'));
    assert.ok(!implementerTools.includes('jira_transition'));
    assert.ok(!implementerTools.includes('ticket_lock'));

    const verifierTools = ctx.tools.schemas(verifierAgent).map((s) => s.name);
    assert.ok(verifierTools.includes('verify_repo'));
    assert.ok(verifierTools.includes('read_file'));
    assert.ok(!verifierTools.includes('write_file'));
    assert.ok(!verifierTools.includes('edit_file'));
    assert.ok(!verifierTools.includes('jira_comment'));
  });

  it('enforces scoped monotonic ctx.tools.guard per role on bash and file tools', async () => {
    const signal = new AbortController().signal;

    // 1. spec-analyst cannot redirect output to files or commit via bash, but can run read-only git
    const analystWriteBash = await ctx.tools.execute({
      callId: 'c-1' as CallId,
      name: 'bash',
      arguments: { command: 'echo hacked > src/app.ts', cwd: aiRepo },
      agent: analystAgent,
      signal,
    });
    assert.equal(analystWriteBash.isError, true);
    assert.match(analystWriteBash.error.message, /spec-analyst/);

    const analystReadBash = await ctx.tools.execute({
      callId: 'c-2' as CallId,
      name: 'bash',
      arguments: { command: 'git status --short 2>/dev/null', cwd: aiRepo },
      agent: analystAgent,
      signal,
    });
    assert.equal(analystReadBash.isError, false);

    // 2. implementer CAN edit source files, but CANNOT git commit or git push
    const implWrite = await ctx.tools.execute({
      callId: 'c-3' as CallId,
      name: 'write_file',
      arguments: { path: 'src/feature.ts' },
      agent: implementerAgent,
      signal,
    });
    assert.equal(implWrite.isError, false);

    const implCommit = await ctx.tools.execute({
      callId: 'c-4' as CallId,
      name: 'bash',
      arguments: { command: 'git commit -m "[PROJ-77] wip"', cwd: aiRepo },
      agent: implementerAgent,
      signal,
    });
    assert.equal(implCommit.isError, true);
    assert.match(implCommit.error.message, /implementer/);

    // 3. verifier CANNOT run sed -i or write_file, but CAN run git diff
    const verifierMutate = await ctx.tools.execute({
      callId: 'c-5' as CallId,
      name: 'bash',
      arguments: { command: 'sed -i s/a/b/ src/feature.ts', cwd: aiRepo },
      agent: verifierAgent,
      signal,
    });
    assert.equal(verifierMutate.isError, true);
    assert.match(verifierMutate.error.message, /verifier/);

    const verifierDiff = await ctx.tools.execute({
      callId: 'c-6' as CallId,
      name: 'bash',
      arguments: { command: 'git diff --stat', cwd: aiRepo },
      agent: verifierAgent,
      signal,
    });
    assert.equal(verifierDiff.isError, false);

    // 4. Unscoped orchestrator CAN still git commit on ai/* branch
    const orchestratorCommit = await ctx.tools.execute({
      callId: 'c-7' as CallId,
      name: 'bash',
      arguments: { command: 'git commit -m "[PROJ-77] done"', cwd: aiRepo },
      signal,
    });
    assert.equal(orchestratorCommit.isError, false);
  });
});
