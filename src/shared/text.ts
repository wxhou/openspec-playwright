/** Normalize CRLF to LF so content comparisons are newline-agnostic. */
export function normalizeEol(content: string): string {
  return content.replace(/\r\n/g, "\n");
}
