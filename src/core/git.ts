import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function git(args: string[], cwd: string, allowFailure = false): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, { cwd, maxBuffer: 50 * 1024 * 1024 });
    return { stdout: String(stdout), stderr: String(stderr), code: 0 };
  } catch (error) {
    const err = error as Error & { stdout?: string; stderr?: string; code?: number };
    if (allowFailure) return { stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? err.message), code: err.code ?? 1 };
    throw err;
  }
}

export async function requireGitRepo(cwd: string): Promise<string> {
  const result = await git(['rev-parse', '--show-toplevel'], cwd, true);
  if (result.code !== 0) throw new Error('dmd requires a git repository');
  return result.stdout.trim();
}

export async function head(cwd: string): Promise<string> {
  return (await git(['rev-parse', 'HEAD'], cwd)).stdout.trim();
}

export async function statusPorcelain(cwd: string): Promise<string> {
  return (await git(['status', '--porcelain'], cwd)).stdout;
}

export async function diff(cwd: string, ref?: string): Promise<string> {
  const args = ref ? ['diff', '--binary', ref] : ['diff', '--binary'];
  return (await git(args, cwd)).stdout;
}

export async function createTag(cwd: string, tag: string, target: string): Promise<void> {
  const existing = await git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`], cwd, true);
  if (existing.code === 0) await git(['tag', '-d', tag], cwd);
  await git(['tag', tag, target], cwd);
}

export async function resetHard(cwd: string, ref: string): Promise<void> {
  await git(['reset', '--hard', ref], cwd);
  await git(['clean', '-fd', '-e', '.dmd'], cwd);
}
