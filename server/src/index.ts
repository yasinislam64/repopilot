import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import type { ModelClient, ModelResponse } from './agent.js';
import { RequestLimiter } from './limits.js';
import { RepoStore } from './repos.js';

if (!process.env.ANTHROPIC_API_KEY) {
  console.error('Missing ANTHROPIC_API_KEY. Copy .env.example to .env and add your key.');
  process.exit(1);
}

const anthropic = new Anthropic();
const modelName = process.env.REPOPILOT_MODEL ?? 'claude-sonnet-5-5';

const model: ModelClient = {
  async createMessage(params) {
    // Each agent step resends the whole conversation, so cache it to keep input costs down.
    const res = await anthropic.messages.create({
      model: modelName,
      cache_control: { type: 'ephemeral' },
      ...params,
    } as never);
    return res as unknown as ModelResponse;
  },
};

/** Read a positive whole number from the environment. A typo must not silently remove a limit. */
function limitFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    console.error(`${name} must be a whole number of 1 or more, got "${raw}"`);
    process.exit(1);
  }
  return value;
}

const isPublic = process.env.REPOPILOT_PUBLIC === 'true';
const limits = isPublic
  ? {
      ask: new RequestLimiter({
        perClientPerHour: limitFromEnv('REPOPILOT_ASKS_PER_HOUR', 5),
        perDay: limitFromEnv('REPOPILOT_ASKS_PER_DAY', 30),
      }),
      clone: new RequestLimiter({ perClientPerHour: 10, perDay: 200 }),
    }
  : undefined;

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));
const webRoot = existsSync(webDist) ? webDist : undefined;

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: createApp({ store: new RepoStore(), model, limits, webRoot }).fetch, port });
console.log(
  `RepoPilot listening on http://localhost:${port} (model: ${modelName}, public limits: ${isPublic ? 'on' : 'off'})`,
);
