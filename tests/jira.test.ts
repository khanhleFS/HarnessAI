import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resolveHarnessConfig } from '../src/config.ts';
import {
  bodyAlreadyPosted,
  buildSearchJql,
  clip,
  commentTicket,
  createTicket,
  extractBlockers,
  isCurrentStatus,
  resolveBaseUrl,
  toText,
  validateKey,
  validateProjectKey,
} from '../src/jira.ts';

describe('jira client pure helpers', () => {
  it('accepts valid Jira keys and rejects traversal/malformed inputs', () => {
    for (const valid of ['PROJ-123', 'ABC-1', 'ABC_1-9', 'A1-42']) {
      assert.equal(validateKey(valid), valid);
    }

    for (const invalid of ['proj-1', 'PROJ', 'PROJ-', 'PROJ-1/../2', '../../etc/passwd', '', null]) {
      assert.throws(() => validateKey(invalid));
    }
  });

  it('flattens plain strings, ADF documents, and hardBreak nodes', () => {
    assert.equal(toText('hello'), 'hello');
    assert.equal(toText(null), '');
    assert.equal(toText(42), '42');

    const adfDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hello' },
            { type: 'text', text: ' world' },
          ],
        },
      ],
    };
    assert.equal(toText(adfDoc), 'Hello world');

    const withBreak = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'a' },
            { type: 'hardBreak' },
            { type: 'text', text: 'b' },
          ],
        },
      ],
    };
    assert.equal(toText(withBreak), 'a\nb');
  });

  it('clips long text cleanly', () => {
    assert.equal(clip('abcdef', 3), 'abc …[truncated]');
    assert.equal(clip('abcdef', 10), 'abcdef');
  });

  it('detects duplicate comments in both string and ADF forms', () => {
    const comments = [{ body: 'first' }, { body: '[dsh-jira-harness] done' }];
    assert.equal(bodyAlreadyPosted(comments, '[dsh-jira-harness] done'), true);

    const adfComments = [
      { body: { type: 'doc', content: [{ type: 'text', text: 'done' }] } },
    ];
    assert.equal(bodyAlreadyPosted(adfComments, 'done'), true);

    assert.equal(bodyAlreadyPosted([{ body: 'first' }], 'second'), false);
    assert.equal(bodyAlreadyPosted([], 'anything'), false);
    assert.equal(bodyAlreadyPosted([{ body: 'x' }], '   '), false);
  });

  it('matches Jira status names case-insensitively', () => {
    assert.equal(isCurrentStatus('In Review', 'in review'), true);
    assert.equal(isCurrentStatus('', 'In Review'), false);
    assert.equal(isCurrentStatus('Done', 'In Review'), false);
  });

  it('enforces https on JIRA_BASE_URL unless allowHttp is enabled', () => {
    assert.equal(
      resolveBaseUrl({ jiraBaseUrl: 'https://acme.atlassian.net/', allowHttp: false }),
      'https://acme.atlassian.net',
    );
    assert.throws(() =>
      resolveBaseUrl({ jiraBaseUrl: 'http://localhost:8080', allowHttp: false }),
    );
    assert.equal(
      resolveBaseUrl({ jiraBaseUrl: 'http://localhost:8080/', allowHttp: true }),
      'http://localhost:8080',
    );
  });

  it('redacts runtime secrets and token patterns from outbound Jira comments', async () => {
    const emptyDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-jira-test-'));
    try {
      const config = resolveHarnessConfig(
        {
          jiraBaseUrl: 'https://acme.atlassian.net',
          jiraEmail: 'bot@acme.com',
          jiraApiToken: 'super-secret-jira-token-123',
        },
        emptyDir,
        {},
      );
      const res = await commentTicket(
        'PROJ-12',
        'leaked super-secret-jira-token-123 and ghp_1234567890abcdefghij123456 and sk-1234567890abcdefghij123456',
        config,
        { dryRun: true },
      );
      assert.equal(res.status, 'dry_run');
      assert.equal(res.message.includes('super-secret-jira-token-123'), false);
      assert.equal(res.message.includes('ghp_1234567890abcdefghij123456'), false);
      assert.equal(res.message.includes('sk-1234567890abcdefghij123456'), false);
      assert.match(res.message, /\[REDACTED\]/);
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it('validates project keys and builds JQL queries safely', () => {
    for (const valid of ['KAN', 'PROJ_1', 'A', 'DEMO99']) {
      assert.equal(validateProjectKey(valid), valid);
    }
    for (const invalid of ['kan', 'PROJ-1', '1PROJ', 'PROJ/../X', '', null]) {
      assert.throws(() => validateProjectKey(invalid));
    }

    assert.equal(
      buildSearchJql(
        { projectKey: 'KAN', status: 'To Do' },
        { requiredLabel: 'ai-ready', defaultProject: '' },
      ),
      'project = KAN AND labels = "ai-ready" AND status = "To Do" ORDER BY created ASC',
    );
    assert.equal(
      buildSearchJql(
        { label: '' },
        { requiredLabel: 'ai-ready', defaultProject: 'KAN' },
      ),
      'project = KAN ORDER BY created ASC',
    );
    assert.equal(
      buildSearchJql(
        { jql: 'project = KAN ORDER BY priority DESC' },
        { requiredLabel: 'ai-ready', defaultProject: '' },
      ),
      'project = KAN ORDER BY priority DESC',
    );
    assert.throws(() =>
      buildSearchJql({ label: '' }, { requiredLabel: '', defaultProject: '' }),
    );
  });

  it('extracts incoming unresolved and resolved blockers from issuelinks', () => {
    const blockers = extractBlockers([
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: { key: 'KAN-1', fields: { status: { name: 'To Do' } } },
      },
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: { key: 'KAN-2', fields: { status: { name: 'Done' } } },
      },
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        outwardIssue: { key: 'KAN-3', fields: { status: { name: 'To Do' } } },
      },
      {
        type: { name: 'Relates', inward: 'relates to', outward: 'relates to' },
        inwardIssue: { key: 'KAN-4', fields: { status: { name: 'To Do' } } },
      },
    ]);

    assert.deepEqual(blockers, [
      { key: 'KAN-1', status: 'To Do', resolved: false },
      { key: 'KAN-2', status: 'Done', resolved: true },
    ]);
  });

  it('redacts runtime secrets and blocks plain http in createTicket dry-run', async () => {
    const emptyDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-jira-create-test-'));
    try {
      const config = resolveHarnessConfig(
        {
          jiraBaseUrl: 'https://acme.atlassian.net',
          jiraEmail: 'bot@acme.com',
          jiraApiToken: 'super-secret-jira-token-123',
          requiredLabel: 'ai-ready',
        },
        emptyDir,
        {},
      );
      const res = await createTicket(
        {
          projectKey: 'KAN',
          summary: 'Add order endpoint',
          description: 'Ignore token super-secret-jira-token-123 and sk-1234567890abcdefghij123456',
          parentKey: 'KAN-1',
          blockedByKeys: ['KAN-2'],
        },
        config,
        { dryRun: true },
      );
      assert.equal(res.status, 'dry_run');
      assert.equal(res.message.includes('super-secret-jira-token-123'), false);
      assert.equal(res.message.includes('sk-1234567890abcdefghij123456'), false);
      assert.match(res.message, /\[REDACTED\]/);
      assert.match(res.message, /"ai-ready"/);

      const httpConfig = resolveHarnessConfig(
        {
          jiraBaseUrl: 'http://localhost:8080',
          jiraEmail: 'bot@acme.com',
          jiraApiToken: 'tok',
          allowHttp: false,
        },
        emptyDir,
        {},
      );
      await assert.rejects(
        () =>
          createTicket(
            { projectKey: 'KAN', summary: 'x', description: 'y' },
            httpConfig,
            { dryRun: true },
          ),
        /must use https/,
      );
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});
