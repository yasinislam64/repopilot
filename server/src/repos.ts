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

    const dir = await mkdtemp(path.join(tmpdir(), 'repopilot-'));
    await exec('git', ['clone', '--depth', '1', '--single-branch', parsed.cloneUrl, dir], {
      timeout: 60_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });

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
