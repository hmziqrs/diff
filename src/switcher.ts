/**
 * Standalone browser script served at `/__diff/switcher.js`.
 * Renders a quiet, brand-aligned Shadow DOM floating switcher (`<hmziq-diff-bar>`)
 * on every frozen snapshot page.
 *
 * Resilient to SPA & Astro View Transition (`<ClientRouter />`) body swaps:
 * re-mounts automatically on `astro:page-load` / `astro:after-swap` / `popstate`
 * and computes live `routePath` from `location.pathname` so every link stays accurate.
 * All switcher navigations force full-page reloads so Astro's ClientRouter never
 * mixes stylesheets/DOM between Before and After snapshots.
 */
export const SWITCHER_JS = `(() => {
  // Never mount floating pill inside /__split/<site> iframes.
  if (window.parent !== window) return;

  const getCtx = () => window.__HMZIQ_DIFF__;

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const getCurrentRoute = (ctx) => {
    const base = "/" + ctx.siteId + "/" + ctx.currentEra;
    const path = location.pathname || "/";
    if (path === base || path === base + "/") return "/";
    if (path.startsWith(base + "/")) return path.slice(base.length) || "/";
    return ctx.routePath || "/";
  };

  const buildTargetUrl = (basePath, routePath) => {
    const cleanBase = basePath.replace(/\\/+$/, "");
    const route = routePath && routePath.startsWith("/") ? routePath : "/";
    return cleanBase + route + location.hash;
  };

  let toastTimer = null;

  const showToast = (msg, linkHref, linkLabel) => {
    const host = document.querySelector("hmziq-diff-bar");
    const shadow = host?.shadowRoot;
    if (!shadow) return;
    const toastEl = shadow.getElementById("toast");
    const toastMsg = shadow.getElementById("toast-msg");
    const toastLink = shadow.getElementById("toast-link");
    if (!toastEl || !toastMsg) return;

    toastMsg.textContent = msg;
    if (toastLink) {
      if (linkHref) {
        toastLink.href = linkHref;
        toastLink.textContent = linkLabel || "Live ↗";
        toastLink.style.display = "inline";
      } else {
        toastLink.style.display = "none";
      }
    }
    toastEl.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 7000);
  };

  const renderBar = () => {
    const ctx = getCtx();
    if (!ctx || !Array.isArray(ctx.snapshots) || ctx.snapshots.length === 0 || !document.body) {
      return;
    }

    const routePath = getCurrentRoute(ctx);
    const otherSnapshot = ctx.snapshots.find((s) => s.id !== ctx.currentEra) || null;
    const splitUrl =
      "/__split/" + encodeURIComponent(ctx.siteId) + "?path=" + encodeURIComponent(routePath);
    const liveUrl =
      (ctx.liveOrigin || "").replace(/\\/+$/, "") + (ctx.missingFrom || routePath || "/");
    const hasSplit = ctx.snapshots.length >= 2;

    let host = document.querySelector("hmziq-diff-bar");
    if (!host) {
      host = document.createElement("hmziq-diff-bar");
      host.setAttribute("aria-label", "Snapshot switcher");
      host.setAttribute("data-astro-transition-persist", "hmziq-diff-bar");
      document.body.appendChild(host);
    }

    const shadow = host.shadowRoot || host.attachShadow({ mode: "open" });

    shadow.innerHTML = \`
      <style>
        :host {
          all: initial;
          position: fixed;
          right: 16px;
          bottom: 16px;
          z-index: 2147483647;
          font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          color-scheme: dark light;
        }
        * { box-sizing: border-box; }
        .wrap {
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          gap: 8px;
        }
        .toast {
          display: none;
          align-items: center;
          gap: 10px;
          max-width: min(360px, calc(100vw - 32px));
          padding: 8px 12px;
          border-radius: 10px;
          background: oklch(0.18 0 0 / 0.96);
          color: oklch(0.94 0 0);
          border: 1px solid oklch(1 0 0 / 0.12);
          font-size: 12px;
          line-height: 1.4;
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
        }
        .toast.show { display: flex; }
        .toast a {
          color: oklch(0.72 0.165 52);
          text-decoration: none;
          white-space: nowrap;
          font-weight: 500;
        }
        .toast a:hover { text-decoration: underline; }
        .toast button {
          all: unset;
          cursor: pointer;
          color: oklch(0.66 0 0);
          font-size: 14px;
          line-height: 1;
          padding: 2px;
        }
        .toast button:hover { color: oklch(0.98 0 0); }

        .bar {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 4px;
          border-radius: 999px;
          background: oklch(0.145 0 0 / 0.92);
          color: oklch(0.96 0 0);
          border: 1px solid oklch(1 0 0 / 0.12);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          box-shadow: 0 8px 24px oklch(0 0 0 / 0.28);
        }
        .seg {
          display: inline-flex;
          align-items: center;
          gap: 2px;
        }
        .btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          height: 28px;
          padding: 0 10px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 500;
          letter-spacing: -0.01em;
          color: oklch(0.74 0 0);
          text-decoration: none;
          white-space: nowrap;
          border: 1px solid transparent;
          cursor: pointer;
          transition: color 120ms ease, background-color 120ms ease, border-color 120ms ease;
        }
        .btn:hover {
          color: oklch(0.985 0 0);
          background: oklch(1 0 0 / 0.06);
        }
        .btn[aria-current="page"] {
          color: oklch(0.985 0 0);
          background: oklch(0.24 0 0);
          border-color: oklch(1 0 0 / 0.1);
        }
        .dot {
          width: 6px;
          height: 6px;
          border-radius: 999px;
          background: oklch(0.72 0.165 52);
          flex-shrink: 0;
        }
        .sep {
          width: 1px;
          height: 14px;
          background: oklch(1 0 0 / 0.12);
          margin: 0 2px;
        }
        @media (max-width: 600px) {
          :host { right: 10px; bottom: 10px; }
          .split-link { display: none; }
          .btn { padding: 0 8px; font-size: 11.5px; }
        }
      </style>
      <div class="wrap">
        <div class="toast" id="toast" role="status" aria-live="polite">
          <span id="toast-msg"></span>
          <a id="toast-link" href="\${esc(liveUrl)}" target="_blank" rel="noopener">Live ↗</a>
          <button id="toast-close" type="button" aria-label="Dismiss">×</button>
        </div>
        <nav class="bar">
          <div class="seg">
            \${ctx.snapshots
              .map((snap) => {
                const active = snap.id === ctx.currentEra;
                const href = buildTargetUrl(snap.basePath, routePath);
                return \`<a class="btn hard-nav era-link" data-astro-reload data-era="\${esc(snap.id)}" href="\${esc(href)}" \${
                  active ? 'aria-current="page"' : ""
                }>\${active ? '<span class="dot"></span>' : ""}\${esc(snap.label)}</a>\`;
              })
              .join("")}
          </div>
          <span class="sep"></span>
          \${
            hasSplit
              ? \`<a class="btn hard-nav split-link" data-astro-reload href="\${esc(splitUrl)}" title="Side-by-side comparison">Split</a>\`
              : ""
          }
          <a class="btn hard-nav" data-astro-reload href="/" title="All snapshots">All</a>
          <a class="btn" href="\${esc(liveUrl)}" target="_blank" rel="noopener" title="Open live site">Live ↗</a>
        </nav>
      </div>
    \`;

    shadow.getElementById("toast-close")?.addEventListener("click", () => {
      shadow.getElementById("toast")?.classList.remove("show");
    });

    // Force hard navigation for era switches, Split, and All so Astro ClientRouter / SPAs
    // never try to soft-swap two different site architectures together.
    shadow.querySelectorAll(".hard-nav").forEach((link) => {
      link.addEventListener("click", (ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
        const era = link.getAttribute("data-era");
        if (era && era === ctx.currentEra) {
          ev.preventDefault();
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        if (era) {
          try {
            sessionStorage.setItem(
              "hmziq-diff:scroll",
              JSON.stringify({ siteId: ctx.siteId, y: window.scrollY })
            );
          } catch (_) {}
        }
        location.assign(link.href);
      });
    });

    if (ctx.missingFrom && !window.__HMZIQ_DIFF_MISSING_SHOWN__) {
      window.__HMZIQ_DIFF_MISSING_SHOWN__ = true;
      const backHref = otherSnapshot
        ? otherSnapshot.basePath.replace(/\\/+$/, "") + ctx.missingFrom
        : liveUrl;
      const backLabel = otherSnapshot ? \`Back to \${otherSnapshot.label}\` : "Open live ↗";
      showToast(\`"\${ctx.missingFrom}" wasn't in \${ctx.currentLabel} — showing home.\`, backHref, backLabel);
    }
  };

  if (!window.__HMZIQ_DIFF_LISTENERS__) {
    window.__HMZIQ_DIFF_LISTENERS__ = true;

    window.addEventListener("hmziq-diff:blocked", (ev) => {
      const ctx = getCtx();
      const routePath = ctx ? getCurrentRoute(ctx) : "/";
      const liveUrl = ctx ? (ctx.liveOrigin || "").replace(/\\/+$/, "") + routePath : "/";
      const reason = ev?.detail?.reason || "Live APIs are disabled in frozen snapshots.";
      showToast(reason, liveUrl, "Open live ↗");
    });

    window.addEventListener("keydown", (ev) => {
      const ctx = getCtx();
      if (!ctx || !ev.altKey || ev.key.toLowerCase() !== "d") return;
      const other = ctx.snapshots.find((s) => s.id !== ctx.currentEra);
      if (!other) return;
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || document.activeElement?.isContentEditable) return;
      ev.preventDefault();
      try {
        sessionStorage.setItem(
          "hmziq-diff:scroll",
          JSON.stringify({ siteId: ctx.siteId, y: window.scrollY })
        );
      } catch (_) {}
      location.assign(buildTargetUrl(other.basePath, getCurrentRoute(ctx)));
    });

    // Re-attach and refresh routePath whenever Astro ClientRouter or an SPA swaps the page.
    document.addEventListener("astro:after-swap", renderBar);
    document.addEventListener("astro:page-load", renderBar);
    window.addEventListener("popstate", renderBar);
  }

  if (document.body) renderBar();
  else window.addEventListener("DOMContentLoaded", renderBar, { once: true });
})();
`;
