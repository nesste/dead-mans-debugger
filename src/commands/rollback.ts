import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requireGitRepo, resetHard } from '../core/git.js';
import { captureTreeState, currentMatchesRecordedEnd, TreeState } from '../core/tree-state.js';

export async function rollbackCommand(runId: string | undefined, options: { force?: boolean }): Promise<number> {
  if (!runId) {
    process.stderr.write('dmd rollback requires a run-id\n');
    return 2;
  }

  let repoRoot: string;
  try {
    repoRoot = await requireGitRepo(process.cwd());
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 2;
  }

  const statePath = join(repoRoot, '.dmd', 'runs', runId, 'rollback-state.json');
  let rollbackState: { tag: string; safe: boolean; endState: TreeState };
  try {
    rollbackState = JSON.parse(await readFile(statePath, 'utf8')) as typeof rollbackState;
  } catch {
    process.stderr.write(`No rollback state found for run ${runId}\n`);
    return 2;
  }

  if (!rollbackState.safe && !options.force) {
    process.stderr.write('Rollback is unsafe because this DMD run started from a dirty tree. Re-run with --force only if intentional.\n');
    return 3;
  }

  const current = await captureTreeState(repoRoot);
  if (!options.force && !(await currentMatchesRecordedEnd(repoRoot, current, rollbackState.endState))) {
    process.stderr.write('Rollback refused: current tree differs from recorded DMD run end state. Use --force to discard current changes.\n');
    return 3;
  }

  await resetHard(repoRoot, rollbackState.tag);
  process.stdout.write(`Rolled back to ${rollbackState.tag}\n`);
  return 0;
}
