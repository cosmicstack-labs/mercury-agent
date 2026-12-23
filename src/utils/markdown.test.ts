import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown.js';

describe('renderMarkdown lists', () => {
  it.each([0, 4])('keeps an ordered list starting at %i', (start) => {
    const source = `${start}. Continue\n${start + 1}. Finish`;
    const lines = stripVTControlCharacters(renderMarkdown(source)).trim().split('\n');
    expect(lines.map((line) => line.trim())).toEqual(source.split('\n'));
  });

  it('keeps nested numbering separate from the outer bullets', () => {
    const text = stripVTControlCharacters(renderMarkdown('- Steps\n  3. Check\n  4. Done'));
    expect(text).toContain('• Steps');
    expect(text).toContain('3. Check');
    expect(text).toContain('4. Done');
  });
});
