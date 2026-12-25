import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { askRepo, type ModelClient } from './agent.js';
import type { RequestLimiter } from './limits.js';
import type { RepoStore } from './repos.js';

const cloneBody = z.object({ url: z.string().url() });
const askBody = z.object({ repoId: z.string().uuid(), question: z.string().min(3).max(2000) });

export interface AppDeps {
  store: RepoStore;
  model: ModelClient;
  /** Leave out for local use. Set both on a public deployment. */
  limits?: { clone: RequestLimiter; ask: RequestLimiter };
  /** Built web UI to serve alongside the API. */
  webRoot?: string;
}

/**
 * Behind a host's proxy the client address arrives in x-forwarded-for. A caller can fake it,
 * so the per-client limit only keeps things fair; the daily cap is what bounds spending.
 */
function clientKey(c: Context): string {
  return c.req.header('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
}

export function createApp(deps: AppDeps) {
  const app = new Hono();

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'Something went wrong while answering. Please try again in a moment.' }, 502);
  });

  app.use('/api/*', bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'Request is too large' }, 413) }));

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.post('/api/repos', async (c) => {
    const parsed = cloneBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Body must be { url: string }' }, 400);
    const blocked = deps.limits?.clone.take(clientKey(c));
    if (blocked) return c.json({ error: blocked }, 429);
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
    if (!repo) return c.json({ error: 'This repo is no longer loaded. Load it again to keep asking.' }, 404);
    const blocked = deps.limits?.ask.take(clientKey(c));
    if (blocked) return c.json({ error: blocked }, 429);
    const result = await askRepo(deps.model, repo.root, parsed.data.question);
    return c.json(result);
  });

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  if (deps.webRoot) app.use('*', serveStatic({ root: deps.webRoot }));

  return app;
}
