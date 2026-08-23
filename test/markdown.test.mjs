import test from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown } from "../public/markdown.js";

test("renders a GFM-style table as semantic table markup", () => {
  const html = renderMarkdown(`| 维度 | 图像理解 | 视频理解 |
|------|----------|----------|
| 输入 | 单张静态图 | 连续帧序列 + 时间轴 |
| 核心能力 | **识别**、检测 | 动作识别、时序推理 |`);

  assert.match(html, /class="markdown-table-wrap"/);
  assert.match(html, /<table><thead><tr><th scope="col">维度<\/th>/);
  assert.match(html, /<td>单张静态图<\/td>/);
  assert.match(html, /<strong>识别<\/strong>/);
  assert.doesNotMatch(html, /\|------/);
});

test("supports table alignment and pipes inside code or escaped text", () => {
  const html = renderMarkdown(`| 左 | 中 | 右 |
|:---|:---:|---:|
| a\\|b | \`x|y\` | 42 |`);

  assert.match(html, /<th scope="col" class="align-center">中<\/th>/);
  assert.match(html, /<th scope="col" class="align-right">右<\/th>/);
  assert.match(html, /<td>a\|b<\/td>/);
  assert.match(html, /<code>x\|y<\/code>/);
});

test("does not mistake ordinary prose with a pipe for a table", () => {
  const html = renderMarkdown("输入 | 输出\n这仍然是普通段落");
  assert.equal(html, "<p>输入 | 输出<br>这仍然是普通段落</p>");
});

test("escapes unsafe HTML inside table cells", () => {
  const html = renderMarkdown("| key | value |\n|---|---|\n| safe | <script>alert(1)</script> |");
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});
