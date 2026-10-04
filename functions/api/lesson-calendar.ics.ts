import { isCalendarId, isLessonDepartment, renderLessonCalendar } from "../_shared/lesson-calendar";
import { getSiteRecord } from "../_shared/site-records";
import type { Env } from "../_shared/types";

const serveCalendar: PagesFunction<Env> = async ({ env, request }) => {
  const head = request.method === "HEAD";
  const url = new URL(request.url);
  const term = url.searchParams.get("term") || "";
  const department = url.searchParams.get("department") ?? undefined;
  const error = (message: string, status: number) => new Response(head ? null : message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  if (!isCalendarId(term)) return error("请提供有效的届次标识", 400);
  if (department !== undefined && !isLessonDepartment(department)) return error("请提供有效的部门名称", 400);
  try {
    const record = await getSiteRecord(env, "lesson-plan");
    if (!record || record.kind !== "json") return error("课表暂不可用，请稍后重试", 503);
    const calendar = renderLessonCalendar(record.content, term, env.PUBLIC_BASE_URL || url.origin, department);
    if (calendar === null) return error("未找到该届次", 404);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(calendar));
    const etag = `"${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")}"`;
    const headers = { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `inline; filename="lessons-${term}.ics"`, "Cache-Control": "public, max-age=300, must-revalidate", "X-Content-Type-Options": "nosniff", ETag: etag };
    const matches = (request.headers.get("If-None-Match") || "").split(",").some(value => value.trim() === "*" || value.trim().replace(/^W\//, "") === etag);
    return new Response(matches || head ? null : calendar, { status: matches ? 304 : 200, headers });
  } catch {
    return error("课表暂不可用，请稍后重试", 503);
  }
};

export const onRequestGet = serveCalendar;
export const onRequestHead = serveCalendar;
