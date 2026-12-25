import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

const exec = promisify(execFile);
const GITHUB_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/;

export interface RepoInfo {
  id: string;
  name: string;
  url: string;
  root: string;
  clonedAt: string;
}

/** Validate and normalize a public GitHub repo URL. Returns null when invalid. */
export function parseGithubUrl(url: string): { owner: string; repo: string; cloneUrl: string } | null {
  const m = GITHUB_URL.exec(url.trim());
  if (!m) return null;
  const [, owner, repo] = m;
  return { owner, repo, cloneUrl: `https://github.com/${owner}/${repo}.git` };
}

const MAX_REPO_KB = 200_000;

/** Turn away very large repos before downloading them. If GitHub can't say, the clone timeout still applies. */
async function assertReasonableSize(owner: string, repo: string): Promise<void> {
  let sizeKb: unknown;
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return;
    sizeKb = ((await res.json()) as { size?: unknown }).size;
  } catch {
    return;
  }
  if (typeof sizeKb === 'number' && sizeKb > MAX_REPO_KB) {
    throw new Error(`That repo is too large for RepoPilot (over ${MAX_REPO_KB / 1000} MB). Try a smaller one.`);
  }
}

/** In-memory registry of shallow-cloned repos. */
export class RepoStore {
  private repos = new Map<string, RepoInfo>();

  constructor(private maxRepos = 10) {}

  get(id: string): RepoInfo | undefined {
    return this.repos.get(id);
  }

  async clone(url: string): Promise<RepoInfo> {
    const parsed = parseGithubUrl(url);
    if (!parsed) throw new Error('Only public https://github.com/<owner>/<repo> URLs are supported');

    await assertReasonableSize(parsed.owner, parsed.repo);

    const dir = await mkdtemp(path.join(tmpdir(), 'repopilot-'));
    // git has no use for the API key, so keep it out of the child process.
    const { ANTHROPIC_API_KEY: _key, ...env } = process.env;
    try {
      // core.symlinks=false: a repo must not be able to plant links to files on the server.
      await exec(
        'git',
        ['clone', '-c', 'core.symlinks=false', '--depth', '1', '--single-branch', parsed.cloneUrl, dir],
        { timeout: 60_000, env: { ...env, GIT_TERMINAL_PROMPT: '0' } },
      );
    } catch (err) {
      console.error(err);
      await rm(dir, { recursive: true, force: true });
      throw new Error(`Couldn't load ${parsed.owner}/${parsed.repo}. Check that it exists, is public and isn't huge.`);
    }

    if (this.repos.size >= this.maxRepos) {
      const oldest = this.repos.values().next().value as RepoInfo;
      this.repos.delete(oldest.id);
      await rm(oldest.root, { recursive: true, force: true });
    }

    const info: RepoInfo = {
      id: randomUUID(),
      name: `${parsed.owner}/${parsed.repo}`,
      url: parsed.cloneUrl,
      root: dir,
      clonedAt: new Date().toISOString(),
    };
    this.repos.set(info.id, info);
    return info;
  }
}
