/** A file from public/, wherever the app is served from: "/" in the desktop app, "/app/" at Mercury Cloud. */
export function asset(name: string): string {
  return `${import.meta.env.BASE_URL}${name}`;
}
