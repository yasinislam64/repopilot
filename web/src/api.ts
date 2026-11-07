export interface ToolStep {
  tool: string;
  input: Record<string, unknown>;
  outputPreview: string;
}

export interface AskResult {
  answer: string;
  citations: string[];
  steps: ToolStep[];
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Server error (${res.status}). Check the API terminal for details.`);
  return data as T;
}

export const loadRepo = (url: string) => post<{ id: string; name: string }>('/api/repos', { url });
export const ask = (repoId: string, question: string) => post<AskResult>('/api/ask', { repoId, question });
