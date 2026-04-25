import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

const projectRoot = resolve(__dirname, '..');
const cli = join(projectRoot, 'dist/src/cli.js');

async function exec(cmd: string, args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return await new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, FORCE_COLOR: '0' } });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolvePromise({ code: code ?? 1, stdout, stderr }));
  });
}

async function git(cwd: string, ...args: string[]) {
  const result = await exec('git', args, cwd);
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

async function initRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dmd-test-'));
  await git(dir, 'init');
  await git(dir, 'config', 'user.email', 'test@example.com');
  await git(dir, 'config', 'user.name', 'Test User');
  await writeFile(join(dir, 'README.md'), 'start\n');
  await git(dir, 'add', 'README.md');
  await git(dir, 'commit', '-m', 'initial');
  return dir;
}

async function dmd(cwd: string, args: string[]) {
  return exec(process.execPath, [cli, ...args], cwd);
}

async function latestRunDir(repo: string): Promise<string> {
  const base = join(repo, '.dmd/runs');
  const entries = await readdir(base);
  expect(entries.length).toBeGreaterThan(0);
  entries.sort();
  return join(base, entries.at(-1)!);
}

async function read(runDir: string, name: string) {
  return readFile(join(runDir, name), 'utf8');
}

async function expectCompleteBundle(runDir: string) {
  const expected = [
    'manifest.json',
    'timeline.jsonl',
    'stdout.log',
    'stderr.log',
    'git-start.patch',
    'git-end.patch',
    'git-status-start.txt',
    'git-status-end.txt',
    'file-events.jsonl',
    'rollback-state.json',
    'replay.html'
  ];
  for (const file of expected) {
    const fileStat = await stat(join(runDir, file));
    expect(fileStat.isFile(), `${file} should exist`).toBe(true);
  }
}

