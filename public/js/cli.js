// CLI 介绍页：仅增强命令复制，正文与下载链接无需 JavaScript。
(() => {
  async function copyCliText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        // Clipboard 权限不可用时尝试浏览器兼容路径。
      }
    }
    const previousFocus = document.activeElement;
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.setAttribute("aria-label", "待复制命令");
    field.style.position = "fixed";
    field.style.inset = "0 auto auto 0";
    field.style.opacity = "0";
    document.body.append(field);
    field.select();
    try {
      if (!document.execCommand("copy")) throw new Error("Copy unavailable");
    } finally {
      field.remove();
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    }
  }

  document.querySelectorAll("[data-cli-copy]").forEach((button) => {
    const code = document.getElementById(button.getAttribute("data-cli-copy") || "");
    const status = button.closest("[data-cli-command]")?.querySelector("[data-cli-copy-status]");
    if (!code || !status) return;
    button.hidden = false;
    let resetTimer;
    let copying = false;
    button.addEventListener("click", async () => {
      if (copying) return;
      copying = true;
      clearTimeout(resetTimer);
      button.setAttribute("aria-busy", "true");
      status.textContent = "";
      try {
        await copyCliText(code.textContent.trim());
        button.textContent = "已复制";
        status.textContent = "命令已复制，可以粘贴到终端运行。";
      } catch {
        button.textContent = "复制";
        status.textContent = "自动复制未成功，请选中上方命令手动复制。";
      } finally {
        copying = false;
        button.removeAttribute("aria-busy");
        resetTimer = setTimeout(() => { button.textContent = "复制"; }, 2500);
      }
    });
  });
})();
