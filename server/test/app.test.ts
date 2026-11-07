import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseGithubUrl, RepoStore } from '../src/repos.js';
import type { ModelClient } from '../src/agent.js';

const model: ModelClient = {
  async createMessage() {
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] };
  },
};

describe('parseGithubUrl', () => {
  it('accepts public GitHub repo URLs', () => {
    expect(parseGithubUrl('https://github.com/yasinislam64/collabboard')).toMatchObject({
      owner: 'yasinislam64',
      repo: 'collabboard',
      cloneUrl: 'https://github.com/yasinislam64/collabboard.git',
    });
    expect(parseGithubUrl('https://github.com/a/b.git')?.repo).toBe('b');
  });

  it('rejects anything else', () => {
    expect(parseGithubUrl('http://github.com/a/b')).toBeNull();
    expect(parseGithubUrl('https://evil.com/a/b')).toBeNull();
    expect(parseGithubUrl('https://github.com/a/b/../../c')).toBeNull();
    expect(parseGithubUrl('file:///etc')).toBeNull();
  });
});

describe('API', () => {
  const app = createApp({ store: new RepoStore(), model });

  it('validates request bodies', async () => {
    const res = await app.request('/api/repos', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown repo', async () => {
    const res = await app.request('/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repoId: crypto.randomUUID(), question: 'What does this do?' }),
    });
    expect(res.status).toBe(404);
  });
});
