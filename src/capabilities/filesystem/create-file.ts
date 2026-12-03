import { tool, zodSchema } from 'ai';
import { z } from 'zod';
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import type { PermissionManager } from '../permissions.js';
import { resolveToolPath, type CwdSource } from './resolve-path.js';
import { recordCreation } from '../../undo/journal.js';

export function createCreateFileTool(permissions: PermissionManager, getCwd: CwdSource) {
  return tool({
    description: 'Create a new file with the given content. Also creates parent directories if needed. The path must be within a writable scope.',
    inputSchema: zodSchema(z.object({
      path: z.string().describe('Absolute or relative path for the new file'),
      content: z.string().describe('The content of the new file'),
    })),
    execute: async ({ path, content }) => {
      const resolved = resolveToolPath(path, getCwd);
      const check = await permissions.checkFsAccess(resolved, 'write');
      if (!check.allowed) {
        const parentDir = resolve(resolved, '..');
        return `Error: Permission denied for write access to ${resolved}. Use the approve_scope tool with path="${parentDir}" and mode="write" to request access from the user.`;
      }

      if (existsSync(resolved)) {
        return `Error: File already exists: ${resolved}. Use write_file to modify existing files.`;
      }

      try {
        recordCreation(resolved); // Undo (ADR-054): the file, or the first folder it creates
        const dir = dirname(resolved);
        if (!existsSync(dir)) {
          mkdirSync(dir, { recursive: true });
        }
        writeFileSync(resolved, content, 'utf-8');
        return `Successfully created ${resolved} (${content.length} bytes)`;
      } catch (err: any) {
        return `Error creating file: ${err.message}`;
      }
    },
  });
}