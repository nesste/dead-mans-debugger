import { redact } from './redact.js';

export function printRunSummary(data: {
  exitCode: number;
  durationMs: number;
  runDir: string;
  replayPath: string;
  changedFiles: string[];
  rollbackSafe: boolean;
  runId: string;
}): void {
  const lines: string[] = [];
  const failed = data.exitCode !== 0;
  lines.push(`DMD: exit ${data.exitCode}`);
  lines.push(`Duration: ${data.durationMs}ms`);
  lines.push(`Bundle: ${data.runDir}`);
  lines.push(`Replay: ${data.replayPath}`);
  if (failed) {
    lines.push(`Rollback: ${data.rollbackSafe ? `dmd rollback ${data.runId}` : 'unsafe (dirty start; use --force only if intentional)'}`);
    lines.push(`Changed files: ${data.changedFiles.length ? data.changedFiles.join(', ') : 'none'}`);
    lines.push('Warning: CLI summary suppresses raw logs; inspect redacted bundle artifacts.');
  } else {
    lines.push(`Changed files count: ${data.changedFiles.length}`);
    lines.push(`Rollback: ${data.rollbackSafe ? `dmd rollback ${data.runId}` : 'unsafe'}`);
    lines.push('Warning: watcher timeline is advisory; git status/diff are source of truth.');
  }
  const output = redact(lines.join('\n') + '\n');
  if (failed) process.stderr.write(output);
  else process.stdout.write(output);
}
