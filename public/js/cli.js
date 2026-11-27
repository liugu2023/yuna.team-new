// CLI 介绍页：增强命令复制与独立程序平台切换，无 JavaScript 时正文、下载与运行说明仍全部可读。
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
        resetTimer = setTimeout(() => {
          button.textContent = "复制";
          status.textContent = "";
        }, 2500);
      }
    });
  });

  function detectDefaultOs() {
    const platform = `${navigator.userAgentData?.platform || ""} ${navigator.platform || ""} ${navigator.userAgent || ""}`.toLowerCase();
    if (platform.includes("mac")) return "macos";
    if (platform.includes("linux") && !platform.includes("android")) return "linux";
    return "windows";
  }

  const tabList = document.querySelector("[data-cli-os-tabs]");
  const panelWrap = document.querySelector("[data-cli-os-panels]");
  if (tabList && panelWrap) {
    const tabs = Array.from(tabList.querySelectorAll("[data-cli-os-tab]"));
    const panels = Array.from(panelWrap.querySelectorAll("[data-cli-os-panel]"));
    if (tabs.length && panels.length) {
      const activate = (target, focusTab = false) => {
        tabs.forEach((tab) => {
          const active = tab.getAttribute("data-cli-os-tab") === target;
          tab.classList.toggle("is-active", active);
          tab.setAttribute("aria-selected", active ? "true" : "false");
          tab.tabIndex = active ? 0 : -1;
          if (active && focusTab) tab.focus();
        });
        panels.forEach((panel) => {
          panel.hidden = panel.getAttribute("data-cli-os-panel") !== target;
        });
      };

      tabList.hidden = false;
      panelWrap.classList.add("is-tabbed");
      const initial = detectDefaultOs();
      activate(tabs.some((tab) => tab.getAttribute("data-cli-os-tab") === initial) ? initial : tabs[0].getAttribute("data-cli-os-tab"));

      tabs.forEach((tab, index) => {
        tab.addEventListener("click", () => activate(tab.getAttribute("data-cli-os-tab")));
        tab.addEventListener("keydown", (event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
          event.preventDefault();
          const nextIndex = event.key === "Home" ? 0
            : event.key === "End" ? tabs.length - 1
            : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
          activate(tabs[nextIndex].getAttribute("data-cli-os-tab"), true);
        });
      });
    }
  }
})();
