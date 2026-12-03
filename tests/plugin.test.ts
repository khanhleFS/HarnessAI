import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import CommandService from '@deepseek-ai/dsh-commands';
import SkillService from '@deepseek-ai/dsh-skill';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import ToolRegistry, { defineTool } from '@deepseek-ai/dsh-tools';
import type { CallId } from '@deepseek-ai/dsh-llm';
import dshJiraHarness from '../src/index.ts';

describe('dsh-jira-harness Cordis integration', () => {
  let ctx: Context;
  let aiRepo = '';
  let outsideRepo = '';
  let stateDir = '';

  before(async () => {
    aiRepo = mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-repo-'));
    outsideRepo = mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-outside-'));
    stateDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-locks-'));
    execFileSync('git', ['init', '-q', '-b', 'ai/PROJ-99-test'], { cwd: aiRepo });

    ctx = new Context();
    await ctx.plugin(SystemPrompt);
    await ctx.plugin(ToolRegistry);
    await ctx.plugin(SkillService);
    await ctx.plugin(CommandService);

    // Register dummy `bash`, `read`, and `write` tools so we can test `ctx.tools.guard` end-to-end
    ctx.tools.register(
      defineTool({
        name: 'bash',
        description: 'Dummy bash tool for testing monotonic guard.',
        parameters: {
          command: { type: 'string', required: true },
          cwd: { type: 'string' },
        },
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: value }],
        },
        async execute(args) {
          return `executed: ${args.command}`;
        },
      }),
    );
    ctx.tools.register(
      defineTool({
        name: 'read',
        description: 'Dummy read tool for testing monotonic guard.',
        parameters: { path: { type: 'string', required: true } },
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: value }],
        },
        async execute(args) {
          return `read: ${args.path}`;
        },
      }),
    );
    ctx.tools.register(
      defineTool({
        name: 'write',
        description: 'Dummy write tool for testing monotonic guard.',
        parameters: { path: { type: 'string', required: true } },
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: value }],
        },
        async execute(args) {
          return `wrote: ${args.path}`;
        },
      }),
    );

    await ctx.plugin(dshJiraHarness, {
      stateDir,
      branchPrefix: 'ai/',
      maxFixRounds: 3,
    });
  });

  after(() => {
    rmSync(aiRepo, { recursive: true, force: true });
    rmSync(outsideRepo, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  });

  it('registers all 8 harness tools into ctx.tools', () => {
    const names = ctx.tools.schemas().map((schema) => schema.name);
    for (const expected of [
      'jira_get',
      'jira_comment',
      'jira_transition',
      'jira_search',
      'jira_create',
      'ticket_lock',
      'verify_repo',
      'jira_preflight',
    ]) {
      assert.ok(names.includes(expected), `Missing tool: ${expected}`);
    }
  });

  it('enforces monotonic ctx.tools.guard on dangerous bash calls and allows safe calls', async () => {
    const signal = new AbortController().signal;

    const blocked = await ctx.tools.execute({
      callId: 'call-1' as CallId,
      name: 'bash',
      arguments: { command: 'git push --force origin main', cwd: aiRepo },
      signal,
    });
    assert.equal(blocked.isError, true);
    assert.match(blocked.error.message, /BLOCKED/);

    const allowed = await ctx.tools.execute({
      callId: 'call-2' as CallId,
      name: 'bash',
      arguments: { command: 'git status --short', cwd: aiRepo },
      signal,
    });
    assert.equal(allowed.isError, false);
    assert.equal(allowed.value, 'executed: git status --short');
  });

  it('executes ticket_lock tool through ToolRegistry', async () => {
    const signal = new AbortController().signal;

    const acq = await ctx.tools.execute({
      callId: 'call-lock-1' as CallId,
      name: 'ticket_lock',
      arguments: { action: 'acquire', key: 'PROJ-99' },
      signal,
    });
    assert.equal(acq.isError, false);

    const dup = await ctx.tools.execute({
      callId: 'call-lock-2' as CallId,
      name: 'ticket_lock',
      arguments: { action: 'acquire', key: 'PROJ-99' },
      signal,
    });
    assert.equal(dup.isError, true);
    assert.match(dup.error.message, /already locked/);

    const rel = await ctx.tools.execute({
      callId: 'call-lock-3' as CallId,
      name: 'ticket_lock',
      arguments: { action: 'release', key: 'PROJ-99' },
      signal,
    });
    assert.equal(rel.isError, false);
    assert.equal(rel.value, 'lock released');
  });

  it('registers workflow and user-invocable slash skills into ctx.skills', async () => {
    const summaries = await ctx.skills.list();
    const byName = new Map(summaries.map((s) => [s.name, s]));

    const workflow = byName.get('jira-ticket-workflow');
    assert.ok(workflow);
    assert.equal(workflow.invocation.modelInvocable, true);
    assert.equal(workflow.invocation.userInvocable, false);

    const ticket = byName.get('ticket');
    assert.ok(ticket);
    assert.equal(ticket.invocation.modelInvocable, false);
    assert.equal(ticket.invocation.userInvocable, true);

    const fixReview = byName.get('fix-review');
    assert.ok(fixReview);
    assert.equal(fixReview.invocation.modelInvocable, false);
    assert.equal(fixReview.invocation.userInvocable, true);

    const planPrd = byName.get('plan-prd');
    assert.ok(planPrd);
    assert.equal(planPrd.invocation.modelInvocable, false);
    assert.equal(planPrd.invocation.userInvocable, true);

    const runBacklog = byName.get('run-backlog');
    assert.ok(runBacklog);
    assert.equal(runBacklog.invocation.modelInvocable, false);
    assert.equal(runBacklog.invocation.userInvocable, true);

    const loadedTicket = await ctx.skills.get('ticket');
    assert.ok(loadedTicket?.content.includes('ticket_lock'));

    const loadedPlanPrd = await ctx.skills.get('plan-prd');
    assert.ok(loadedPlanPrd?.content.includes('jira_create'));

    const loadedRunBacklog = await ctx.skills.get('run-backlog');
    assert.ok(loadedRunBacklog?.content.includes('jira_search'));
  });

  it('guards lowercase read/write tools and scopes verify_repo to active repo', async () => {
    const signal = new AbortController().signal;

    const blockedRead = await ctx.tools.execute({
      callId: 'call-read-1' as CallId,
      name: 'read',
      arguments: { path: '.env' },
      signal,
    });
    assert.equal(blockedRead.isError, true);
    assert.match(blockedRead.error.message, /BLOCKED/);

    const allowedRead = await ctx.tools.execute({
      callId: 'call-read-2' as CallId,
      name: 'read',
      arguments: { path: '.env.example' },
      signal,
    });
    assert.equal(allowedRead.isError, false);

    const blockedWrite = await ctx.tools.execute({
      callId: 'call-write-1' as CallId,
      name: 'write',
      arguments: { path: '.github/workflows/ci.yml' },
      signal,
    });
    assert.equal(blockedWrite.isError, true);

    const allowedWrite = await ctx.tools.execute({
      callId: 'call-write-2' as CallId,
      name: 'write',
      arguments: { path: 'src/ok.ts' },
      signal,
    });
    assert.equal(allowedWrite.isError, false);

    const verifyOutside = await ctx.tools.execute({
      callId: 'call-verify-1' as CallId,
      name: 'verify_repo',
      arguments: { cwd: outsideRepo },
      signal,
    });
    assert.equal(verifyOutside.isError, false);
    assert.match(String(verifyOutside.value), /STATUS: FAIL/);
    assert.match(String(verifyOutside.value), /outside active repository root/);
  });

  it('registers /jira-auth command with recordInput: false so tokens never enter session logs', () => {
    const fakeAgent = {} as Parameters<typeof ctx.commands.find>[0];
    const jiraAuthCmd = ctx.commands.find(fakeAgent, 'jira-auth');
    assert.ok(jiraAuthCmd);
    assert.equal(jiraAuthCmd.recordInput, false);
  });
});
