import { badRequest, json, readJson } from "../../_shared/http";
import { queueMarkdownGithubSync } from "../../_shared/github-markdown-sync";
import { normalizePostAuthors, serializePostAuthors, type PostAuthor } from "../../_shared/post-authors";
import {
  DEFAULT_CREDIT_NAME,
  isValidStatus,
  normalizeAvatarUrl,
  normalizeHttpUrl,
  normalizeKind,
  normalizeOptionalText,
  normalizeTag,
} from "../../_shared/post-input";
import { toPublicPost } from "../../_shared/sanitize";
import { getSession, isAllowedAdmin } from "../../_shared/session";
import type { Env, PostRecord } from "../../_shared/types";

interface CreatePostPayload {
  title?: string;
  tag?: string;
  excerpt?: string;
  cover_url?: string;
  author_name?: string;
  author_url?: string;
  author_avatar?: string;
  coauthors?: PostAuthor[];
  editor_name?: string;
  status?: "draft" | "published";
  kind?: "article" | "knowledge";
  markdown?: string;
}

export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
  const url = new URL(request.url);
  const includeDrafts = url.searchParams.get("drafts") === "1";
  const kind = normalizeKind(url.searchParams.get("kind"));
  const usePagination = url.searchParams.has("page") || url.searchParams.has("perPage") || url.searchParams.has("limit");
  const page = positiveInteger(url.searchParams.get("page"), 1);
  const perPage = clamp(positiveInteger(url.searchParams.get("perPage") || url.searchParams.get("limit"), 10), 1, 50);
  const offset = (page - 1) * perPage;
  const session = await getSession(env, request);
  const canSeeDrafts = Boolean(session && isAllowedAdmin(env, session));
  // 显式要草稿但没有权限时直接 401，而不是静默降级成已发布列表——
  // 否则后台会话过期后草稿会"凭空消失"，看起来像数据被删了。
  if (includeDrafts && !canSeeDrafts) {
    return json({ error: "需要管理员登录" }, { status: 401 });
  }
  const includeAll = includeDrafts && canSeeDrafts;
  // 列表不输出 author_email：公开接口不暴露成员登录邮箱，展示用 author_name。
  const columns = "id, slug, title, tag, excerpt, cover_url, status, kind, r2_key, author_name, author_url, author_avatar, coauthors_json, editor_name, created_at, updated_at, published_at, view_count";

  // 两条分支都用 COALESCE 排序：导入的历史数据里存在 status='published' 但
  // published_at 为空的行，只按 published_at 排会把这些行沉到列表最底部。
  const query = includeAll
    ? `SELECT ${columns} FROM posts WHERE kind = ? ORDER BY COALESCE(published_at, updated_at) DESC${usePagination ? " LIMIT ? OFFSET ?" : ""}`
    : `SELECT ${columns} FROM posts WHERE kind = ? AND status = 'published' ORDER BY COALESCE(published_at, updated_at) DESC${usePagination ? " LIMIT ? OFFSET ?" : ""}`;
  const countQuery = includeAll
    ? "SELECT COUNT(*) AS total FROM posts WHERE kind = ?"
    : "SELECT COUNT(*) AS total FROM posts WHERE kind = ? AND status = 'published'";

  const [posts, count] = await Promise.all([
    usePagination
      ? env.BLOG_DB.prepare(query).bind(kind, perPage, offset).all<PostRecord>()
      : env.BLOG_DB.prepare(query).bind(kind).all<PostRecord>(),
    env.BLOG_DB.prepare(countQuery).bind(kind).first<{ total: number }>(),
  ]);
  const total = Number(count?.total || 0);
  return json({
    posts: (posts.results ?? []).map(toPublicPost),
    pagination: {
      page,
      perPage,
      total,
      totalPages: Math.max(1, Math.ceil(total / perPage)),
    },
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ env, request, waitUntil }) => {
  const session = await getSession(env, request);
  if (!session || !isAllowedAdmin(env, session)) {
    return json({ error: "需要管理员登录" }, { status: 401 });
  }

  const payload = await readJson<CreatePostPayload>(request);
  if (!payload?.title || payload.markdown === undefined) {
    return badRequest("标题和 Markdown 内容不能为空");
  }

  const title = payload.title.trim();
  if (!title) return badRequest("标题不能为空");

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const status = payload.status ?? "draft";
  if (!isValidStatus(status)) return badRequest("文章状态无效");
  const kind = normalizeKind(payload.kind);
  const tag = normalizeTag(payload.tag);
  const coverUrl = normalizeOptionalText(payload.cover_url);
  const authorName = normalizeOptionalText(payload.author_name) || DEFAULT_CREDIT_NAME;
  const authorUrl = normalizeHttpUrl(payload.author_url);
  if (authorUrl === null) return badRequest("作者链接必须是有效的 HTTP 或 HTTPS 地址");
  const authorAvatar = normalizeAvatarUrl(payload.author_avatar);
  if (authorAvatar === null) return badRequest("作者头像必须是本站媒体地址或有效的 HTTP/HTTPS 图片地址");
  let coauthorsJson: string;
  try {
    coauthorsJson = serializePostAuthors(normalizePostAuthors(payload.coauthors));
  } catch (error) {
    return badRequest(error instanceof Error ? error.message : "协同作者格式无效");
  }
  const editorName = normalizeOptionalText(payload.editor_name) || DEFAULT_CREDIT_NAME;

  const publishedAt = status === "published" ? now : null;
  // 新文章地址只由服务器随机分配，不取标题或客户端 slug；后续编辑始终沿用已保存的地址。
  let slug = generatePostSlug();

  const insertPost = (slugValue: string) =>
    env.BLOG_DB.prepare(
      `INSERT INTO posts
        (id, slug, title, tag, excerpt, cover_url, status, kind, r2_key, markdown_content, author_email, author_name, author_url, author_avatar, coauthors_json, editor_name, created_at, updated_at, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        slugValue,
        title,
        tag,
        payload.excerpt ?? "",
        coverUrl,
        status,
        kind,
        `db/${kind === "knowledge" ? "knowledge" : "posts"}/${slugValue}.md`,
        payload.markdown,
        session.user_email,
        authorName,
        authorUrl,
        authorAvatar,
        coauthorsJson,
        editorName,
        now,
        now,
        publishedAt,
      )
      .run();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await insertPost(slug);
      break;
    } catch (error) {
      // 数据库原子保证唯一。r2_key 同样由 slug 派生且有唯一约束，可能先报告它的冲突。
      if (attempt === 2 || !isPostAddressConflict(error)) throw error;
      slug = generatePostSlug();
    }
  }

  const post = await env.BLOG_DB.prepare("SELECT * FROM posts WHERE id = ?")
    .bind(id)
    .first<PostRecord>();

  queueMarkdownGithubSync(env, waitUntil, "post:create", session.user_email);

  return json({ post: post ? toPublicPost(post) : null }, { status: 201 });
};

function isPostAddressConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed:\s*posts\.(?:slug|r2_key)\b/i.test(message);
}

function generatePostSlug(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

function positiveInteger(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
