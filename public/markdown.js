function escapeHtml(value) {
  return value.replace(/[&<>'"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#039;", '"': "&quot;" })[char]);
}

function markdownInline(value) {
  let output = escapeHtml(value);
  output = output.replace(/`([^`]+)`/g, "<code>$1</code>");
  output = output.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  output = output.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  output = output.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return output;
}

function splitTableRow(line) {
  let source = line.trim();
  if (source.startsWith("|")) source = source.slice(1);
  if (source.endsWith("|") && !source.endsWith("\\|")) source = source.slice(0, -1);

  const cells = [];
  let cell = "";
  let inCode = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\" && source[index + 1] === "|") {
      cell += "|";
      index += 1;
      continue;
    }
    if (char === "`") inCode = !inCode;
    if (char === "|" && !inCode) {
      cells.push(cell.trim());
      cell = "";
      continue;
    }
    cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

function tableAlignment(cell) {
  const marker = cell.trim();
  if (!/^:?-{3,}:?$/.test(marker)) return null;
  if (marker.startsWith(":") && marker.endsWith(":")) return "center";
  if (marker.endsWith(":")) return "right";
  return "left";
}

function parseTable(lines, startIndex) {
  if (startIndex + 1 >= lines.length || !lines[startIndex].includes("|")) return null;
  const header = splitTableRow(lines[startIndex]);
  const delimiter = splitTableRow(lines[startIndex + 1]);
  if (header.length < 2 || header.length !== delimiter.length) return null;
  const alignments = delimiter.map(tableAlignment);
  if (alignments.some(alignment => !alignment)) return null;

  const rows = [];
  let index = startIndex + 2;
  while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
    const cells = splitTableRow(lines[index]);
    if (cells.length < 2) break;
    rows.push(Array.from({ length: header.length }, (_, cellIndex) => cells[cellIndex] || ""));
    index += 1;
  }

  const cellClass = alignment => alignment === "left" ? "" : ` class="align-${alignment}"`;
  const head = header.map((cell, cellIndex) => `<th scope="col"${cellClass(alignments[cellIndex])}>${markdownInline(cell)}</th>`).join("");
  const body = rows.map(row => `<tr>${row.map((cell, cellIndex) => `<td${cellClass(alignments[cellIndex])}>${markdownInline(cell)}</td>`).join("")}</tr>`).join("");
  return {
    endIndex: index - 1,
    html: `<div class="markdown-table-wrap" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`,
  };
}

export function renderMarkdown(input = "") {
  const lines = String(input).replace(/\r/g, "").split("\n");
  const html = [];
  let paragraph = [];
  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${paragraph.map(markdownInline).join("<br>")}</p>`);
    paragraph = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const codeStart = line.match(/^```([\w+-]*)\s*$/);
    if (codeStart) {
      flushParagraph();
      const code = [];
      index += 1;
      while (index < lines.length && !lines[index].startsWith("```")) { code.push(lines[index]); index += 1; }
      html.push(`<pre><code class="language-${escapeHtml(codeStart[1] || "plain")}">${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }

    const table = parseTable(lines, index);
    if (table) {
      flushParagraph();
      html.push(table.html);
      index = table.endIndex;
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) { flushParagraph(); const level = heading[1].length; html.push(`<h${level}>${markdownInline(heading[2])}</h${level}>`); continue; }
    if (/^[-*+]\s+/.test(line)) {
      flushParagraph(); const items = [];
      while (index < lines.length && /^[-*+]\s+/.test(lines[index])) { items.push(`<li>${markdownInline(lines[index].replace(/^[-*+]\s+/, ""))}</li>`); index += 1; }
      index -= 1; html.push(`<ul>${items.join("")}</ul>`); continue;
    }
    if (!line.trim()) { flushParagraph(); continue; }
    paragraph.push(line);
  }
  flushParagraph();
  return html.join("");
}
