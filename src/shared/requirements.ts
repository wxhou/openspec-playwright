/** OpenSpec Markdown parsing helpers shared by coverage, audit and removal checks. */

/** Markdown lines after removing HTML comments and fenced code blocks. */
export function visibleMarkdownLines(text: string): string[] {
  const source = text.replace(/\r\n?/g, "\n");
  const lines: string[] = [];
  let current = "";
  let i = 0;
  let inComment = false;
  let inlineCode = 0;
  let fence: { char: string; length: number } | null = null;

  const flush = () => {
    if (current.trim()) lines.push(current);
    current = "";
    inlineCode = 0;
  };

  while (i < source.length) {
    if (fence) {
      const lineEnd = source.indexOf("\n", i);
      const end = lineEnd === -1 ? source.length : lineEnd;
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(source.slice(i, end));
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        fence = null;
      }
      i = lineEnd === -1 ? source.length : lineEnd + 1;
      continue;
    }
    const atLineStart = i === 0 || source[i - 1] === "\n";
    if (atLineStart) {
      const lineEnd = source.indexOf("\n", i);
      const end = lineEnd === -1 ? source.length : lineEnd;
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(source.slice(i, end));
      if (open && (open[1][0] === "~" || !open[2].includes("`"))) {
        flush();
        fence = { char: open[1][0], length: open[1].length };
        i = lineEnd === -1 ? source.length : lineEnd + 1;
        continue;
      }
    }
    if (inComment) {
      const close = source.indexOf("-->", i);
      if (close === -1) {
        i = source.length;
        break;
      }
      inComment = false;
      i = close + 3;
      continue;
    }
    if (source[i] === "`") {
      let end = i;
      while (end < source.length && source[end] === "`") end++;
      const ticks = end - i;
      if (inlineCode === 0) inlineCode = ticks;
      else if (inlineCode === ticks) inlineCode = 0;
      current += source.slice(i, end);
      i = end;
      continue;
    }
    if (inlineCode === 0 && source.startsWith("<!--", i)) {
      inComment = true;
      i += 4;
      continue;
    }
    if (source[i] === "\n") flush();
    else current += source[i];
    i++;
  }
  flush();
  return lines;
}

/** OpenSpec drops a trailing `#` run only when whitespace precedes it. */
export function normalizeRequirementTitle(raw: string): string {
  return raw.trim().replace(/\s+#+\s*$/, "").trim();
}

/** Requirement title from an exact `### Requirement:` heading line, or null. */
export function requirementTitleFromLine(line: string): string | null {
  const match = /^ {0,3}###\s+Requirement:\s*(.+)$/.exec(line.trimEnd());
  return match ? normalizeRequirementTitle(match[1]) : null;
}