describe('dmd run', () => {
  let repos: string[] = [];
  beforeEach(() => { repos = []; });
  afterEach(async () => {
    // Temp dirs are intentionally disposable; no cleanup assertion needed.
  });

  it('writes a complete bundle for a successful command without raw CLI log body', async () => {
    const repo = await initRepo(); repos.push(repo);
    const result = await dmd(repo, ['run', '--', 'node', '-e', "require('fs').writeFileSync('ok.txt','hello'); console.log('done')"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('exit 0');
    expect(result.stdout).toContain('Bundle:');
    expect(result.stdout).toContain('Replay:');
    expect(result.stdout).not.toContain('done');
    const runDir = await latestRunDir(repo);
    await expectCompleteBundle(runDir);
    expect(await read(runDir, 'stdout.log')).toContain('done');
    const manifest = JSON.parse(await read(runDir, 'manifest.json'));
    expect(manifest.command).toEqual(['node', '-e', "require('fs').writeFileSync('ok.txt','hello'); console.log('done')"]);
    expect(manifest.env).toBeUndefined();
    expect(manifest.exitCode).toBe(0);
    expect(await read(runDir, 'git-status-end.txt')).toContain('?? ok.txt');
  });

  it('writes a complete bundle and failure summary for a failing command', async () => {
    const repo = await initRepo(); repos.push(repo);
    const result = await dmd(repo, ['run', '--', 'node', '-e', "console.error('bad secret sk-abc123'); process.exit(7)"]);
    expect(result.code).toBe(7);
    expect(result.stdout + result.stderr).toContain('exit 7');
    expect(result.stdout + result.stderr).toContain('dmd rollback');
    expect(result.stdout + result.stderr).not.toContain('sk-abc123');
    const runDir = await latestRunDir(repo);
    await expectCompleteBundle(runDir);
    expect(await read(runDir, 'stderr.log')).toContain('[REDACTED]');
    expect(await read(runDir, 'stderr.log')).not.toContain('sk-abc123');
  });

  it('refuses a dirty repo by default including untracked files', async () => {
    const repo = await initRepo(); repos.push(repo);
    await writeFile(join(repo, 'untracked.txt'), 'dirty');
    const result = await dmd(repo, ['run', '--', 'node', '-e', "console.log('nope')"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('dirty');
    expect(existsSync(join(repo, '.dmd'))).toBe(false);
  });

  it('does not treat its own .dmd artifacts as dirty on later runs', async () => {
    const repo = await initRepo(); repos.push(repo);
    const first = await dmd(repo, ['run', '--', 'node', '-e', "console.log('first')"]);
    expect(first.code).toBe(0);
    expect(await git(repo, 'status', '--porcelain')).toContain('?? .dmd/');
    const second = await dmd(repo, ['run', '--', 'node', '-e', "console.log('second')"]);
    expect(second.code).toBe(0);
    expect(second.stderr).not.toContain('dirty');
    const runDir = await latestRunDir(repo);
    expect(await read(runDir, 'git-status-start.txt')).toBe('');
    expect(await read(runDir, 'git-status-end.txt')).toBe('');
  });

  it('allows dirty repo with --allow-dirty and marks rollback unsafe', async () => {
    const repo = await initRepo(); repos.push(repo);
    await writeFile(join(repo, 'untracked.txt'), 'dirty');
    const result = await dmd(repo, ['run', '--allow-dirty', '--', 'node', '-e', "console.log('ok')"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Rollback: unsafe');
    const runDir = await latestRunDir(repo);
    const rollbackState = JSON.parse(await read(runDir, 'rollback-state.json'));
    expect(rollbackState.safe).toBe(false);
  });

  it('redacts secrets in every text artifact including patches and replay', async () => {
    const repo = await initRepo(); repos.push(repo);
    const secret = 'OPENAI_API_KEY=sk-testsecret ghp_abcdef Bearer abc.def KEY=value AWS_SECRET_ACCESS_KEY=supersecret123 DB_PASSWORD=hunter2';
    const script = `require('fs').writeFileSync('secret.txt', ${JSON.stringify(secret)}); console.log(${JSON.stringify(secret)}); console.error('ANTHROPIC_API_KEY=secret-token')`;
    const result = await dmd(repo, ['run', '--', 'node', '-e', script]);
    expect(result.code).toBe(0);
    const runDir = await latestRunDir(repo);
    const files = await readdir(runDir);
    for (const file of files.filter((f) => !f.endsWith('.json'))) {
      const body = await read(runDir, file);
      expect(body).not.toMatch(/sk-testsecret|ghp_abcdef|Bearer abc\.def|secret-token|KEY=value|supersecret123|hunter2/);
    }
    const manifest = await read(runDir, 'manifest.json');
    expect(manifest).not.toMatch(/OPENAI_API_KEY|ANTHROPIC_API_KEY|process\.env/);
  });

  it('requires a git repository', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dmd-nogit-'));
    const result = await dmd(dir, ['run', '--', 'node', '-e', "console.log('x')"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('git repository');
  });

  it('stores binary patches as binary file changed without encoded payload', async () => {
    const repo = await initRepo(); repos.push(repo);
    await writeFile(join(repo, 'asset.bin'), Buffer.from([0, 1, 2, 3, 4, 5]));
    await git(repo, 'add', 'asset.bin');
    await git(repo, 'commit', '-m', 'binary');
    const script = "require('fs').writeFileSync('asset.bin', Buffer.from([9,8,7,6,5,4,3,2,1,0]))";
    const result = await dmd(repo, ['run', '--', 'node', '-e', script]);
    expect(result.code).toBe(0);
    const runDir = await latestRunDir(repo);
    const patch = await read(runDir, 'git-end.patch');
    expect(patch).toContain('binary file changed');
    expect(patch).not.toContain('GIT binary patch');
    expect(patch).not.toMatch(/^literal /m);
  });

  it('renders offline replay without external assets and caps displayed logs', async () => {
    const repo = await initRepo(); repos.push(repo);
    const result = await dmd(repo, ['run', '--', 'node', '-e', "for(let i=0;i<450;i++) console.log('line-'+i)"]);
    expect(result.code).toBe(0);
    const runDir = await latestRunDir(repo);
    const html = await read(runDir, 'replay.html');
    expect(html).toContain('first 200');
    expect(html).toContain('last 200');
    expect(html).toContain('line-0');
    expect(html).toContain('line-449');
    expect(html).not.toContain('line-225');
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/<script\b/i);
    expect(html).toMatch(/<style>/i);
  });
});

describe('dmd rollback', () => {
  it('resets to checkpoint when current tree matches recorded end state', async () => {
    const repo = await initRepo();
    const result = await dmd(repo, ['run', '--', 'node', '-e', "require('fs').writeFileSync('changed.txt','change')"]);
    expect(result.code).toBe(0);
    const runId = (await readdir(join(repo, '.dmd/runs')))[0];
    await git(repo, 'add', 'changed.txt');
    await git(repo, 'commit', '-m', 'after-run');
    const rb = await dmd(repo, ['rollback', runId]);
    expect(rb.code).toBe(0);
    expect(existsSync(join(repo, 'changed.txt'))).toBe(false);
    expect((await git(repo, 'rev-parse', 'HEAD')).trim()).toBe((await git(repo, 'rev-parse', `dmd-checkpoint-${runId}`)).trim());
  });

  it('refuses rollback when user changed files after run unless forced', async () => {
    const repo = await initRepo();
    const result = await dmd(repo, ['run', '--', 'node', '-e', "require('fs').writeFileSync('changed.txt','change')"]);
    expect(result.code).toBe(0);
    const runId = (await readdir(join(repo, '.dmd/runs')))[0];
    await writeFile(join(repo, 'changed.txt'), 'user edit');
    const refused = await dmd(repo, ['rollback', runId]);
    expect(refused.code).toBe(3);
    expect(refused.stderr).toContain('differs from recorded DMD run end state');
    const forced = await dmd(repo, ['rollback', runId, '--force']);
    expect(forced.code).toBe(0);
    expect(existsSync(join(repo, 'changed.txt'))).toBe(false);
  });
});
