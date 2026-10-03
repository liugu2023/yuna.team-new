// 终端 Markdown 渲染：覆盖站点文章实际用到的子集（标题、列表、代码块、表格、引用、图片、链接、强调）。
// 目标是“读得下去”，不是完整实现 Markdown 规范。
import { displayWidth, padEndWidth, style, wrapText } from "./ui.js";
import { resolveSafeLink } from "./links.js";

export interface MarkdownOptions {
  /** 当前文章的完整页面地址，用于解析附件、站内链接及锚点。 */
  pageUrl?: string;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#(?:[xX][0-9a-fA-F]+|[0-9]+)|[a-zA-Z]+);/g, (match, code: string) => {
    if (code.startsWith("#")) {
      const point = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
      // 不可信文章可以包含溢出值、空字符或代理项；保留原文，避免阅读过程抛 RangeError。
      if (!Number.isInteger(point) || point <= 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return match;
      return String.fromCodePoint(point);
    }
    return ENTITIES[code] ?? match;
  });
}

/** Match each code span with the next backtick run of exactly the same length. */
function protectInlineCode(text: string, protect: (value: string) => string): string {
  const fences = [...text.matchAll(/`+/g)];
  const nextByLength = new Map<number, number>();
  const closingIndexes: number[] = [];
  for (let index = fences.length - 1; index >= 0; index--) {
    const length = fences[index]![0].length;
    closingIndexes[index] = nextByLength.get(length) ?? -1;
    nextByLength.set(length, index);
  }
  const pieces: string[] = [];
  let cursor = 0;
  for (let index = 0; index < fences.length; index++) {
    const closingIndex = closingIndexes[index]!;
    if (closingIndex < 0) continue;
    const opening = fences[index]!;
    const closing = fences[closingIndex]!;
    pieces.push(text.slice(cursor, opening.index), protect(text.slice(opening.index + opening[0].length, closing.index)));
    cursor = closing.index + closing[0].length;
    index = closingIndex;
  }
  pieces.push(text.slice(cursor));
  return pieces.join("");
}

/** 行内格式：代码、链接、图片、粗斜体、删除线。 */
export function inlineMarkdown(text: string, options: MarkdownOptions = {}): string {
  const literals: string[] = [];
  const protect = (value: string): string => {
    literals.push(value);
    return `\u0000${literals.length - 1}\u0000`;
  };
  const linkUrl = (value: string): string => {
    const raw = decodeEntities(value).trim();
    const resolved = resolveSafeLink(raw, options.pageUrl ?? "https://example.invalid", options.pageUrl ?? "/");
    if (!resolved) return "";
    // 无文章地址的调用仍保留相对地址，兼容原有渲染器用法。
    return options.pageUrl || /^[a-z][a-z\d+.-]*:/i.test(raw) ? resolved : raw;
  };
  const renderLink = (label: string, value: string): string => {
    const url = linkUrl(value);
    if (!url) return label;
    if (!label) return style.dim(`‹${protect(url)}›`);
    if (label === url) return style.underline(protect(url));
    return `${style.underline(label)} ${style.dim(`‹${protect(url)}›`)}`;
  };
  const renderImage = (alt: string, value: string): string => {
    const url = linkUrl(value);
    return style.dim(`${alt ? `[图片：${alt}]` : "[图片]"}${url ? ` ‹${protect(url)}›` : ""}`);
  };

  // 代码先于实体和链接解析保护；示例中的 HTML、Markdown 和 &amp; 必须保持原样。
  let out = protectInlineCode(text, code => protect(style.cyan(code)));
  out = decodeEntities(out);
  out = out.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_match, url: string) => style.dim(protect(linkUrl(url))));
  out = out.replace(/<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>/g, (_match, email: string) => style.dim(protect(email)));
  // 站点文章里混着原生 HTML 链接（<a class="link-button" href="…">文字</a>）。
  // 如果先做去标签，href 会连地址一起被吃掉，所以这里先把链接还原成「文字 ‹地址›」。
  out = out.replace(/<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_match, rawUrl: string, rawLabel: string) => {
    const label = decodeEntities(rawLabel.replace(/<[^>]+>/g, "")).trim();
    return renderLink(label, rawUrl);
  });
  out = out.replace(/<img\b([^>]*)>/gi, (_match, attrs: string) => {
    const alt = decodeEntities(attrs.match(/\balt=["']([^"']*)["']/i)?.[1] ?? "").trim();
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1] ?? "";
    return renderImage(alt, src);
  });
  out = out.replace(/<br\s*\/?>/gi, "\n");
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_match, alt: string, url: string) =>
    renderImage(alt, url),
  );
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_match, label: string, url: string) => {
    return renderLink(decodeEntities(label), url);
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, (_match, value: string) => style.bold(value));
  out = out.replace(/__([^_]+)__/g, (_match, value: string) => style.bold(value));
  out = out.replace(/(^|[^*\w])\*([^*\n]+)\*/g, (_match, prefix: string, value: string) => `${prefix}${style.italic(value)}`);
  out = out.replace(/(^|[^_\w])_([^_\n]+)_/g, (_match, prefix: string, value: string) => `${prefix}${style.italic(value)}`);
  out = out.replace(/~~([^~]+)~~/g, (_match, value: string) => style.dim(value));
  out = out.replace(/<[^>]+>/g, "");
  out = out.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => literals[Number(index)] ?? "");
  return out;
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isDelimiterRow(line: string): boolean {
  return line.includes("-") && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line);
}

export function renderMarkdown(source: string, width: number, options: MarkdownOptions = {}): string {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  const push = (line = ""): void => {
    out.push(line);
  };
  const pushWrapped = (text: string, indent = "  "): void => {
    for (const line of wrapText(text, width, indent)) push(line);
  };
  const pushListItem = (prefix: string, content: string): void => {
    const room = Math.max(8, width - displayWidth(prefix) - displayWidth("  "));
    const wrapped = wrapText(content, room, "");
    const hanging = " ".repeat(displayWidth(prefix) + 2);
    wrapped.forEach((line, position) => push(position === 0 ? `  ${prefix}${line}` : hanging + line));
  };
  const pushTable = (header: string[], rows: string[][]): void => {
    const render = (row: string[]): string[] => header.map((_cell, index) => inlineMarkdown((row[index] ?? "").trim(), options));
    const head = render(header);
    const body = rows.map(render);
    const widths = head.map((value, index) =>
      Math.max(displayWidth(value), ...body.map((row) => displayWidth(row[index] ?? "")), 2),
    );
    const gap = 3;
    const limit = Math.max(1, width - 4);
    let total = widths.reduce((sum, value) => sum + value, 0) + (widths.length - 1) * gap;
    while (total > limit && widths.some((value) => value > 6)) {
      const widest = widths.indexOf(Math.max(...widths));
      widths[widest] = (widths[widest] ?? 6) - 1;
      total = widths.reduce((sum, value) => sum + value, 0) + (widths.length - 1) * gap;
    }
    if (total > limit) {
      // 列太多时逐字段展示，窄终端也能读完每个值。
      for (const row of body.length ? body : [head.map(() => "")]) {
        head.forEach((label, column) => {
          pushWrapped(style.bold(label));
          pushWrapped(row[column] ?? "", "    ");
        });
        push();
      }
      return;
    }
    const pushRow = (row: string[], bold = false): void => {
      const cells = row.map((value, column) => wrapText(value, widths[column] ?? 8));
      const height = Math.max(1, ...cells.map((cell) => cell.length));
      for (let line = 0; line < height; line++) {
        const pieces = cells.map((cell, column) => {
          const padded = padEndWidth(cell[line] ?? "", widths[column] ?? 8);
          return bold ? style.bold(padded) : padded;
        });
        push(("  " + pieces.join(style.dim(" │ "))).trimEnd());
      }
    };
    pushRow(head, true);
    push("  " + widths.map((value) => style.dim("─".repeat(value))).join(style.dim("─┼─")));
    for (const row of body) pushRow(row);
  };

  let index = 0;
  while (index < lines.length) {
    const raw = lines[index] ?? "";
    const line = raw.trim();

    if (!line) {
      if (out.length && out[out.length - 1] !== "") push("");
      index++;
      continue;
    }

    const fence = line.match(/^(```+|~~~+)\s*(\S*)/);
    if (fence) {
      const marker = fence[1] ?? "```";
      const closingFence = new RegExp(`^${marker[0]}{${marker.length},}\\s*$`);
      const language = fence[2] ?? "";
      index++;
      const block: string[] = [];
      while (index < lines.length && !closingFence.test((lines[index] ?? "").trim())) {
        block.push(lines[index] ?? "");
        index++;
      }
      index++;
      if (language) push(style.dim(`  ${language}`));
      // 保留完整代码和空白，让终端自然换行；截断或插入换行都会损坏可复制的命令。
      for (const code of block) push(style.dim(`  │ ${code}`));
      push("");
      continue;
    }

    // ::: tip / info / note / warning / danger 容器块（站点文章常用的提示块）。
    // 两种写法都支持：`::: warning 标题` + 正文 + `:::`，以及单行 `::: tip 正文 :::`。
    if (line.startsWith(":::")) {
      const rest = line.replace(/^:::\s*/, "");
      const inlineClosed = /\s*:::\s*$/.test(rest);
      let head = inlineClosed ? rest.replace(/\s*:::\s*$/, "") : rest;
      const typeMatch = head.match(/^([A-Za-z][\w-]*)\b\s*(.*)$/);
      const type = (typeMatch?.[1] ?? "").toLocaleLowerCase();
      head = (typeMatch?.[2] ?? head).trim();
      const inner: string[] = [];
      if (inlineClosed) {
        inner.push(head);
        head = "";
      } else {
        index += 1;
        while (index < lines.length && (lines[index] ?? "").trim() !== ":::") {
          inner.push(lines[index] ?? "");
          index += 1;
        }
      }
      index += 1;

      const label = [type || "提示", head].filter(Boolean).join(" · ");
      const paint =
        type === "danger"
          ? style.red
          : type === "warning"
            ? style.yellow
            : type === "tip"
              ? style.green
              : type === "info"
                ? style.brand
                : style.dim;
      push("  " + style.dim("┌ ") + paint(label));
      const body = renderMarkdown(inner.join("\n"), Math.max(16, width - 4), options);
      for (const bodyLine of body.split("\n")) {
        push(bodyLine.trim() ? `  ${style.dim("│")} ${bodyLine.replace(/^ {1,2}/, "")}` : `  ${style.dim("│")}`);
      }
      push("  " + style.dim("└"));
      push("");
      continue;
    }

    if (line.includes("|") && index + 1 < lines.length && isDelimiterRow(lines[index + 1] ?? "")) {
      const header = splitRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && (lines[index] ?? "").includes("|") && (lines[index] ?? "").trim()) {
        rows.push(splitRow(lines[index] ?? ""));
        index++;
      }
      pushTable(header, rows);
      push("");
      continue;
    }

    if (/^([-*_])(\s*\1){2,}$/.test(line)) {
      push("  " + style.dim("─".repeat(Math.min(48, Math.max(8, width - 4)))));
      push("");
      index++;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      const text = inlineMarkdown((heading[2] ?? "").replace(/\s*#+\s*$/, ""), options);
      push("");
      if (level === 1) {
        pushWrapped(style.bold(style.brand(text)));
        push("  " + style.dim("─".repeat(Math.min(displayWidth(text) + 2, Math.max(8, width - 4)))));
      } else if (level === 2) {
        pushWrapped(style.bold(style.brand(text)));
      } else if (level === 3) {
        pushWrapped(style.bold(text));
      } else {
        pushWrapped(style.bold(style.dim(text)));
      }
      push("");
      index++;
      continue;
    }

    if (line.startsWith(">")) {
      const parts: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trim().startsWith(">")) {
        parts.push((lines[index] ?? "").trim().replace(/^>\s?/, ""));
        index++;
      }
      for (const wrapped of wrapText(inlineMarkdown(parts.join(" "), options), Math.max(1, width - 4))) {
        push(`${style.dim("  │")} ${wrapped}`);
      }
      push("");
      continue;
    }

    const item = raw.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (item) {
      const depth = Math.min(Math.floor((item[1] ?? "").length / 2), 4);
      const ordered = /^\d/.test(item[2] ?? "");
      const marker = ordered ? `${(item[2] ?? "").replace(/[.)]$/, "")}.` : "•";
      pushListItem(`${"  ".repeat(depth)}${marker} `, inlineMarkdown(item[3] ?? "", options));
      index++;
      continue;
    }

    const buffer: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? "";
      const currentLine = current.trim();
      if (!currentLine) break;
      if (/^(#{1,6})\s/.test(currentLine)) break;
      if (/^(```+|~~~+)/.test(currentLine)) break;
      if (currentLine.startsWith(">")) break;
      if (currentLine.startsWith(":::")) break;
      if (/^(\s*)([-*+]|\d+[.)])\s+/.test(current)) break;
      if (/^([-*_])(\s*\1){2,}$/.test(currentLine)) break;
      if (currentLine.includes("|") && isDelimiterRow(lines[index + 1] ?? "")) break;
      buffer.push(currentLine);
      index++;
    }
    pushWrapped(inlineMarkdown(buffer.join(" "), options));
    push("");
  }

  while (out.length && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}
