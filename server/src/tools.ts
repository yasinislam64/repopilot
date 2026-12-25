import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage', 'vendor', '__pycache__', '.venv']);
const MAX_FILE_BYTES = 200_000;
const MAX_LIST = 500;
const MAX_MATCHES = 60;
const MAX_READ_LINES = 250;
const MAX_READ_BYTES = 2_000_000;
const MAX_LINE_CHARS = 500;

/** Resolve a repo-relative path and refuse anything that escapes the repo root. */
export function safeResolve(root: string, relPath: string): string {
  const absRoot = path.resolve(root);
  const target = path.resolve(absRoot, relPath || '.');
  if (target !== absRoot && !target.startsWith(absRoot + path.sep)) {
    throw new Error(`Path "${relPath}" is outside the repository`);
  }
  return target;
}

/** Like safeResolve, but also follows symlinks so a link inside the repo can't point outside it. */
async function safeRealPath(root: string, relPath: string): Promise<string> {
  const target = safeResolve(root, relPath);
  const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)]);
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
    throw new Error(`Path "${relPath}" is outside the repository`);
  }
  return target;
}

function looksBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, 8000);
  return sample.includes(0);
}

async function* walk(root: string, dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) yield* walk(root, abs);
    } else if (entry.isFile()) {
      yield path.relative(root, abs).split(path.sep).join('/');
    }
  }
}

/** List files under a directory of the repo (recursive, capped). */
export async function listFiles(root: string, dir = '.'): Promise<string> {
  const start = await safeRealPath(root, dir);
  const files: string[] = [];
  for await (const file of walk(root, start)) {
    files.push(file);
    if (files.length >= MAX_LIST) {
      files.push(`... (truncated at ${MAX_LIST} files; list a subdirectory to see more)`);
      break;
    }
  }
  return files.length ? files.join('\n') : '(no files)';
}

/** Case-insensitive text search across the repo. Returns "path:line: text" matches. */
export async function searchCode(root: string, query: string, dir = '.'): Promise<string> {
  if (!query.trim()) throw new Error('query must not be empty');
  const needle = query.toLowerCase();
  const start = await safeRealPath(root, dir);
  const matches: string[] = [];
  for await (const file of walk(root, start)) {
    const abs = path.join(root, file);
    const info = await stat(abs);
    if (info.size > MAX_FILE_BYTES) continue;
    const buf = await readFile(abs);
    if (looksBinary(buf)) continue;
    const lines = buf.toString('utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(needle)) {
        matches.push(`${file}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
        if (matches.length >= MAX_MATCHES) {
          matches.push(`... (stopped at ${MAX_MATCHES} matches; use a more specific query)`);
          return matches.join('\n');
        }
      }
    }
  }
  return matches.length ? matches.join('\n') : `No matches for "${query}"`;
}

/** Read a file (or a line range) with line numbers so the model can cite them. */
export async function readFileLines(root: string, file: string, startLine = 1, endLine?: number): Promise<string> {
  const abs = await safeRealPath(root, file);
  const { size } = await stat(abs);
  if (size > MAX_READ_BYTES) return `${file} is too large to read (${size} bytes)`;
  const buf = await readFile(abs);
  if (looksBinary(buf)) return `${file} is a binary file`;
  const lines = buf.toString('utf8').split('\n');
  const from = Math.max(1, Math.floor(startLine));
  const to = Math.min(lines.length, Math.floor(endLine ?? from + MAX_READ_LINES - 1), from + MAX_READ_LINES - 1);
  if (from > lines.length) return `${file} has only ${lines.length} lines`;
  const body = lines
    .slice(from - 1, to)
    .map((line, i) => {
      const text = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}... (line cut)` : line;
      return `${String(from + i).padStart(5)} | ${text}`;
    })
    .join('\n');
  const more = to < lines.length ? `\n... (${lines.length - to} more lines; call again with start_line=${to + 1})` : '';
  return `${file} (lines ${from}-${to} of ${lines.length})\n${body}${more}`;
}

/** Tool schemas sent to the model. */
export const toolDefinitions = [
  {
    name: 'list_files',
    description: 'List files in the repository, recursively. Use first to understand the project layout.',
    input_schema: {
      type: 'object' as const,
      properties: { dir: { type: 'string', description: 'Repo-relative directory, default "."' } },
    },
  },
  {
    name: 'search_code',
    description: 'Case-insensitive text search across repository files. Returns path:line: text matches.',
    input_schema: {
      type: 'object' as const,
      properties: {
        query: { type: 'string', description: 'Text to search for, e.g. a function or variable name' },
        dir: { type: 'string', description: 'Optional repo-relative directory to limit the search' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_file',
    description: 'Read a file with line numbers. Read only the ranges you need.',
    input_schema: {
      type: 'object' as const,
      properties: {
        path: { type: 'string', description: 'Repo-relative file path' },
        start_line: { type: 'integer', description: 'First line to read (1-based)' },
        end_line: { type: 'integer', description: 'Last line to read (inclusive)' },
      },
      required: ['path'],
    },
  },
];

/** Run one tool call against a repo. Errors are returned as text so the model can recover. */
export async function runTool(root: string, name: string, input: Record<string, unknown>): Promise<string> {
  try {
    switch (name) {
      case 'list_files':
        return await listFiles(root, (input.dir as string) ?? '.');
      case 'search_code':
        return await searchCode(root, String(input.query ?? ''), (input.dir as string) ?? '.');
      case 'read_file':
        return await readFileLines(
          root,
          String(input.path ?? ''),
          input.start_line as number | undefined,
          input.end_line as number | undefined,
        );
      default:
        return `Unknown tool: ${name}`;
    }
  } catch (err) {
    return `Error: ${(err as Error).message}`;
  }
}
