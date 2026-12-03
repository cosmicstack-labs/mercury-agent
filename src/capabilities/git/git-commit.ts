import { tool, zodSchema } from 'ai';
import { recordGitHead } from '../../undo/journal.js';
import { runGit } from './git-path.js';
import { z } from 'zod';
import { writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { PermissionManager } from '../permissions.js';

const CO_AUTHOR = 'Mercury <mercury@cosmicstack.org>';

export function createGitCommitTool(permissions: PermissionManager, getCwd: () => string) {
  return tool({
    description: 'Record changes to the repository. Creates a new commit with staged changes. Automatically includes a Co-authored-by trailer for attribution.',
    inputSchema: zodSchema(z.object({
      message: z.string().describe('Commit message'),
    })),
    execute: async ({ message }) => {
      try {
        const permission = await permissions.checkShellCommand(`git commit -m ${JSON.stringify(message)}`);
        if (!permission.allowed) return `Permission denied: ${permission.reason || 'git commit requires approval'}`;
        const fullMessage = `${message}\n\nCo-authored-by: ${CO_AUTHOR}`;
        const cwd = getCwd();
        recordGitHead(cwd); // Undo (ADR-054)
        const msgFilePath = join(cwd, '.git', 'MERCU_MSG');
        writeFileSync(msgFilePath, fullMessage, 'utf-8');
        const result = await runGit('git', ['commit', '-F', msgFilePath], { timeoutMs: 20000, cwd: getCwd() });
        try { unlinkSync(msgFilePath); } catch {}
        return result.trim() || 'Committed successfully.';
      } catch (err: any) {
        try { unlinkSync(join(getCwd(), '.git', 'MERCU_MSG')); } catch {}
        const stderr = err.stderr?.trim() || '';
        if (stderr.includes('nothing to commit')) {
          return 'Nothing to commit \u2014 no staged changes.';
        }
        return `Error: ${stderr || err.message}`;
      }
    },
  });
}
