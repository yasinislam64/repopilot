import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ask, loadRepo, type AskResult, type ToolStep } from './api';
import * as I from './icons';
import { RichAnswer, citationUrl, splitCitation } from './render';

interface Repo {
  id: string;
  name: string;
  loadedAt: number;
}

interface Turn {
  question: string;
  startedAt: number;
  durationMs?: number;
  result?: AskResult;
  error?: string;
}

type Theme = 'light' | 'dark';

const SUGGESTIONS = [
  'Give me a tour of this codebase',
  'Where is the main entry point?',
  'How are errors handled?',
  'What are the main dependencies used for?',
];

const EXAMPLE_REPOS = ['sindresorhus/is', 'honojs/hono', 'pmndrs/zustand'];

const wide = () => window.matchMedia('(min-width: 1101px)').matches;

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem('repopilot-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage unavailable */
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function formatMs(ms: number) {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function stepLabel(step: ToolStep): string {
  const v = step.input.path ?? step.input.query ?? step.input.pattern ?? step.input.dir;
  if (typeof v === 'string' && v) return v;
  const first = Object.values(step.input)[0];
  return first === undefined ? '' : String(first);
}

export function App() {
  const [url, setUrl] = useState('');
  const [repo, setRepo] = useState<Repo | null>(null);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'sources' | 'trace'>('sources');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState<number | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const turnRefs = useRef<(HTMLElement | null)[]>([]);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('repopilot-theme', theme);
    } catch {
      /* storage unavailable */
    }
  }, [theme]);

  useEffect(() => {
    if (!asking) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [asking]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length, asking]);

  async function load(target: string) {
    if (!target.trim()) return;
    setLoadingRepo(true);
    setError('');
    try {
      const r = await loadRepo(target.trim());
      setRepo({ ...r, loadedAt: Date.now() });
      setTurns([]);
      setSelected(null);
      setInspectorOpen(false);
      setSidebarOpen(false);
      setTimeout(() => composerRef.current?.focus(), 0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingRepo(false);
    }
  }

  function onLoad(e: FormEvent) {
    e.preventDefault();
    void load(url);
  }

  async function submit(q: string) {
    q = q.trim();
    if (!repo || !q || asking) return;
    setQuestion('');
    setAsking(true);
    const startedAt = Date.now();
    setNow(startedAt);
    const index = turns.length;
    setTurns((t) => [...t, { question: q, startedAt }]);
    try {
      const result = await ask(repo.id, q);
      setTurns((t) => t.map((turn, i) => (i === index ? { ...turn, result, durationMs: Date.now() - startedAt } : turn)));
      setSelected(index);
      if (wide()) setInspectorOpen(true);
    } catch (err) {
      setTurns((t) =>
        t.map((turn, i) => (i === index ? { ...turn, error: (err as Error).message, durationMs: Date.now() - startedAt } : turn)),
      );
    } finally {
      setAsking(false);
    }
  }

  function onAsk(e: FormEvent) {
    e.preventDefault();
    void submit(question);
  }

  function onComposerKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit(question);
    }
  }

  function inspect(i: number, tab: 'sources' | 'trace') {
    setSelected(i);
    setInspectorTab(tab);
    setInspectorOpen(true);
  }

  function jumpTo(i: number) {
    setSelected(i);
    setSidebarOpen(false);
    turnRefs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function copyAnswer(i: number, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(i);
      setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500);
    } catch {
      /* clipboard blocked */
    }
  }

  function newChat() {
    setTurns([]);
    setSelected(null);
    setInspectorOpen(false);
    composerRef.current?.focus();
  }

  const current = selected !== null ? turns[selected] : undefined;
  const totalSteps = turns.reduce((n, t) => n + (t.result?.steps.length ?? 0), 0);
  const allSources = new Set(turns.flatMap((t) => t.result?.citations ?? []));

  return (
    <div className={`app${inspectorOpen && current?.result ? ' with-inspector' : ''}`}>
      {/* ───────── Sidebar ───────── */}
      <aside className={`sidebar${sidebarOpen ? ' open' : ''}`} aria-label="Repository and history">
        <div className="brand">
          <span className="brand-mark">
            <I.Logo width={18} height={18} />
          </span>
          <span className="brand-name">RepoPilot</span>
          <button className="icon-btn only-mobile" onClick={() => setSidebarOpen(false)} aria-label="Close menu">
            <I.Close />
          </button>
        </div>

        <section className="side-section">
          <h2 className="side-label">Repository</h2>
          <form onSubmit={onLoad} className="repo-form">
            <label htmlFor="repo-url" className="sr-only">
              GitHub repository URL
            </label>
            <input
              id="repo-url"
              placeholder="https://github.com/owner/repo"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <button className="btn btn-primary" disabled={loadingRepo || !url.trim()}>
              {loadingRepo ? <span className="spinner" aria-hidden /> : null}
              {loadingRepo ? 'Cloning…' : repo ? 'Load another' : 'Load repo'}
            </button>
          </form>
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}

          {repo && (
            <div className="repo-card">
              <div className="repo-card-top">
                <span className="status-dot" aria-hidden />
                <span className="repo-card-name" title={repo.name}>
                  {repo.name}
                </span>
                <a
                  className="icon-btn"
                  href={`https://github.com/${repo.name}`}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ${repo.name} on GitHub`}
                >
                  <I.External />
                </a>
              </div>
              <dl className="stats">
                <div>
                  <dt>Questions</dt>
                  <dd>{turns.length}</dd>
                </div>
                <div>
                  <dt>Tool calls</dt>
                  <dd>{totalSteps}</dd>
                </div>
                <div>
                  <dt>Files cited</dt>
                  <dd>{allSources.size}</dd>
                </div>
              </dl>
            </div>
          )}
        </section>

        {repo && (
          <section className="side-section grow">
            <div className="side-label-row">
              <h2 className="side-label">History</h2>
              {turns.length > 0 && (
                <button className="link-btn" onClick={newChat} disabled={asking}>
                  <I.Plus width={14} height={14} /> New
                </button>
              )}
            </div>
            {turns.length === 0 ? (
              <p className="side-empty">Your questions will show up here.</p>
            ) : (
              <ol className="history">
                {turns.map((t, i) => (
                  <li key={i}>
                    <button className={`history-item${selected === i ? ' active' : ''}`} onClick={() => jumpTo(i)}>
                      <span className={`history-dot ${t.error ? 'err' : t.result ? 'ok' : 'pending'}`} aria-hidden />
                      <span className="history-text">{t.question}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        <footer className="side-footer">
          <button
            className="btn btn-ghost"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <I.Sun /> : <I.Moon />}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
        </footer>
      </aside>

      {(sidebarOpen || (inspectorOpen && current?.result)) && (
        <div
          className={`scrim${sidebarOpen ? ' scrim-side' : ' scrim-inspector'}`}
          onClick={() => {
            setSidebarOpen(false);
            setInspectorOpen(false);
          }}
          aria-hidden
        />
      )}

      {/* ───────── Main ───────── */}
      <main className="main">
        <header className="topbar">
          <button className="icon-btn only-mobile" onClick={() => setSidebarOpen(true)} aria-label="Open menu">
            <I.Menu />
          </button>
          <div className="topbar-title">
            {repo ? (
              <>
                <span className="crumb-muted">{repo.name.split('/')[0]} /</span>
                <strong>{repo.name.split('/')[1]}</strong>
              </>
            ) : (
              <strong>Ask any GitHub repo</strong>
            )}
          </div>
          {asking && (
            <span className="pill pill-live">
              <span className="pulse" aria-hidden /> Exploring
            </span>
          )}
          {current?.result && (
            <button
              className={`icon-btn${inspectorOpen ? ' active' : ''}`}
              onClick={() => setInspectorOpen((o) => !o)}
              aria-label={inspectorOpen ? 'Hide inspector' : 'Show inspector'}
              aria-pressed={inspectorOpen}
            >
              <I.Panel />
            </button>
          )}
        </header>

        <div className="thread" aria-live="polite">
          {!repo && (
            <div className="hero">
              <div className="hero-mark">
                <I.Logo width={28} height={28} />
              </div>
              <h1>Understand any codebase in minutes</h1>
              <p className="hero-sub">
                RepoPilot clones a public GitHub repo, explores it like an engineer would, and answers with links to the
                exact files and lines it read.
              </p>
              <ol className="steps">
                <li>
                  <span className="step-num">1</span>
                  <div>
                    <strong>Load a repo</strong>
                    <span>Paste a GitHub URL in the sidebar.</span>
                  </div>
                </li>
                <li>
                  <span className="step-num">2</span>
                  <div>
                    <strong>Ask a question</strong>
                    <span>Architecture, a bug, a feature: anything.</span>
                  </div>
                </li>
                <li>
                  <span className="step-num">3</span>
                  <div>
                    <strong>Check the sources</strong>
                    <span>Every claim links to code you can verify.</span>
                  </div>
                </li>
              </ol>
              <div className="examples">
                <span className="examples-label">Try one:</span>
                {EXAMPLE_REPOS.map((r) => (
                  <button
                    key={r}
                    className="chip"
                    disabled={loadingRepo}
                    onClick={() => {
                      const u = `https://github.com/${r}`;
                      setUrl(u);
                      void load(u);
                    }}
                  >
                    {r}
                  </button>
                ))}
              </div>
              {loadingRepo && (
                <p className="muted hero-loading">
                  <span className="spinner" aria-hidden /> Cloning repository…
                </p>
              )}
            </div>
          )}

          {repo && turns.length === 0 && (
            <div className="empty">
              <h2>What do you want to know about {repo.name}?</h2>
              <div className="suggestions">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="suggestion" onClick={() => void submit(s)} disabled={asking}>
                    {s}
                    <I.Send width={14} height={14} />
                  </button>
                ))}
              </div>
            </div>
          )}

          {repo &&
            turns.map((turn, i) => (
              <article
                key={i}
                ref={(el) => {
                  turnRefs.current[i] = el;
                }}
                className={`turn${selected === i ? ' selected' : ''}`}
              >
                <div className="msg msg-user">
                  <p>{turn.question}</p>
                </div>

                <div className="msg msg-bot">
                  <div className="avatar" aria-hidden>
                    <I.Logo width={14} height={14} />
                  </div>
                  <div className="bot-body">
                    {!turn.result && !turn.error && (
                      <div className="thinking">
                        <div className="thinking-row">
                          <span className="spinner" aria-hidden />
                          Exploring the code… <span className="mono muted">{formatMs(now - turn.startedAt)}</span>
                        </div>
                        <div className="skeleton" />
                        <div className="skeleton short" />
                      </div>
                    )}

                    {turn.error && (
                      <div className="alert">
                        <strong>Couldn't answer.</strong> {turn.error}
                        <button className="link-btn" onClick={() => void submit(turn.question)} disabled={asking}>
                          Retry
                        </button>
                      </div>
                    )}

                    {turn.result && (
                      <>
                        <RichAnswer text={turn.result.answer} repo={repo.name} />

                        {turn.result.citations.length > 0 && (
                          <div className="source-chips">
                            {turn.result.citations.slice(0, 6).map((c) => (
                              <a key={c} className="source-chip" href={citationUrl(repo.name, c)} target="_blank" rel="noreferrer">
                                <I.FileIcon width={13} height={13} />
                                <span>
                                  {splitCitation(c).file}
                                  <span className="muted">:{splitCitation(c).lines}</span>
                                </span>
                              </a>
                            ))}
                            {turn.result.citations.length > 6 && (
                              <button className="source-chip more" onClick={() => inspect(i, 'sources')}>
                                +{turn.result.citations.length - 6} more
                              </button>
                            )}
                          </div>
                        )}

                        <div className="msg-actions">
                          <button className="action" onClick={() => inspect(i, 'trace')}>
                            <I.Wrench width={14} height={14} />
                            {turn.result.steps.length} tool calls
                          </button>
                          <button className="action" onClick={() => inspect(i, 'sources')}>
                            <I.FileIcon width={14} height={14} />
                            {turn.result.citations.length} sources
                          </button>
                          <button className="action" onClick={() => void copyAnswer(i, turn.result!.answer)}>
                            {copied === i ? <I.Check width={14} height={14} /> : <I.Copy width={14} height={14} />}
                            {copied === i ? 'Copied' : 'Copy'}
                          </button>
                          {turn.durationMs !== undefined && <span className="mono muted meta">{formatMs(turn.durationMs)}</span>}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </article>
            ))}
          <div ref={endRef} />
        </div>

        {repo && (
          <form onSubmit={onAsk} className="composer">
            <div className="composer-box">
              <label htmlFor="question" className="sr-only">
                Question
              </label>
              <textarea
                id="question"
                ref={composerRef}
                rows={1}
                placeholder={`Ask about ${repo.name}…`}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={onComposerKey}
              />
              <button className="send" disabled={asking || !question.trim()} aria-label="Ask">
                {asking ? <span className="spinner light" aria-hidden /> : <I.Send />}
              </button>
            </div>
            <p className="composer-hint">
              <kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> for a new line
            </p>
          </form>
        )}
      </main>

      {/* ───────── Inspector ───────── */}
      {current?.result && repo && (
        <aside className={`inspector${inspectorOpen ? ' open' : ''}`} aria-label="Answer inspector">
          <header className="inspector-head">
            <div className="tabs" role="tablist">
              <button
                role="tab"
                aria-selected={inspectorTab === 'sources'}
                className={`tab${inspectorTab === 'sources' ? ' active' : ''}`}
                onClick={() => setInspectorTab('sources')}
              >
                Sources <span className="count">{current.result.citations.length}</span>
              </button>
              <button
                role="tab"
                aria-selected={inspectorTab === 'trace'}
                className={`tab${inspectorTab === 'trace' ? ' active' : ''}`}
                onClick={() => setInspectorTab('trace')}
              >
                Trace <span className="count">{current.result.steps.length}</span>
              </button>
            </div>
            <button className="icon-btn" onClick={() => setInspectorOpen(false)} aria-label="Close inspector">
              <I.Close />
            </button>
          </header>
          <p className="inspector-q" title={current.question}>
            {current.question}
          </p>

          <div className="inspector-body">
            {inspectorTab === 'sources' &&
              (current.result.citations.length === 0 ? (
                <p className="side-empty">This answer didn't cite specific lines.</p>
              ) : (
                <ul className="source-list">
                  {current.result.citations.map((c) => {
                    const s = splitCitation(c);
                    return (
                      <li key={c}>
                        <a href={citationUrl(repo.name, c)} target="_blank" rel="noreferrer" className="source-row">
                          <I.FileIcon className="source-icon" />
                          <span className="source-path">
                            <span className="muted">{s.dir}</span>
                            <strong>{s.file}</strong>
                          </span>
                          <span className="line-badge">L{s.lines}</span>
                          <I.External className="source-ext" width={14} height={14} />
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ))}

            {inspectorTab === 'trace' && (
              <ol className="timeline">
                {current.result.steps.map((s, j) => (
                  <li key={j} className="tl-item">
                    <span className={`tl-icon tool-${s.tool}`}>
                      <I.ToolIcon tool={s.tool} width={14} height={14} />
                    </span>
                    <details className="tl-card">
                      <summary>
                        <span className="tl-tool">{s.tool}</span>
                        <span className="tl-arg mono">{stepLabel(s)}</span>
                      </summary>
                      <div className="tl-detail">
                        <div className="tl-section">Input</div>
                        <pre>{JSON.stringify(s.input, null, 2)}</pre>
                        {s.outputPreview && (
                          <>
                            <div className="tl-section">Output preview</div>
                            <pre>{s.outputPreview}</pre>
                          </>
                        )}
                      </div>
                    </details>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
