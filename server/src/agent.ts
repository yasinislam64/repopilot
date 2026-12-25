import { runTool, toolDefinitions } from './tools.js';

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: string; [key: string]: unknown };

export interface ModelResponse {
  content: ContentBlock[];
  stop_reason: string | null;
}

/** The slice of the Anthropic client the agent needs; easy to fake in tests. */
export interface ModelClient {
  createMessage(params: {
    system: string;
    messages: unknown[];
    tools: typeof toolDefinitions;
    max_tokens: number;
  }): Promise<ModelResponse>;
}

export interface ToolStep {
  tool: string;
  input: Record<string, unknown>;
  outputPreview: string;
}

export interface AgentResult {
  answer: string;
  citations: string[];
  steps: ToolStep[];
}

export const SYSTEM_PROMPT = `You are RepoPilot, an assistant that answers questions about a code repository.
You cannot see the repository directly: use the tools to explore it before answering.
- Start with list_files or search_code, then read only the parts you need.
- Base every claim on code you actually read. If you could not find something, say so.
- Cite sources inline as path:line or path:start-end, e.g. src/server.ts:42-58.
- Keep answers concise and use short code snippets only when they help.`;

const CITATION_RE = /\b([\w./-]+\.[A-Za-z0-9]+):(\d+)(?:-(\d+))?\b/g;

/** Pull path:line citations out of the final answer. */
export function extractCitations(answer: string): string[] {
  const found = new Set<string>();
  for (const m of answer.matchAll(CITATION_RE)) found.add(m[0]);
  return [...found];
}

/** Agent loop: let the model call tools until it produces a final answer. */
export async function askRepo(
  client: ModelClient,
  repoRoot: string,
  question: string,
  opts: { maxSteps?: number } = {},
): Promise<AgentResult> {
  const maxSteps = opts.maxSteps ?? 12;
  const messages: unknown[] = [{ role: 'user', content: question }];
  const steps: ToolStep[] = [];

  for (let turn = 0; turn < maxSteps; turn++) {
    const response = await client.createMessage({
      system: SYSTEM_PROMPT,
      messages,
      tools: toolDefinitions,
      max_tokens: 8000,
    });
    messages.push({ role: 'assistant', content: response.content });

    const toolCalls = response.content.filter(
      (b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use',
    );

    if (response.stop_reason !== 'tool_use' || toolCalls.length === 0) {
      const answer = response.content
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (!answer) return { answer: 'No answer came back for that one. Try rephrasing it.', citations: [], steps };
      return { answer, citations: extractCitations(answer), steps };
    }

    const results = [];
    for (const call of toolCalls) {
      const output = await runTool(repoRoot, call.name, call.input);
      steps.push({ tool: call.name, input: call.input, outputPreview: output.slice(0, 300) });
      results.push({ type: 'tool_result', tool_use_id: call.id, content: output });
    }
    messages.push({ role: 'user', content: results });
  }

  return {
    answer: `I stopped after ${maxSteps} tool steps without a final answer. Try a narrower question.`,
    citations: [],
    steps,
  };
}
