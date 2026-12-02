import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  bodyAlreadyPosted,
  clip,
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
});
