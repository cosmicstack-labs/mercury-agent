import type { Command } from 'commander';
import chalk from 'chalk';
import { describeTask, KEEP_MS, listTasks, recoverJournals, undoneLabel } from '../undo/journal.js';
import { describePlan, describeUndo, planUndo, undoTask } from '../undo/undo.js';
import { sanitizeTerminalText } from '../ui/mercury-transcript.js';
import { logger } from '../utils/logger.js';
import { ask, InputClosedError } from './ask.js';
import { formatAgo } from './devices-cli.js';

export function registerUndoCli(program: Command): void {
  const undo = program
    .command('undo <task-id>')
    .description('Undo what a task changed (`mercury undo list` shows the tasks)')
    .option('-y, --yes', 'Undo without asking')
    .action(async (id: string, opts: { yes?: boolean }) => {
      finishCrashedTasks();
      const plan = planUndo(id);
      if ('error' in plan) return fail(plan.error);
      console.log('');
      print(describePlan(plan));
      console.log('');
      if (!opts.yes && !(await confirmUndo())) return;
      const report = undoTask(id);
      if ('error' in report) return fail(report.error);
      print(describeUndo(report));
      console.log('');
    });

  undo
    .command('list')
    .description('List the tasks of the last two weeks that changed files, newest first')
    .action(() => {
      finishCrashedTasks();
      const now = Date.now();
      const tasks = listTasks().filter((t) => now - t.startedAt <= KEEP_MS);
      console.log('');
      if (tasks.length === 0) {
        console.log(chalk.dim('  Nothing to undo: no task changed files in the last two weeks.'));
        console.log('');
        return;
      }
      for (const t of tasks) {
        const title = sanitizeTerminalText(t.title).slice(0, 60);
        const ago = formatAgo(new Date(t.startedAt).toISOString());
        console.log(`  ${chalk.white(t.id)}  ${title}` + chalk.dim(`  · ${describeTask(t)} · ${ago}${t.undoneAt ? ` · ${undoneLabel(t)}` : ''}`));
      }
      console.log('');
      console.log(chalk.dim('  Undo one with: mercury undo <task-id>'));
      console.log('');
    });
}

function finishCrashedTasks(): void {
  try {
    recoverJournals();
  } catch (err) {
    logger.debug({ err }, 'Undo: could not finish crashed tasks');
  }
}

async function confirmUndo(): Promise<boolean> {
  try {
    const answer = (await ask(chalk.white('  Undo? (y/N): '))).toLowerCase();
    console.log('');
    if (answer === 'y' || answer === 'yes') return true;
    console.log(chalk.dim('  Nothing was changed.'));
    console.log('');
  } catch (err) {
    if (!(err instanceof InputClosedError)) throw err;
    console.log('');
    fail('No answer came in, so nothing was changed. Run it again in a terminal, or add --yes.');
  }
  return false;
}

function print(text: string): void {
  for (const line of sanitizeTerminalText(text).split('\n')) console.log(`  ${line}`);
}

function fail(message: string): void {
  console.error(chalk.red(`  ✗ ${message}`));
  process.exitCode = 1;
}
