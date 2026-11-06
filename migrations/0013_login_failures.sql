-- 备用账密登录的失败计数（functions/_shared/login-throttle.ts）。
-- key 为 "ip:<IP 的 SHA-256>" 或 "global"；窗口过期后下一次失败重新计数。
CREATE TABLE IF NOT EXISTS login_failures (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);
