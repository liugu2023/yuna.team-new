import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, realpath, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

// Run the real Pages handlers and SQL migrations without a deployment, R2, or
// external authentication. Transpilation also keeps this runnable on Node 22.
const root = fileURLToPath(new URL("../", import.meta.url));
const systemTemporary = await realpath(tmpdir());
const temporary = await mkdtemp(path.join(systemTemporary, "yuna-post-slugs-"));
const createdTemporary = await realpath(temporary);
after(async () => {
  const target = await realpath(temporary);
  assert.equal(target, createdTemporary, "only remove the directory created by this test run");
  assert.equal(path.dirname(target), systemTemporary, "cleanup must stay directly inside system temp");
  assert.ok(path.basename(target).startsWith("yuna-post-slugs-"));
  await rm(target, { recursive: true, force: true });
});

const compiled = new Set();
async function compile(relative) {
  if (compiled.has(relative)) return;
  compiled.add(relative);
  const source = await readFile(path.join(root, relative), "utf8");
  let output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  const dependencies = [];
  output = output.replace(/(from\s*["'])(\.[^"']+)(["'])/g, (_, before, specifier, end) => {
    dependencies.push(path.normalize(path.join(path.dirname(relative), `${specifier}.ts`)));
    return `${before}${specifier}.mjs${end}`;
  });
  const target = path.join(temporary, relative.replace(/\.ts$/, ".mjs"));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, output);
  await Promise.all(dependencies.map(compile));
}
await compile("functions/api/posts/index.ts");
await compile("functions/api/posts/[slug].ts");
const { onRequestPost } = await import(pathToFileURL(path.join(temporary, "functions/api/posts/index.mjs")));
const { onRequestGet, onRequestPut } = await import(pathToFileURL(path.join(temporary, "functions/api/posts/[slug].mjs")));
const { signValue } = await import(pathToFileURL(path.join(temporary, "functions/_shared/cookies.mjs")));
const migrations = await Promise.all(
  (await readdir(path.join(root, "migrations"))).filter((name) => name.endsWith(".sql")).sort()
    .map((name) => readFile(path.join(root, "migrations", name), "utf8")),
);

