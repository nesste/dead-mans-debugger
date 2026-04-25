import { relative } from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import { redact } from './redact.js';

export const ignoredDirs = [
  '.git', 'node_modules', 'dist', 'build', '.next', 'turbo', 'coverage', '.dmd', '.cache', '.vite', 'out', 'target', 'vendor', '__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache'
];

export type FileEvent = { ts: string; event: string; path: string };

export async function startWatcher(repoRoot: string, onEvent: (event: FileEvent) => void): Promise<FSWatcher> {
  const ignored = (path: string) => path.split(/[\\/]/).some((part) => ignoredDirs.includes(part));
  const watcher = watch(repoRoot, {
    ignored,
    ignoreInitial: true,
    persistent: true,
    awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 10 }
  });
  for (const event of ['add', 'change', 'unlink', 'addDir', 'unlinkDir'] as const) {
    watcher.on(event, (path) => {
      onEvent({ ts: new Date().toISOString(), event, path: redact(relative(repoRoot, path) || '.') });
    });
  }
  await new Promise<void>((resolve) => watcher.once('ready', () => resolve()));
  return watcher;
}
