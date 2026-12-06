/** http origin for a bind host; IPv6 literals need brackets inside URLs. */
export function serverOrigin(host: string, port: number): string {
  const address = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `http://${address}:${port}`;
}
