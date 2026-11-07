import Anthropic from '@anthropic-ai/sdk';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import type { ModelClient, ModelResponse } from './agent.js';
import { RepoStore } from './repos.js';

if (!process.env.ANTHROPIC_API_KEY) {
  console.error('Missing ANTHROPIC_API_KEY. Copy .env.example to .env and add your key.');
  process.exit(1);
}

const anthropic = new Anthropic();
const modelName = process.env.REPOPILOT_MODEL ?? 'claude-sonnet-5-5';

const model: ModelClient = {
  async createMessage(params) {
    const res = await anthropic.messages.create({ model: modelName, ...params } as never);
    return res as unknown as ModelResponse;
  },
};

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: createApp({ store: new RepoStore(), model }).fetch, port });
console.log(`RepoPilot API listening on http://localhost:${port} (model: ${modelName})`);
