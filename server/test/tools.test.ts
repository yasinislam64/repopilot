import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { listFiles, readFileLines, runTool, safeResolve, searchCode } from '../src/tools.js';

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'repopilot-test-'));
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(path.join(root, 'node_modules/pkg'), { recursive: true });
  await writeFile(path.join(root, 'README.md'), '# Demo\n');
  await writeFile(path.join(root, 'src/auth.ts'), 'export function login() {\n  return verifyToken();\n}\n');
  await writeFile(path.join(root, 'node_modules/pkg/index.js'), 'verifyToken');
  await writeFile(path.join(root, 'image.bin'), Buffer.from([0, 1, 2, 3]));
});

describe('safeResolve', () => {
  it('allows paths inside the repo', () => {
    expect(safeResolve(root, 'src/auth.ts')).toBe(path.join(root, 'src/auth.ts'));
  });

  it('blocks path traversal outside the repo', () => {
    expect(() => safeResolve(root, '../../etc/passwd')).toThrow(/outside the repository/);
    expect(() => safeResolve(root, '/etc/passwd')).toThrow(/outside the repository/);
  });
});

describe('listFiles', () => {
  it('lists files and skips ignored directories', async () => {
    const out = await listFiles(root);
    expect(out).toContain('src/auth.ts');
    expect(out).toContain('README.md');
    expect(out).not.toContain('node_modules');
  });
});

describe('searchCode', () => {
  it('finds matches with file and line numbers, case-insensitively', async () => {
    const out = await searchCode(root, 'VERIFYTOKEN');
    expect(out).toBe('src/auth.ts:2: return verifyToken();');
  });

  it('reports when nothing matches', async () => {
    expect(await searchCode(root, 'doesNotExist')).toMatch(/No matches/);
  });
});

describe('readFileLines', () => {
  it('returns numbered lines for a range', async () => {
    const out = await readFileLines(root, 'src/auth.ts', 2, 2);
    expect(out).toContain('src/auth.ts (lines 2-2 of 4)');
    expect(out).toContain('    2 |   return verifyToken();');
  });

  it('refuses binary files', async () => {
    expect(await readFileLines(root, 'image.bin')).toMatch(/binary/);
  });
});

describe('runTool', () => {
  it('turns errors into text the model can read', async () => {
    expect(await runTool(root, 'read_file', { path: '../secret' })).toMatch(/^Error: .*outside/);
    expect(await runTool(root, 'nope', {})).toBe('Unknown tool: nope');
  });
});
