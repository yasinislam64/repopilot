import type { ReactNode } from 'react';

// Same shape the server uses to extract citations (server/src/agent.ts).
const CITE_SRC = String.raw`\b([\w./-]+\.[A-Za-z0-9]+):(\d+)(?:-(\d+))?\b`;
const CITE_FULL = new RegExp(`^${CITE_SRC}$`);

/** Link a `path:line` or `path:start-end` citation to the file on GitHub. */
export function citationUrl(repo: string, cite: string): string {
  const m = /^(.*):(\d+)(?:-(\d+))?$/.exec(cite);
  if (!m) return `https://github.com/${repo}`;
  const [, path, a, b] = m;
  return `https://github.com/${repo}/blob/HEAD/${path}#L${a}${b ? `-L${b}` : ''}`;
}

export function splitCitation(cite: string): { file: string; dir: string; lines: string } {
  const m = /^(.*):(.+)$/.exec(cite);
  const path = m ? m[1] : cite;
  const slash = path.lastIndexOf('/');
  return {
    file: path.slice(slash + 1),
    dir: slash >= 0 ? path.slice(0, slash + 1) : '',
    lines: m ? m[2] : '',
  };
}

function Cite({ repo, cite }: { repo: string; cite: string }) {
  return (
    <a className="cite" href={citationUrl(repo, cite)} target="_blank" rel="noreferrer">
      {cite}
    </a>
  );
}

function withCitations(text: string, repo: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(new RegExp(CITE_SRC, 'g'))) {
    const start = m.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    out.push(<Cite key={`${key}-c${n++}`} repo={repo} cite={m[0]} />);
    last = start + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function inline(text: string, repo: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).forEach((part, i) => {
    const k = `${key}-${i}`;
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      const inner = part.slice(1, -1);
      out.push(CITE_FULL.test(inner) ? <Cite key={k} repo={repo} cite={inner} /> : <code key={k}>{inner}</code>);
    } else if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      out.push(<strong key={k}>{withCitations(part.slice(2, -2), repo, k)}</strong>);
    } else if (part) {
      out.push(...withCitations(part, repo, k));
    }
  });
  return out;
}

function textBlocks(text: string, repo: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)
    .forEach((block, i) => {
      const k = `${key}-${i}`;
      const lines = block.split('\n');
      const heading = /^#{1,6}\s+(.*)$/.exec(block);
      if (heading && lines.length === 1) {
        out.push(<h4 key={k}>{inline(heading[1], repo, k)}</h4>);
      } else if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
        out.push(
          <ul key={k}>
            {lines.map((l, j) => (
              <li key={j}>{inline(l.replace(/^\s*[-*]\s+/, ''), repo, `${k}-${j}`)}</li>
            ))}
          </ul>,
        );
      } else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
        out.push(
          <ol key={k}>
            {lines.map((l, j) => (
              <li key={j}>{inline(l.replace(/^\s*\d+[.)]\s+/, ''), repo, `${k}-${j}`)}</li>
            ))}
          </ol>,
        );
      } else {
        out.push(
          <p key={k}>
            {lines.flatMap((l, j) => (j ? [<br key={`br${j}`} />, ...inline(l, repo, `${k}-${j}`)] : inline(l, repo, `${k}-${j}`)))}
          </p>,
        );
      }
    });
  return out;
}

/** Small, safe Markdown subset: fenced code, headings, lists, inline code, bold, citations. */
export function RichAnswer({ text, repo }: { text: string; repo: string }) {
  const parts = text.split(/```([\w+-]*)\n([\s\S]*?)```/g);
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i += 3) {
    out.push(...textBlocks(parts[i], repo, `t${i}`));
    if (i + 2 < parts.length) {
      const lang = parts[i + 1];
      out.push(
        <figure key={`f${i}`} className="codeblock">
          {lang && <figcaption>{lang}</figcaption>}
          <pre>
            <code>{parts[i + 2].replace(/\n$/, '')}</code>
          </pre>
        </figure>,
      );
    }
  }
  return <div className="answer">{out}</div>;
}
