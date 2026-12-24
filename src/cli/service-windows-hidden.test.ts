import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildWindowsTaskXml,
  encodeWindowsTaskXml,
  hiddenLaunchArguments,
  isHiddenWindowsTaskXml,
  parseWindowsTaskXml,
  readTaskXmlFile,
  windowsPowerShellPath,
} from './service.js';

const ARGS = [
  'C:\\Program Files\\nodejs\\node.exe',
  "C:\\Users\\Jane O'Brien\\AppData\\Roaming\\npm\\node_modules\\@cosmicstack\\mercury-agent\\dist\\index.js",
  'start',
  '--daemon',
];
const LOG = "C:\\Users\\Jane O'Brien\\.mercury\\daemon.log";

describe('the Windows logon task starts Mercury with a hidden window', () => {
  const xml = buildWindowsTaskXml(ARGS, { workingDirectory: 'C:\\Users\\Jane O\'Brien', logFile: LOG });

  it('runs Windows PowerShell hidden, with the log going to daemon.log', () => {
    expect(xml).toContain(`<Command>${windowsPowerShellPath({ SystemRoot: 'C:\\Windows' })}</Command>`);
    expect(xml).toContain('-NoProfile -NonInteractive -WindowStyle Hidden -Command');
    expect(xml).toContain("$env:MERCURY_LOG_FILE='C:\\Users\\Jane O''Brien\\.mercury\\daemon.log'");
    expect(xml).toContain('exit $LASTEXITCODE');
    // Still crash-restarted by Task Scheduler and never killed after 72 hours.
    expect(xml).toMatch(/<RestartOnFailure>\s*<Interval>PT1M<\/Interval>/);
    expect(xml).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>');
  });

  it('reads back the Mercury it launches, so the stale-service check keeps working', () => {
    expect(parseWindowsTaskXml(xml)).toEqual(ARGS);
  });

  it('tells the hidden format from the old one, which started node.exe in a visible console', () => {
    expect(isHiddenWindowsTaskXml(xml)).toBe(true);
    expect(isHiddenWindowsTaskXml(buildWindowsTaskXml(ARGS, { workingDirectory: 'C:\\' }))).toBe(false);
  });

  it('reads the saved task file, which is UTF-16 with a BOM', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-task-xml-'));
    try {
      const file = join(dir, 'task.xml');
      writeFileSync(file, encodeWindowsTaskXml(xml));
      expect(readTaskXmlFile(file)).toBe(xml);
      expect(parseWindowsTaskXml(readTaskXmlFile(file))).toEqual(ARGS);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// The real thing on a Windows machine (CI): the exact command line Task
// Scheduler runs, against a stand-in for Mercury in a path with a space and
// an apostrophe. It must receive its arguments intact, see the log path, and
// hand its exit code back so restart-on-failure notices a crash.
describe.runIf(process.platform === 'win32')('the hidden launch on Windows', () => {
  it('passes the arguments, the log path and the exit code through PowerShell', () => {
    const dir = mkdtempSync(join(tmpdir(), "mercury hidden O'Brien-"));
    try {
      const marker = join(dir, 'marker.json');
      const script = join(dir, 'fake mercury.js');
      writeFileSync(script, `require('fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ argv: process.argv.slice(2), log: process.env.MERCURY_LOG_FILE })); process.exit(3);`);
      const log = join(dir, 'daemon.log');
      const result = spawnSync(windowsPowerShellPath(), [hiddenLaunchArguments([process.execPath, script, 'start', '--daemon'], log)], {
        windowsVerbatimArguments: true,
        windowsHide: true,
        timeout: 60_000,
      });
      expect(result.status).toBe(3);
      expect(JSON.parse(readFileSync(marker, 'utf-8'))).toEqual({ argv: ['start', '--daemon'], log });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
