import assert from "node:assert/strict";
import test from "node:test";
import { inlineMarkdown, renderMarkdown } from "../dist/markdown.js";
import { runRead } from "../dist/commands/read.js";
import { displayWidth, stripAnsi } from "../dist/ui.js";

const pageUrl = "https://example.test/club/post?slug=terminal-guide";

test("long fenced commands retain every character and their original whitespace", () => {
  const code = '  curl --header "X-Example: a  b" https://example.test/very/long/download/address --output complete-file.zip  ';
  const output = stripAnsi(renderMarkdown(`\`\`\`sh\n${code}\n\tprintf '<a href="/media/file">[link](/path)</a>'\n\`\`\``, 24, { pageUrl }));
  assert.ok(output.includes(`  │ ${code}\n`));
  assert.ok(output.includes('  │ \tprintf \'<a href="/media/file">[link](/path)</a>\''));
  assert.ok(!output.includes("…"));
});

test("longer code fences keep shorter fence examples inside the code block", () => {
  const output = stripAnsi(renderMarkdown("````markdown\n```js\n[example](/relative)\n```\n````", 24, { pageUrl }));
  assert.ok(output.includes("  │ ```js\n  │ [example](/relative)\n  │ ```"));
});

test("narrow table cells wrap without losing either column's content", () => {
  const values = ["ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", "资料内容甲乙丙丁戊己庚辛壬癸下载链接"];
  const output = stripAnsi(renderMarkdown(`| Command | Description |\n| --- | --- |\n| ${values[0]} | ${values[1]} |`, 36));
  const lines = output.split("\n");
  const body = lines.slice(lines.findIndex((line) => line.includes("┼")) + 1);
  for (let column = 0; column < 2; column++) {
    assert.equal(body.map((line) => line.split("│")[column].trim()).join(""), values[column]);
  }
  for (const line of lines) assert.ok(displayWidth(line) <= 36, line);
  assert.ok(!output.includes("…"));
});

test("tables with too many columns use a complete field layout on narrow terminals", () => {
  const output = stripAnsi(renderMarkdown("| First heading | Second heading | Third heading | Fourth heading |\n| --- | --- | --- | --- |\n| first-value-complete | second-value-complete | third-value-complete | fourth-value-complete |", 24));
  const compact = output.replace(/\s/g, "");
  for (const value of ["First heading", "Second heading", "Third heading", "Fourth heading", "first-value-complete", "second-value-complete", "third-value-complete", "fourth-value-complete"]) {
    assert.ok(compact.includes(value.replace(/\s/g, "")), value);
  }
  for (const line of output.split("\n")) assert.ok(displayWidth(line) <= 24, line);
});

test("Markdown and HTML destinations resolve against the current article", () => {
  const source = '[下载](/media/guide_file_v2.pdf) [相邻](notes/intro) [章节](#setup) <a href="../files/notes.pdf?x=1&amp;y=2">课件</a> ![图示](/media/diagram.png) <img alt="拓扑" src="images/network.svg">';
  const output = stripAnsi(inlineMarkdown(source, { pageUrl }));
  for (const url of [
    "https://example.test/media/guide_file_v2.pdf",
    "https://example.test/club/notes/intro",
    `${pageUrl}#setup`,
    "https://example.test/files/notes.pdf?x=1&y=2",
    "https://example.test/media/diagram.png",
    "https://example.test/club/images/network.svg",
  ]) assert.ok(output.includes(url), url);
  assert.ok(output.includes("图片：图示"));
});

test("safe absolute links remain intact while unsupported protocols lose their targets", () => {
  const output = stripAnsi(inlineMarkdown('[邮件](mailto:team@example.test) [网站](https://other.test/file_name_v2) <https://other.test/a_b_c> [本机](file:///private.txt) <a href="javascript:alert(1)">坏链接</a> ![坏图](data:plain-text)', { pageUrl }));
  assert.ok(output.includes("mailto:team@example.test"));
  assert.ok(output.includes("https://other.test/file_name_v2"));
  assert.ok(output.includes("https://other.test/a_b_c"));
  assert.ok(output.includes("本机"));
  assert.ok(output.includes("坏链接"));
  assert.doesNotMatch(output, /file:|javascript:|data:/);
});

test("inline code remains literal through entity, HTML, Markdown and link parsing", () => {
  const code = '<a href="/media/a_b_c">[link](/notes)</a> &amp; **raw**';
  assert.equal(stripAnsi(inlineMarkdown(`\`${code}\``, { pageUrl })), code);
  assert.equal(stripAnsi(inlineMarkdown('``use `backticks` and [link](/path)``', { pageUrl })), 'use `backticks` and [link](/path)');
  assert.equal(stripAnsi(inlineMarkdown('[`curl`](/download_file_v2)', { pageUrl })), 'curl ‹https://example.test/download_file_v2›');
});

test("separate inline code spans leave intervening links, emphasis and images renderable", () => {
  const source = '`curl` [guide](/guide) **bold** `wget` and ``use `inner` ticks`` ![diagram](/image.png) `end`';
  assert.equal(stripAnsi(inlineMarkdown(source, { pageUrl })),
    'curl guide ‹https://example.test/guide› bold wget and use `inner` ticks [图片：diagram] ‹https://example.test/image.png› end');
});

test("unmatched and differently sized backtick runs do not consume later code spans", () => {
  assert.equal(stripAnsi(inlineMarkdown('``unclosed `curl` [guide](/guide)', { pageUrl })),
    '``unclosed curl guide ‹https://example.test/guide›');
  assert.equal(stripAnsi(inlineMarkdown('``a```b`` and `c`', { pageUrl })), 'a```b and c');
});

test("article URL context also reaches nested containers, lists, quotes and tables", () => {
  const source = '::: tip\n[容器](/container)\n:::\n\n- [列表](/list)\n\n> [引用](/quote)\n\n| 链接 |\n| --- |\n| [表格](/table) |';
  const output = stripAnsi(renderMarkdown(source, 200, { pageUrl }));
  for (const target of ["container", "list", "quote", "table"]) assert.ok(output.includes(`https://example.test/${target}`), output);
});

test("read supplies its article URL and JSON continues to return the original Markdown", async () => {
  const markdown = '[下载](files/guide.pdf)\n\n```sh\n[not-a-link](/raw)\n```';
  const post = { title: "终端阅读", slug: "terminal-guide", author_name: "YUNA" };
  const output = [];
  const ctx = {
    api: {
      url: (path) => `https://example.test/club${path}`,
      getPost: async () => ({ post, markdown }),
    },
    flags: {}, positionals: [post.slug], width: 100, out: (line = "") => output.push(line),
  };
  await runRead(ctx);
  assert.ok(stripAnsi(output.join("\n")).includes("https://example.test/club/files/guide.pdf"));
  assert.ok(stripAnsi(output.join("\n")).includes("  │ [not-a-link](/raw)"));
  output.length = 0;
  ctx.flags.json = true;
  await runRead(ctx);
  assert.deepEqual(JSON.parse(output.join("\n")), { post, markdown });
});
