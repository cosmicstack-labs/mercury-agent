/**
 * A Content-Disposition header value for any file name. Header values are limited to Latin-1, so a
 * raw name with Arabic, Chinese or an emoji in it makes `new Response` throw. The real name goes in
 * `filename*` (RFC 6266), and `filename` keeps an ASCII stand-in for clients that don't read it.
 */
export function contentDisposition(type: 'inline' | 'attachment', name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
