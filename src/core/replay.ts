import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { redact } from './redact.js';

function escapeHtml(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function lines(input: string): string[] {
  return input.length === 0 ? [] : input.replace(/\r\n/g, '\n').split('\n');
}

function firstLast(input: string, n: number): { text: string; omitted: number } {
  const all = lines(redact(input));
  if (all.length <= n * 2) return { text: all.join('\n'), omitted: 0 };
  const omitted = all.length - n * 2;
  return { text: [...all.slice(0, n), `... omitted ${omitted} lines ...`, ...all.slice(-n)].join('\n'), omitted };
}

function excerpt(input: string, max: number): { text: string; omitted: number } {
  const all = lines(redact(input));
  if (all.length <= max) return { text: all.join('\n'), omitted: 0 };
  return { text: [...all.slice(0, max), `... omitted ${all.length - max} lines ...`].join('\n'), omitted: all.length - max };
}

export async function writeReplay(runDir: string, data: {
  runId: string;
  command: string[];
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  endPatch: string;
  startStatus: string;
  endStatus: string;
  rollbackSafe: boolean;
}): Promise<void> {
  const stdout = firstLast(data.stdout, 200);
  const stderr = firstLast(data.stderr, 200);
  const patch = excerpt(data.endPatch, 500);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DMD Replay ${escapeHtml(data.runId)}</title>
<style>
body{margin:0;background:#0b0f14;color:#d8dee9;font:14px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}main{max-width:1100px;margin:0 auto;padding:24px}section{border:1px solid #263241;border-radius:10px;margin:16px 0;background:#111823}h1,h2{color:#fff}h1{font-size:22px}h2{font-size:16px;margin:0;padding:12px 14px;border-bottom:1px solid #263241}pre{white-space:pre-wrap;word-break:break-word;margin:0;padding:14px;overflow:auto}.meta{display:grid;grid-template-columns:160px 1fr;gap:6px 14px}.warn{color:#ffd166}.ok{color:#9ece6a}.fail{color:#f7768e}</style>
</head>
<body><main>
<h1>Dead Man's Debugger replay</h1>
<section><h2>Summary</h2><pre class="meta">run id: ${escapeHtml(data.runId)}
command: ${escapeHtml(redact(data.command.join(' ')))}
exit code: ${escapeHtml(String(data.exitCode))}
duration ms: ${escapeHtml(String(data.durationMs))}
rollback: ${data.rollbackSafe ? 'safe' : 'unsafe'}
note: stdout/stderr display first 200 + last 200 lines only; full redacted logs are available in stdout.log and stderr.log.</pre></section>
<section><h2>Git status start</h2><pre>${escapeHtml(redact(data.startStatus))}</pre></section>
<section><h2>Git status end</h2><pre>${escapeHtml(redact(data.endStatus))}</pre></section>
<section><h2>stdout (first 200 + last 200 lines)</h2><pre>${escapeHtml(stdout.text)}</pre></section>
<section><h2>stderr (first 200 + last 200 lines)</h2><pre>${escapeHtml(stderr.text)}</pre></section>
<section><h2>git-end.patch excerpt (first ~500 lines)</h2><pre>${escapeHtml(patch.text)}</pre></section>
</main></body></html>`;
  await writeFile(join(runDir, 'replay.html'), redact(html));
}
