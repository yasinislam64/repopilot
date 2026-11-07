import { useState, type FormEvent } from 'react';
import { ask, loadRepo, type AskResult } from './api';

interface Turn {
  question: string;
  result?: AskResult;
  error?: string;
}

export function App() {
  const [url, setUrl] = useState('');
  const [repo, setRepo] = useState<{ id: string; name: string } | null>(null);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function onLoad(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setRepo(await loadRepo(url));
      setTurns([]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function onAsk(e: FormEvent) {
    e.preventDefault();
    if (!repo || !question.trim()) return;
    const q = question.trim();
    setQuestion('');
    setBusy(true);
    setTurns((t) => [...t, { question: q }]);
    try {
      const result = await ask(repo.id, q);
      setTurns((t) => t.map((turn, i) => (i === t.length - 1 ? { ...turn, result } : turn)));
    } catch (err) {
      setTurns((t) => t.map((turn, i) => (i === t.length - 1 ? { ...turn, error: (err as Error).message } : turn)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <header>
        <h1>RepoPilot</h1>
        <p>Ask questions about any public GitHub repo. Answers cite the exact files and lines.</p>
      </header>

      <form onSubmit={onLoad} className="row">
        <label htmlFor="repo-url" className="sr-only">GitHub repository URL</label>
        <input
          id="repo-url"
          placeholder="https://github.com/owner/repo"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <button disabled={busy || !url}>Load repo</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {repo && <p className="loaded">Loaded <strong>{repo.name}</strong></p>}

      <section aria-live="polite">
        {turns.map((turn, i) => (
          <article key={i} className="turn">
            <p className="question">{turn.question}</p>
            {!turn.result && !turn.error && <p className="muted">Exploring the code…</p>}
            {turn.error && <p className="error">{turn.error}</p>}
            {turn.result && (
              <>
                <div className="answer">{turn.result.answer}</div>
                {turn.result.citations.length > 0 && (
                  <p className="citations">Sources: {turn.result.citations.join(', ')}</p>
                )}
                <details>
                  <summary>{turn.result.steps.length} tool calls</summary>
                  <ol>
                    {turn.result.steps.map((s, j) => (
                      <li key={j}>
                        <code>{s.tool}({JSON.stringify(s.input)})</code>
                      </li>
                    ))}
                  </ol>
                </details>
              </>
            )}
          </article>
        ))}
      </section>

      {repo && (
        <form onSubmit={onAsk} className="row">
          <label htmlFor="question" className="sr-only">Question</label>
          <input
            id="question"
            placeholder="e.g. How does authentication work?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button disabled={busy || !question.trim()}>Ask</button>
        </form>
      )}
    </main>
  );
}
