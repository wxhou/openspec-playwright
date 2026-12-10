function processInline(text: string): string {
  text = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");
  text = text.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener">$1</a>',
  );
  text = text.replace(/🔴/g, '<span class="prio prio-critical"></span>');
  text = text.replace(/🟡/g, '<span class="prio prio-important"></span>');
  text = text.replace(/⚪/g, '<span class="prio prio-standard"></span>');
  return text;
}

/** Renders the condensed standards Markdown; kept from the pre-rebuild script. */
export function renderMarkdown(md: string): string {
  const lines = md.split("\n");
  let html = "";
  let listDepth = 0;
  const openLi = [false, false, false];

  const closeLists = () => {
    let out = "";
    for (let d = listDepth - 1; d >= 0; d--) {
      if (openLi[d]) {
        out += "</li>\n";
        openLi[d] = false;
      }
      out += "</ul>\n";
    }
    listDepth = 0;
    return out;
  };

  const offset = 1;
  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed === "") {
      html += closeLists();
      continue;
    }

    if (/^#{1,5} /.test(trimmed)) {
      html += closeLists();
      const level = trimmed.match(/^#{1,5} /)![0].length - 1;
      const content = trimmed.slice(level + 1);
      html += `<h${level + offset}>${processInline(content)}</h${level + offset}>\n`;
      continue;
    }

    if (trimmed.startsWith("- ")) {
      const indent = line.length - line.trimStart().length;
      let level = Math.min(Math.floor(indent / 2), 2);
      if (listDepth > 0 && level >= listDepth && !openLi[listDepth - 1]) {
        level = listDepth - 1;
      }
      if (listDepth === 0) {
        html += "<ul>\n";
        listDepth = 1;
        openLi[0] = false;
      }
      while (listDepth > level + 1) {
        if (openLi[listDepth - 1]) {
          html += "</li>\n";
          openLi[listDepth - 1] = false;
        }
        html += "</ul>\n";
        listDepth--;
      }
      while (listDepth < level + 1) {
        html += "<ul>\n";
        listDepth++;
        openLi[listDepth - 1] = false;
      }
      if (openLi[level]) {
        html += "</li>\n";
        openLi[level] = false;
      }
      html += "<li>" + processInline(trimmed.slice(2));
      openLi[level] = true;
      continue;
    }

    html += closeLists();
    html += `<p>${processInline(trimmed)}</p>\n`;
  }

  html += closeLists();
  return html;
}
