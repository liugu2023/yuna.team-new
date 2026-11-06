import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import ts from "typescript";

// 知识库清单（knowledgeBase-new/shared/lessons-manifest.mjs 生成）到官网前台的字段校验。
const source = await readFile(new URL("../functions/_shared/lesson-resources.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { knowledgeBaseUrl, normalizeLessonManifest } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

const BASE = "https://docs.yuna.team";
const manifest = (overrides = {}) => ({
  schema: 1,
  site: BASE,
  departments: ["dev", "security", "ops", "publicity", "public"].map((id) => ({
    id, name: id, url: `${BASE}/lessons/${id}`, count: id === "ops" ? 2 : 0, lessons: [],
  })),
  ...overrides,
});

describe("lesson resources manifest", () => {
  it("defaults to the production knowledge base and trims trailing slashes", () => {
    assert.equal(knowledgeBaseUrl({}), BASE);
    assert.equal(knowledgeBaseUrl({ KNOWLEDGE_BASE_URL: "http://localhost:5173/" }), "http://localhost:5173");
  });

  it("keeps the department order and counts the official pages rely on", () => {
    const result = normalizeLessonManifest(manifest(), BASE);
    assert.equal(result.hub, `${BASE}/lessons`);
    assert.deepEqual(result.departments.map(({ id, count }) => [id, count]),
      [["dev", 0], ["security", 0], ["ops", 2], ["publicity", 0], ["public", 0]]);
  });

  it("rejects unknown schemas and incomplete department lists", () => {
    assert.equal(normalizeLessonManifest(manifest({ schema: 2 }), BASE), null);
    assert.equal(normalizeLessonManifest(manifest({ departments: manifest().departments.slice(1) }), BASE), null);
    assert.equal(normalizeLessonManifest(null, BASE), null);
  });

  it("never lets the manifest point buttons at another origin or a negative count", () => {
    const tampered = manifest();
    tampered.departments[0].url = "javascript:alert(1)";
    tampered.departments[1].url = "https://evil.example/lessons";
    tampered.departments[2].count = -3;
    const [dev, security, ops] = normalizeLessonManifest(tampered, BASE).departments;
    assert.equal(dev.url, `${BASE}/lessons/dev`);
    assert.equal(security.url, `${BASE}/lessons/security`);
    assert.equal(ops.count, 0);
  });
});
