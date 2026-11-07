import { Hono } from 'hono';
import { z } from 'zod';
import { askRepo, type ModelClient } from './agent.js';
import type { RepoStore } from './repos.js';

const cloneBody = z.object({ url: z.string().url() });
const askBody = z.object({ repoId: z.string().uuid(), question: z.string().min(3).max(2000) });

export function createApp(deps: { store: RepoStore; model: ModelClient }) {
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.post('/api/repos', async (c) => {
    const parsed = cloneBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Body must be { url: string }' }, 400);
    try {
      const repo = await deps.store.clone(parsed.data.url);
      return c.json({ id: repo.id, name: repo.name, clonedAt: repo.clonedAt }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post('/api/ask', async (c) => {
    const parsed = askBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Body must be { repoId, question }' }, 400);
    const repo = deps.store.get(parsed.data.repoId);
    if (!repo) return c.json({ error: 'Unknown repoId. Load the repo first.' }, 404);
    const result = await askRepo(deps.model, repo.root, parsed.data.question);
    return c.json(result);
  });

  return app;
}