async function fixture(t, beforePostInsert = () => {}) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const migration of migrations) db.exec(migration);
  const inserts = [];
  const env = {
    SESSION_SECRET: "post-slug-local-regression-secret",
    CONTROL_GROUP: "content-control",
    BLOG_DB: {
      prepare(sql) {
        let values = [];
        return {
          bind(...bound) { values = bound; return this; },
          async first() { return db.prepare(sql).get(...values) ?? null; },
          async all() { return { results: db.prepare(sql).all(...values) }; },
          async run() {
            const columns = sql.match(/INSERT\s+INTO\s+posts\s*\(([^)]+)\)/i)?.[1];
            if (columns) {
              const row = Object.fromEntries(columns.split(",").map((column, index) => [column.trim(), values[index]]));
              inserts.push(row);
              beforePostInsert({ db, row, attempt: inserts.length });
            }
            const result = db.prepare(sql).run(...values);
            return { success: true, meta: { changes: result.changes } };
          },
        };
      },
    },
  };
  db.prepare("INSERT INTO sessions (id, user_email, user_name, user_groups, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run("local-admin", "editor@example.invalid", "Editor", JSON.stringify([env.CONTROL_GROUP]), Math.floor(Date.now() / 1000) + 3600);
  const cookie = `yuna_session=${encodeURIComponent(await signValue("local-admin", env.SESSION_SECRET))}`;
  const pending = [];
  async function call(handler, method, payload, slug, authenticated = true) {
    const headers = new Headers({ "content-type": "application/json" });
    if (authenticated) headers.set("cookie", cookie);
    const request = new Request(`https://yuna.test/api/posts${slug === undefined ? "" : `/${encodeURIComponent(slug)}`}`, {
      method, headers, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    const response = await handler({ env, request, params: { slug }, waitUntil: (promise) => pending.push(promise) });
    // GitHub backup is intentionally unconfigured, so background work stays local.
    await Promise.all(pending.splice(0));
    return { status: response.status, body: await response.json() };
  }
  return {
    db, inserts,
    create: (payload) => call(onRequestPost, "POST", payload),
    update: (slug, payload) => call(onRequestPut, "PUT", payload, slug),
    read: (slug, authenticated = true) => call(onRequestGet, "GET", undefined, slug, authenticated),
  };
}

function seedExisting(db, { id, slug, r2_key }) {
  db.prepare(`INSERT INTO posts (id, slug, title, status, r2_key, markdown_content)
    VALUES (?, ?, '历史标题', 'published', ?, '# 历史正文')`).run(id, slug, r2_key);
  return { ...db.prepare("SELECT * FROM posts WHERE id = ?").get(id) };
}

describe("post URL identifiers", () => {
  it("creates opaque, distinct identifiers regardless of title or a caller-provided slug", async (t) => {
    const app = await fixture(t);
    const slugs = new Set();
    for (const payload of [
      { title: "中文文章标题", markdown: "# 一" },
      { title: "中文文章标题", markdown: "# 二", slug: "custom-title-url" },
      { title: "Another title", markdown: "# 三", slug: "中文链接", kind: "knowledge" },
    ]) {
      const { status, body: { post } } = await app.create(payload);
      assert.equal(status, 201);
      assert.match(post.slug, /^[a-f0-9]{32}$/);
      assert.notEqual(post.slug, payload.slug);
      assert.equal(post.title, payload.title);
      assert.equal(post.r2_key, `db/${payload.kind === "knowledge" ? "knowledge" : "posts"}/${post.slug}.md`);
      slugs.add(post.slug);
    }
    assert.equal(slugs.size, 3);
    assert.equal(app.inserts.length, 3);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS total FROM posts").get().total, 3);
  });

  it("keeps the same URL, id and storage key through renaming and publication", async (t) => {
    const app = await fixture(t);
    const { body: { post: initial } } = await app.create({ title: "草稿标题", markdown: "# 草稿" });
    const updated = await app.update(initial.slug, {
      title: "已修改的正式标题", status: "published", markdown: "# 正文", slug: "attempted-new-slug",
      expected_updated_at: initial.updated_at,
    });
    assert.equal(updated.status, 200);
    for (const key of ["id", "slug", "r2_key"]) assert.equal(updated.body.post[key], initial[key]);
    assert.equal(updated.body.post.title, "已修改的正式标题");
    assert.equal(updated.body.post.status, "published");
    assert.ok(updated.body.post.published_at);
    const read = await app.read(initial.slug, false);
    assert.equal(read.status, 200);
    assert.equal(read.body.post.title, "已修改的正式标题");
    assert.equal(read.body.markdown, "# 正文");
    assert.equal((await app.read("attempted-new-slug")).status, 404);
  });

  it("continues reading and updating historical Chinese title-based URLs", async (t) => {
    const app = await fixture(t);
    const previous = seedExisting(app.db, { id: "legacy-id", slug: "旧文章-中文标题", r2_key: "posts/旧文章-中文标题.md" });
    const read = await app.read(encodeURIComponent(previous.slug), false);
    assert.equal(read.status, 200);
    assert.equal(read.body.markdown, "# 历史正文");
    const updated = await app.update(encodeURIComponent(previous.slug), { title: "新标题", markdown: "# 修订正文" });
    assert.equal(updated.status, 200);
    for (const key of ["id", "slug", "r2_key"]) assert.equal(updated.body.post[key], previous[key]);
    const revised = await app.read(previous.slug);
    assert.equal(revised.body.post.title, "新标题");
    assert.equal(revised.body.markdown, "# 修订正文");
  });

  it("retries a real slug collision with a fresh identifier and matching storage key", async (t) => {
    let existing;
    const app = await fixture(t, ({ db, row, attempt }) => {
      if (attempt === 1) existing = seedExisting(db, { id: "concurrent-post", slug: row.slug, r2_key: "legacy/concurrent-post.md" });
    });
    const result = await app.create({ title: "发生冲突的新文章", markdown: "# 新正文" });
    assert.equal(result.status, 201);
    assert.equal(app.inserts.length, 2);
    assert.notEqual(app.inserts[0].slug, app.inserts[1].slug);
    assert.equal(app.inserts[0].id, app.inserts[1].id);
    assert.equal(result.body.post.slug, app.inserts[1].slug);
    assert.equal(result.body.post.r2_key, `db/posts/${result.body.post.slug}.md`);
    assert.deepEqual({ ...app.db.prepare("SELECT * FROM posts WHERE id = ?").get(existing.id) }, existing);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS total FROM posts").get().total, 2);
  });

  it("also recovers when SQLite reports the derived storage-key conflict first", async (t) => {
    let existing;
    const app = await fixture(t, ({ db, row, attempt }) => {
      if (attempt === 1) {
        existing = seedExisting(db, { id: "existing-generated-post", slug: row.slug, r2_key: row.r2_key });
        // Both unique indexes conflict for a normal generated post. SQLite
        // reports r2_key first, so handling only posts.slug would fail here.
        assert.throws(() => {
          db.prepare("INSERT INTO posts (id, slug, title, r2_key) VALUES (?, ?, ?, ?)")
            .run("constraint-probe", row.slug, "Probe", row.r2_key);
        }, /UNIQUE constraint failed: posts\.r2_key/i);
      }
    });
    const result = await app.create({ title: "已有派生存储路径", markdown: "# 正文", kind: "knowledge" });
    assert.equal(result.status, 201);
    assert.equal(app.inserts.length, 2);
    assert.notEqual(result.body.post.slug, existing.slug);
    assert.equal(result.body.post.r2_key, `db/knowledge/${result.body.post.slug}.md`);
    assert.deepEqual({ ...app.db.prepare("SELECT * FROM posts WHERE id = ?").get(existing.id) }, existing);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS total FROM posts").get().total, 2);
  });

  it("stops after three slug collisions without changing any existing post", async (t) => {
    const existing = [];
    const app = await fixture(t, ({ db, row, attempt }) => {
      existing.push(seedExisting(db, { id: `concurrent-${attempt}`, slug: row.slug, r2_key: `legacy/concurrent-${attempt}.md` }));
    });
    await assert.rejects(app.create({ title: "连续冲突", markdown: "# 新正文" }), /UNIQUE constraint failed: posts\.slug/i);
    assert.equal(app.inserts.length, 3);
    assert.equal(new Set(app.inserts.map((row) => row.slug)).size, 3);
    for (const row of existing) assert.deepEqual({ ...app.db.prepare("SELECT * FROM posts WHERE id = ?").get(row.id) }, row);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS total FROM posts").get().total, 3);
  });

  it("does not retry a different unique constraint failure", async (t) => {
    let existing;
    const app = await fixture(t, ({ db, row, attempt }) => {
      if (attempt === 1) existing = seedExisting(db, { id: row.id, slug: "existing-other-slug", r2_key: "legacy/existing-other-slug.md" });
    });
    await assert.rejects(app.create({ title: "ID 冲突", markdown: "# 新正文" }), /UNIQUE constraint failed: posts\.id/i);
    assert.equal(app.inserts.length, 1);
    assert.deepEqual({ ...app.db.prepare("SELECT * FROM posts WHERE id = ?").get(existing.id) }, existing);
  });

  it("propagates a database failure immediately instead of treating it as a slug collision", async (t) => {
    const failure = new Error("D1_ERROR: database is locked");
    const app = await fixture(t, () => { throw failure; });
    await assert.rejects(app.create({ title: "数据库异常", markdown: "# 正文" }), (error) => error === failure);
    assert.equal(app.inserts.length, 1);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS total FROM posts").get().total, 0);
  });
});
