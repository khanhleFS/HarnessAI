import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveHarnessConfig } from '../src/config.ts';
import {
  bodyAlreadyPosted,
  clip,
  commentTicket,
  isCurrentStatus,
  resolveBaseUrl,
  toText,
  validateKey,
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
    const config = resolveHarnessConfig(
      {
        jiraBaseUrl: 'https://acme.atlassian.net',
        jiraEmail: 'bot@acme.com',
        jiraApiToken: 'super-secret-jira-token-123',
      },
      process.cwd(),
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
  });
});
