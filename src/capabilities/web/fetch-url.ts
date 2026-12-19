import { tool, zodSchema } from 'ai';
import { z } from 'zod';
import { guardedFetch } from '../../utils/ssrf.js';
import { formatResults, searchQueryFromUrl, webSearch } from './web-search.js';

const MAX_CONTENT_LENGTH = 15000;
const FETCH_TIMEOUT_MS = 30000;

// Decoded bytes we are willing to hold for one page. A small gzip body can expand thousands of
// times its size, so this cap has to apply to what arrives, not to what is finally shown: reading
// the whole body first lets a decompression bomb exhaust memory before any truncation (#227).
const MAX_BODY_BYTES = 4 * 1024 * 1024;

// Brotli is deliberately not requested: CVE-2026-111497 is a flaw in the Brotli decoder, and
// nothing here needs the extra ratio (#227). gzip and deflate are still auto-decoded by fetch.
export const FETCH_HEADERS = {
  'User-Agent': 'Mercury-Agent/0.1.0',
  Accept: 'text/html,application/json,text/plain',
  'Accept-Encoding': 'gzip, deflate',
};

/** Read at most *limit* decoded bytes, then stop pulling and release the stream. */
export async function readCappedBody(resp: Response, limit: number): Promise<string> {
  if (!resp.body) return '';
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const room = limit - total;
      const slice = value.byteLength > room ? value.subarray(0, room) : value;
      chunks.push(slice);
      total += slice.byteLength;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* the body was already released */
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function resolveUrl(src: string, baseUrl: string): string {
  try {
    return new URL(src, baseUrl).href;
  } catch {
    return src;
  }
}

function extractSrcsetUrl(srcset: string): string | null {
  const first = srcset.split(',')[0]?.trim().split(/\s+/)[0];
  return first || null;
}

function stripHtml(html: string, preserveImages = false, pageUrl = ''): string {
  let text = html;

  text = text.replace(/<script[\s\S]*?<\/script>/gi, '');
  text = text.replace(/<style[\s\S]*?<\/style>/gi, '');
  text = text.replace(/<nav[\s\S]*?<\/nav>/gi, '');
  text = text.replace(/<footer[\s\S]*?<\/footer>/gi, '');
  text = text.replace(/<header[\s\S]*?<\/header>/gi, '');

  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/p>/gi, '\n');
  text = text.replace(/<\/h[1-6]>/gi, '\n');
  text = text.replace(/<\/li>/gi, '\n');
  text = text.replace(/<\/div>/gi, '\n');
  text = text.replace(/<hr\s*\/?>/gi, '\n---\n');

  text = text.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)');
  // Only preserve images as markdown when research mode is active, so normal
  // fetches stay lean. Otherwise strip to a compact text placeholder.
  if (preserveImages) {
    text = text.replace(/<img[^>]*>/gi, (match) => {
      const getAttr = (name: string): string | null => {
        const m = match.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
        return m ? m[1] : null;
      };
      let src = getAttr('src') || getAttr('data-src') || getAttr('data-lazy-src') || '';
      if (!src) {
        const srcset = getAttr('srcset') || getAttr('data-srcset');
        if (srcset) {
          const extracted = extractSrcsetUrl(srcset);
          if (extracted) src = extracted;
        }
      }
      const alt = getAttr('alt') || '';
      if (!src || /1x1|pixel|spacer|blank/i.test(src)) return '';
      if (pageUrl) src = resolveUrl(src, pageUrl);
      return `\n\n![${alt}](${src})\n\n`;
    });
    text = text.replace(/<source[^>]*srcset="([^"]*)"[^>]*>/gi, (match, srcset: string) => {
      const src = extractSrcsetUrl(srcset);
      if (!src || /1x1|pixel|spacer|blank/i.test(src)) return '';
      const resolved = pageUrl ? resolveUrl(src, pageUrl) : src;
      return `\n\n![](${resolved})\n\n`;
    });
  } else {
    text = text.replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, '[image: $1]');
    text = text.replace(/<img[^>]*>/gi, '');
  }
  text = text.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');
  text = text.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, '\n```\n$1\n```\n');
  text = text.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**');
  text = text.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*');

  text = text.replace(/<[^>]+>/g, '');

  text = text.replace(/&amp;/g, '&');
  text = text.replace(/&lt;/g, '<');
  text = text.replace(/&gt;/g, '>');
  text = text.replace(/&quot;/g, '"');
  text = text.replace(/&#39;/g, "'");
  text = text.replace(/&nbsp;/g, ' ');

  text = text.replace(/\n{3,}/g, '\n\n');
  text = text.trim();

  return text;
}

export function createFetchUrlTool(opts: { isResearchMode: () => boolean } = { isResearchMode: () => false }) {
  return tool({
    description: 'Fetch a URL and return its content as markdown. Private/internal network addresses are blocked (SSRF protection). In research mode, images from the page are preserved as ![alt](url) with absolute URLs so they can be embedded in research articles. Useful for reading documentation, news articles, APIs, or web pages.',
    inputSchema: zodSchema(z.object({
      url: z.string().describe('The URL to fetch (public http/https only)'),
      format: z.enum(['text', 'markdown']).optional().describe('Output format (default: markdown)'),
    })),
    execute: async ({ url, format }) => {
      const outputFormat = format ?? 'markdown';
      const preserveImages = opts.isResearchMode();

      // A search-engine results page (DuckDuckGo, Google, Bing…) answers a
      // bot with a challenge or a wall of markup. Old skills still send the
      // model there, so run the query through web_search instead.
      const searchQuery = searchQueryFromUrl(url);
      if (searchQuery) {
        try {
          const { results, engine } = await webSearch(searchQuery, { max: 8 });
          return `${formatResults(results, engine, searchQuery, 'web')}\n\n(Search pages block automated reads, so this came from web_search. Call web_search directly next time; use fetch_url on a result link to read it.)`;
        } catch (err) {
          return `Error: search pages block automated reads, and web_search failed too: ${(err as Error).message}`;
        }
      }

      // The timer has to outlive the body read: a server that sends headers and then stalls
      // would otherwise hold the turn open forever.
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const resp = await guardedFetch(url, controller.signal, FETCH_HEADERS);

        if (!resp.ok) {
          return `HTTP ${resp.status} ${resp.statusText} for ${url}`;
        }

        const contentType = resp.headers.get('content-type') || '';
        const body = await readCappedBody(resp, MAX_BODY_BYTES);

        if (contentType.includes('application/json')) {
          try {
            const json = JSON.parse(body);
            const formatted = JSON.stringify(json, null, 2);
            return formatted.length > MAX_CONTENT_LENGTH
              ? formatted.slice(0, MAX_CONTENT_LENGTH) + '\n... (truncated)'
              : formatted;
          } catch {
            return body.slice(0, MAX_CONTENT_LENGTH);
          }
        }

        if (contentType.includes('text/html') && outputFormat === 'markdown') {
          const text = stripHtml(body, preserveImages, url);
          return text.length > MAX_CONTENT_LENGTH
            ? text.slice(0, MAX_CONTENT_LENGTH) + '\n... (truncated)'
            : text;
        }

        return body.length > MAX_CONTENT_LENGTH
          ? body.slice(0, MAX_CONTENT_LENGTH) + '\n... (truncated)'
          : body;
      } catch (err: any) {
        if (err.name === 'AbortError') {
          return `Request to ${url} timed out after ${FETCH_TIMEOUT_MS / 1000} seconds.`;
        }
        return `Error fetching ${url}: ${err.message}`;
      } finally {
        clearTimeout(timeout);
      }
    },
  });
}