import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelClient } from '../src/agent.js';
import { createApp } from '../src/app.js';
import { RequestLimiter } from '../src/limits.js';
import type { RepoStore } from '../src/repos.js';
import { runTool } from '../src/tools.js';

const HOUR = 3_600_000;

describe('RequestLimiter', () => {
  it('limits each client by a sliding hour', () => {
    let now = Date.UTC(2026, 0, 1);
    const limiter = new RequestLimiter({ perClientPerHour: 2, perDay: 100, now: () => now });
    expect(limiter.take('a')).toBeNull();
    expect(limiter.take('a')).toBeNull();
    expect(limiter.take('a')).toMatch(/per hour/);
    expect(limiter.take('b')).toBeNull();
    now += HOUR;
    expect(limiter.take('a')).toBeNull();
  });

  it('caps everyone together per day and resets the next day', () => {
    let now = Date.UTC(2026, 0, 1);
    const limiter = new RequestLimiter({ perClientPerHour: 100, perDay: 2, now: () => now });
    limiter.take('a');
    limiter.take('b');
    expect(limiter.take('c')).toMatch(/today/);
    now += 24 * HOUR;
    expect(limiter.take('c')).toBeNull();
  });
});

describe('public deployment', () => {
  let dir: string;
  let repo: string;
  let web: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'repopilot-test-'));
    repo = path.join(dir, 'repo');
    web = path.join(dir, 'web');
    await mkdir(repo);
    await mkdir(web);
    await mkdir(path.join(dir, 'outside'));
    await writeFile(path.join(dir, 'outside', 'secret.txt'), 'TOP-SECRET');
    await writeFile(path.join(web, 'index.html'), '<h1>RepoPilot</h1>');
    await writeFile(path.join(repo, 'min.js'), 'x'.repeat(50_000));
    // Junctions work without admin rights on Windows.
    await symlink(path.join(dir, 'outside'), path.join(repo, 'link'), 'junction');
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const makeApp = (model: ModelClient, perDay = 1) =>
    createApp({
      store: { get: () => ({ root: repo }) } as unknown as RepoStore,
      model,
      webRoot: web,
      limits: {
        ask: new RequestLimiter({ perClientPerHour: 10, perDay }),
        clone: new RequestLimiter({ perClientPerHour: 10, perDay }),
      },
    });
  const ask = (app: ReturnType<typeof makeApp>) =>
    app.request('/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repoId: crypto.randomUUID(), question: 'What does this do?' }),
    });

  it('stops calling the model once the daily cap is reached', async () => {
    let calls = 0;
    const app = makeApp({
      async createMessage() {
        calls++;
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] };
      },
    });
    expect((await ask(app)).status).toBe(200);
    expect((await ask(app)).status).toBe(429);
    expect(calls).toBe(1);
  });

  it('hides model errors from the client', async () => {
    const app = makeApp({
      async createMessage() {
        throw new Error('internal detail');
      },
    });
    const res = await ask(app);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('internal detail');
  });

  it('serves the web UI next to the API', async () => {
    const app = makeApp({ createMessage: async () => ({ stop_reason: 'end_turn', content: [] }) });
    expect(await (await app.request('/')).text()).toContain('RepoPilot');
    expect((await app.request('/api/nope')).status).toBe(404);
  });

  it('refuses to follow symlinks out of the repo', async () => {
    expect(await runTool(repo, 'read_file', { path: 'link/secret.txt' })).toMatch(/outside the repository/);
    expect(await runTool(repo, 'list_files', { dir: 'link' })).toMatch(/outside the repository/);
    expect(await runTool(repo, 'search_code', { query: 'secret', dir: 'link' })).toMatch(/outside the repository/);
  });

  it('cuts very long lines so one file cannot flood the context', async () => {
    expect((await runTool(repo, 'read_file', { path: 'min.js' })).length).toBeLessThan(1_000);
  });
});
