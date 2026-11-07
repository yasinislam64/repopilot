import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { askRepo, extractCitations, type ModelClient, type ModelResponse } from '../src/agent.js';

/** Fake model that replays scripted responses and records what it was sent. */
function scriptedModel(responses: ModelResponse[]) {
  const calls: unknown[][] = [];
  const client: ModelClient = {
    async createMessage(params) {
      calls.push(structuredClone(params.messages));
      const next = responses.shift();
      if (!next) throw new Error('no more scripted responses');
      return next;
    },
  };
  return { client, calls };
}

describe('extractCitations', () => {
  it('finds path:line and path:start-end references once each', () => {
    const text = 'See src/app.ts:12 and lib/db.py:4-9, also src/app.ts:12 again.';
    expect(extractCitations(text)).toEqual(['src/app.ts:12', 'lib/db.py:4-9']);
  });
});

describe('askRepo', () => {
  it('runs tool calls, feeds results back, and returns the final answer', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'repopilot-agent-'));
    await writeFile(path.join(root, 'server.ts'), 'const port = 8080;\n');

    const { client, calls } = scriptedModel([
      {
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 't1', name: 'search_code', input: { query: 'port' } }],
      },
      {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'The server listens on port 8080 (server.ts:1).' }],
      },
    ]);

    const result = await askRepo(client, root, 'What port does it use?');

    expect(result.answer).toBe('The server listens on port 8080 (server.ts:1).');
    expect(result.citations).toEqual(['server.ts:1']);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].tool).toBe('search_code');

    // Second call must include the tool result for t1.
    const secondTurn = calls[1] as Array<{ role: string; content: unknown }>;
    const toolResult = (secondTurn.at(-1)!.content as Array<Record<string, string>>)[0];
    expect(toolResult).toMatchObject({ type: 'tool_result', tool_use_id: 't1' });
    expect(toolResult.content).toContain('server.ts:1: const port = 8080;');
  });

  it('stops after maxSteps if the model never finishes', async () => {
    const looping: ModelResponse = {
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'x', name: 'list_files', input: {} }],
    };
    const { client } = scriptedModel([looping, looping, looping]);
    const root = await mkdtemp(path.join(tmpdir(), 'repopilot-agent-'));
    const result = await askRepo(client, root, 'loop?', { maxSteps: 3 });
    expect(result.answer).toMatch(/stopped after 3 tool steps/);
    expect(result.steps).toHaveLength(3);
  });
});
