# Dead Man's Debugger

Dead Man's Debugger (`dmd`) is a local CLI black-box recorder for risky coding runs. Wrap a command with `dmd run -- ...` and it leaves behind a small evidence bundle: what command ran, what it printed, what files changed, and enough Git state to roll the repo back to the checkpoint it created before the run.

It is built for AI coding agents and developers who want a practical panic button. When an agent gets clever, a refactor goes sideways, or a test-fix loop mutates half the tree, DMD gives you a record of the blast radius instead of asking you to reconstruct it from terminal scrollback and vibes.

DMD is not magic. It is a Git-aware wrapper around a command, plus redacted logs and rollback metadata. The Git status and diffs are the source of truth; the filesystem watcher timeline is advisory.

## What problem does it solve?

AI coding agents are useful, but they can fail messily:

- changing more files than requested;
- printing useful diagnostics that disappear into a long terminal session;
- leaving a repo in an ambiguous state after a failed command;
- making rollback scary because you are not sure which changes are theirs and which are yours.

DMD makes each run inspectable. It records the command, output, file events, before/after Git state, and an offline HTML replay. If the run started clean, it also records a rollback checkpoint so you can return to the pre-run commit state deliberately.

## Requirements

- Node.js 20 or newer
- Git
- A Git repository with at least one commit

DMD refuses to run outside a Git repo. By default it also refuses to start from a dirty working tree, including untracked files, because rollback is only straightforward when the start state is clean.

## Install and development

From this repository:

```sh
npm install
npm run build
```

Run the CLI from source during development:

```sh
npm run dev -- run -- node -e "console.log('hello from dmd')"
npm run dev -- rollback <run-id>
```

Build and link the `dmd` command locally:

```sh
npm run build
npm link

dmd --help
```

Run the test suite:

```sh
npm test
```

Other useful scripts:

```sh
npm run test:watch
npm run dev -- --help
```

## Quickstart

Run a command under DMD:

```sh
dmd run -- npm test
```

Run an AI/codegen command under DMD:

```sh
dmd run -- your-agent-or-script "fix the failing tests"
```

Run a one-off shell command by invoking a shell explicitly:

```sh
dmd run -- sh -c "npm test && npm run build"
```

If the command succeeds, DMD prints a short summary with the exit code, duration, bundle path, replay path, changed-file count, and rollback command. If it fails, the summary goes to stderr and includes changed files plus the rollback hint when rollback is safe.

Example output shape:

```text
DMD: exit 1
Duration: 842ms
Bundle: /path/to/repo/.dmd/runs/20260425133700-k3p9qx
Replay: /path/to/repo/.dmd/runs/20260425133700-k3p9qx/replay.html
Rollback: dmd rollback 20260425133700-k3p9qx
Changed files: src/foo.ts, package.json
Warning: CLI summary suppresses raw logs; inspect redacted bundle artifacts.
```

Open the replay in a browser:

```sh
open .dmd/runs/<run-id>/replay.html
```

On Linux, use `xdg-open`; or just open the file manually.

## How `dmd run -- <command>` works

When you run:

```sh
dmd run -- <command> [args...]
```

DMD does this:

1. Verifies the current directory is inside a Git repo.
2. Reads `git status --porcelain`, ignoring DMD's own `.dmd/` artifacts.
3. Refuses to continue if the repo is dirty, unless you pass `--allow-dirty`.
4. Generates a run id like `20260425133700-k3p9qx`.
5. Creates a lightweight Git tag named `dmd-checkpoint-<run-id>` at the current `HEAD`.
6. Creates a run bundle under `.dmd/runs/<run-id>/`.
7. Starts a filesystem watcher for advisory file-event/timeline data.
8. Spawns the command in the repo root, without a shell unless your command is a shell.
9. Captures stdout and stderr into redacted log files.
10. After the command exits, records final Git status, final diff, changed-file hashes, rollback metadata, and an offline replay.
11. Exits with the wrapped command's exit code.

The `--` matters. It tells the option parser that everything after it belongs to the command you want DMD to run:

```sh
dmd run -- npm test -- --runInBand
```

If you need shell features such as pipes, redirects, glob expansion, `&&`, or environment assignment syntax, invoke a shell yourself:

