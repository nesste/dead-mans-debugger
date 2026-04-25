#!/usr/bin/env node
import { Command } from 'commander';
import { runCommand } from './commands/run.js';
import { rollbackCommand } from './commands/rollback.js';

const program = new Command();
program
  .name('dmd')
  .description("Dead Man's Debugger: local CLI black box recorder for AI coding agent runs")
  .version('0.1.0');

program
  .command('run')
  .allowUnknownOption(true)
  .argument('[command...]')
  .option('--allow-dirty', 'allow dirty git tree and mark rollback unsafe')
  .description('record a command run: dmd run [--allow-dirty] -- <command...>')
  .action(async (command: string[], options: { allowDirty?: boolean }) => {
    const code = await runCommand(command, options);
    process.exitCode = code;
  });

program
  .command('rollback')
  .argument('<run-id>')
  .option('--force', 'force rollback even when current tree differs or run is unsafe')
  .description('rollback to a DMD checkpoint tag')
  .action(async (runId: string, options: { force?: boolean }) => {
    const code = await rollbackCommand(runId, options);
    process.exitCode = code;
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
