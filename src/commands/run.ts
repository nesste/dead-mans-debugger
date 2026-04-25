import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { appendRedacted, binarySafePatch, changedFilesFromPorcelain, duration, ensureDir, nowId, stripDmdFromPorcelain, writeJson, writeRedacted } from '../core/artifacts.js';
import { createTag, diff, head, requireGitRepo, statusPorcelain } from '../core/git.js';
import { redact } from '../core/redact.js';
import { writeReplay } from '../core/replay.js';
import { printRunSummary } from '../core/summary.js';
import { captureTreeState } from '../core/tree-state.js';
import { startWatcher } from '../core/watcher.js';

export async function runCommand(command: string[], options: { allowDirty?: boolean }): Promise<number> {
  if (command.length === 0) {
    process.stderr.write('dmd run requires a command after --\n');
    return 2;
  }

  let repoRoot: string;
  try {
    repoRoot = await requireGitRepo(process.cwd());
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 2;
  }

  const rawStartStatus = await statusPorcelain(repoRoot);
  const startStatus = stripDmdFromPorcelain(rawStartStatus);
  const dirty = startStatus.trim().length > 0;
  if (dirty && !options.allowDirty) {
    process.stderr.write('dmd refuses to run on a dirty git tree; untracked files count dirty. Use --allow-dirty to record anyway.\n');
    return 2;
  }

  const runId = nowId();
  const tag = `dmd-checkpoint-${runId}`;
  const startHead = await head(repoRoot);
  await createTag(repoRoot, tag, startHead);

  const runDir = join(repoRoot, '.dmd', 'runs', runId);
  await ensureDir(runDir);
  const startTime = new Date().toISOString();
  const timer = process.hrtime.bigint();
  const stdoutPath = join(runDir, 'stdout.log');
  const stderrPath = join(runDir, 'stderr.log');
  const fileEventsPath = join(runDir, 'file-events.jsonl');
  const timelinePath = join(runDir, 'timeline.jsonl');

  await writeRedacted(stdoutPath, '');
  await writeRedacted(stderrPath, '');
  await writeRedacted(fileEventsPath, '');
  await appendRedacted(timelinePath, `${JSON.stringify({ ts: startTime, event: 'run-start', command: redact(command.join(' ')), advisory: true })}\n`);
  await writeRedacted(join(runDir, 'git-status-start.txt'), startStatus);
  await writeRedacted(join(runDir, 'git-start.patch'), binarySafePatch(await diff(repoRoot)));

  const watcher = await startWatcher(repoRoot, (event) => {
    const line = `${JSON.stringify(event)}\n`;
    void appendRedacted(fileEventsPath, line);
    void appendRedacted(timelinePath, `${JSON.stringify({ ...event, advisory: true })}\n`);
  });

  let stdout = '';
  let stderr = '';
  const child = spawn(command[0]!, command.slice(1), { cwd: repoRoot, shell: false, env: process.env });
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    stdout += chunk;
    void appendRedacted(stdoutPath, chunk);
  });
  child.stderr?.on('data', (chunk: string) => {
    stderr += chunk;
    void appendRedacted(stderrPath, chunk);
  });

  const exitCode = await new Promise<number>((resolve) => {
    child.on('error', async (error) => {
      const message = `Failed to start command: ${error.message}\n`;
      stderr += message;
      await appendRedacted(stderrPath, message);
      resolve(127);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });

  await watcher.close();
  const durationMs = duration(timer);
  const endStatus = stripDmdFromPorcelain(await statusPorcelain(repoRoot));
  const endPatch = binarySafePatch(await diff(repoRoot));
  const endState = await captureTreeState(repoRoot);
  const rollbackSafe = !dirty;
  const changedFiles = changedFilesFromPorcelain(endStatus);

  await appendRedacted(timelinePath, `${JSON.stringify({ ts: new Date().toISOString(), event: 'run-end', exitCode, durationMs, advisory: true })}\n`);
  await writeRedacted(join(runDir, 'git-status-end.txt'), endStatus);
  await writeRedacted(join(runDir, 'git-end.patch'), endPatch);
  await writeJson(join(runDir, 'rollback-state.json'), {
    runId,
    tag,
    checkpointHead: startHead,
    safe: rollbackSafe,
    endState
  });
  await writeJson(join(runDir, 'manifest.json'), {
    schemaVersion: 1,
    product: 'dead-mans-debugger',
    runId,
    command,
    startTime,
    endTime: new Date().toISOString(),
    durationMs,
    exitCode,
    repoRoot,
    checkpointTag: tag,
    checkpointHead: startHead,
    dirtyStart: dirty,
    allowDirty: Boolean(options.allowDirty),
    rollbackSafe,
    artifacts: [
      'manifest.json', 'timeline.jsonl', 'stdout.log', 'stderr.log', 'git-start.patch', 'git-end.patch', 'git-status-start.txt', 'git-status-end.txt', 'file-events.jsonl', 'rollback-state.json', 'replay.html'
    ]
  });
  await writeReplay(runDir, { runId, command, exitCode, durationMs, stdout, stderr, endPatch, startStatus, endStatus, rollbackSafe });

  printRunSummary({ exitCode, durationMs, runDir, replayPath: join(runDir, 'replay.html'), changedFiles, rollbackSafe, runId });
  return exitCode;
}