```sh
dmd run -- sh -c "FOO=bar npm test 2>&1 | tee test.log"
```

## Captured artifacts

Each run writes a bundle to:

```text
.dmd/runs/<run-id>/
```

Current artifacts:

| Artifact | What it contains |
| --- | --- |
| `manifest.json` | Run metadata: schema version, run id, command, timestamps, duration, exit code, repo root, checkpoint tag/head, dirty-start flags, rollback-safety flag, and artifact list. |
| `timeline.jsonl` | Run start/end events and advisory filesystem events. Useful for chronology, not the canonical source of changed files. |
| `stdout.log` | Redacted stdout from the wrapped command. |
| `stderr.log` | Redacted stderr from the wrapped command. |
| `git-status-start.txt` | Starting Git porcelain status, excluding `.dmd/`. Normally empty unless `--allow-dirty` was used. |
| `git-start.patch` | Starting Git diff. Normally empty unless `--allow-dirty` was used. |
| `git-status-end.txt` | Ending Git porcelain status, excluding `.dmd/`. |
| `git-end.patch` | Ending Git diff. Binary patches are replaced with `binary file changed` rather than storing encoded binary payloads. |
| `file-events.jsonl` | Advisory filesystem watcher events observed during the run. |
| `rollback-state.json` | Checkpoint tag, rollback-safety flag, and the recorded end-state used to decide whether rollback is safe. |
| `replay.html` | Offline HTML summary/replay with command, output excerpts, diff/status context, and no external assets. |

DMD applies simple redaction to text artifacts for common API-key/token/password patterns. Treat that as a guardrail, not a security boundary.

## Rollback model

Rollback is intentionally conservative.

For a clean-start run, DMD creates:

```text
dmd-checkpoint-<run-id>
```

pointing at the commit that was `HEAD` before the wrapped command ran.

Then:

```sh
dmd rollback <run-id>
```

conceptually does this:

1. Loads `.dmd/runs/<run-id>/rollback-state.json`.
2. Refuses if the run started dirty, unless `--force` is used.
3. Captures the current tree state.
4. Refuses if the current tree no longer matches the recorded end state for that DMD run. This is meant to avoid deleting unrelated edits you made after the run.
5. Runs a hard reset to the checkpoint tag.
6. Cleans untracked files with `git clean -fd -e .dmd`, preserving DMD's own run bundles.

Use force only when you mean it:

```sh
dmd rollback <run-id> --force
```

`--force` can discard current work. That is the point, and also the danger.

## Dirty-tree runs

By default:

```sh
dmd run -- npm test
```

will refuse to run if tracked or untracked non-DMD files are already dirty.

You can override that:

```sh
dmd run --allow-dirty -- npm test
```

DMD will still record artifacts, but it marks rollback unsafe because it cannot cleanly distinguish pre-existing work from changes made by the wrapped command. Rollback requires `--force` for these runs.

## Limitations and safety notes

- DMD depends on Git. No Git repo, no run.
- Rollback resets to a Git tag at the old `HEAD`; it is not a semantic undo system.
- `dmd rollback` uses `git reset --hard` and `git clean -fd -e .dmd`. It can delete uncommitted work.
- Untracked non-ignored files may be removed by rollback cleanup unless they are under `.dmd/`. Git-ignored files are not removed by the default `git clean -fd -e .dmd` path.
- The file watcher timeline is advisory. Trust `git-status-*` and `git-*.patch` for the actual before/after state.
- Commands are spawned directly, not through a shell. Use `sh -c` when you need shell syntax.
- Redaction is best-effort. Do not intentionally dump secrets into logs and assume DMD made them safe.
- Binary diffs are summarized, not embedded as full Git binary patches.
- DMD stores artifacts inside the repo at `.dmd/runs/`. Decide whether to keep, archive, or ignore that directory for your workflow.

## Typical workflow

```sh
# start clean
git status --short

# record a risky command
dmd run -- npm test

# inspect the bundle if needed
open .dmd/runs/<run-id>/replay.html

# keep good changes
git add .
git commit -m "fix the thing"

# or revert the run if it went sideways
dmd rollback <run-id>
```

DMD is deliberately blunt: record the run, show the evidence, and make the rollback path explicit.
