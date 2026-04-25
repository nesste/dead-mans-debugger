import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { changedFilesFromPorcelain, stripDmdFromPorcelain } from './artifacts.js';
import { diff, statusPorcelain } from './git.js';
import { redactJson } from './redact.js';

export type TreeState = {
  status: string;
  diff: string;
  files: Record<string, string>;
};

async function hashFile(repoRoot: string, path: string): Promise<string> {
  try {
    const full = join(repoRoot, path);
    const s = await stat(full);
    if (!s.isFile()) return 'not-file';
    const body = await readFile(full);
    return createHash('sha256').update(body).digest('hex');
  } catch {
    return 'missing';
  }
}

export async function captureTreeState(repoRoot: string): Promise<TreeState> {
  const rawStatus = await statusPorcelain(repoRoot);
  const normalizedStatus = stripDmdFromPorcelain(rawStatus);
  const d = await diff(repoRoot);
  const files: Record<string, string> = {};
  for (const path of changedFilesFromPorcelain(normalizedStatus)) {
    if (!path.startsWith('.dmd/')) files[path] = await hashFile(repoRoot, path);
  }
  return redactJson({ status: normalizedStatus, diff: d, files });
}

export async function currentMatchesRecordedEnd(repoRoot: string, current: TreeState, recorded: TreeState): Promise<boolean> {
  if (JSON.stringify(current) === JSON.stringify(recorded)) return true;

  // If the recorded end-state changes were committed after the run, the working tree
  // may be clean while file contents still match the captured DMD end state.
  if (current.status.trim() === '' && current.diff.trim() === '') {
    for (const [path, hash] of Object.entries(recorded.files)) {
      if (await hashFile(repoRoot, path) !== hash) return false;
    }
    return Object.keys(recorded.files).length > 0;
  }

  return false;
}
