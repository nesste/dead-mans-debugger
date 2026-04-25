import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { redact, redactJson } from './redact.js';

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export async function writeRedacted(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, redact(content));
}

export async function appendRedacted(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, redact(content));
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeRedacted(path, `${JSON.stringify(redactJson(value), null, 2)}\n`);
}

export function nowId(): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${stamp}-${rand}`;
}

export function duration(start: bigint): number {
  return Math.round(Number(process.hrtime.bigint() - start) / 1_000_000);
}

export function stripDmdFromPorcelain(status: string): string {
  const lines = status
    .split('\n')
    .filter((line) => line && !line.slice(3).trim().startsWith('.dmd/'));
  return lines.length ? `${lines.join('\n')}\n` : '';
}

export function changedFilesFromPorcelain(status: string): string[] {
  return stripDmdFromPorcelain(status)
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3).trim());
}

export function binarySafePatch(patch: string): string {
  const lines = patch.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] === 'GIT binary patch') {
      out.push('binary file changed');
      while (i + 1 < lines.length && !lines[i + 1]!.startsWith('diff --git ')) i += 1;
      continue;
    }
    out.push(lines[i]!);
  }
  return out.join('\n');
}
