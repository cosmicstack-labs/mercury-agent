import { describe, expect, it } from 'vitest';
import { contentDisposition } from './content-disposition.js';

describe('contentDisposition', () => {
  it('keeps a plain name readable in both forms', () => {
    expect(contentDisposition('inline', 'report.pdf')).toBe(`inline; filename="report.pdf"; filename*=UTF-8''report.pdf`);
  });

  it('gives a header-safe value for a name in any script', () => {
    const value = contentDisposition('attachment', 'تقرير.md');
    expect(new Headers({ 'Content-Disposition': value }).get('Content-Disposition')).toBe(value);
    expect(value).toBe(`attachment; filename="_____.md"; filename*=UTF-8''${encodeURIComponent('تقرير.md')}`);
  });

  it('escapes quotes, backslashes and line breaks', () => {
    expect(contentDisposition('attachment', `a"b\\c\r\n(it's).txt`))
      .toBe(`attachment; filename="a_b_c__(it's).txt"; filename*=UTF-8''a%22b%5Cc%0D%0A%28it%27s%29.txt`);
  });
});
