import type { DiffSite } from "../types";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderSplitHtml(site: DiffSite, routePath: string): string {
  const before = site.snapshots.find((s) => s.id === "before") ?? site.snapshots[0];
  const after =
    site.snapshots.find((s) => s.id === "after") ??
    site.snapshots[site.snapshots.length - 1];

  const cleanRoute = routePath.startsWith("/") ? routePath : `/${routePath}`;
  const beforeUrl = `/${encodeURIComponent(site.id)}/${encodeURIComponent(before.id)}${cleanRoute}`;
  const afterUrl = `/${encodeURIComponent(site.id)}/${encodeURIComponent(after.id)}${cleanRoute}`;
  const beforeEmbed = `${beforeUrl}${beforeUrl.includes("?") ? "&" : "?"}__embed=1`;
  const afterEmbed = `${afterUrl}${afterUrl.includes("?") ? "&" : "?"}__embed=1`;
  const liveUrl = `${site.liveOrigin.replace(/\/+$/, "")}${cleanRoute}`;

  return `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <title>Split — ${escapeHtml(site.name)} · diff.hmziq.rs</title>
  <style>
    :root {
      --bg: oklch(0.145 0 0);
      --fg: oklch(0.985 0 0);
      --muted: oklch(0.74 0 0);
      --border: oklch(1 0 0 / 12%);
      --accent: oklch(0.72 0.165 52);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      height: 100%;
      overflow: hidden;
      background: var(--bg);
      color: var(--fg);
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    .stage {
      position: relative;
      width: 100vw;
      height: 100vh;
      background: var(--bg);
      --split: 50%;
    }
    .pane {
      position: relative;
      width: 100%;
      height: 100%;
      background: var(--bg);
    }
    iframe {
      display: block;
      width: 100%;
      height: 100%;
      border: 0;
      background: #fff;
    }

    /* Wipe mode (default) */
    .stage[data-mode="wipe"] .pane {
      position: absolute;
      inset: 0;
    }
    .stage[data-mode="wipe"] .pane-after {
      clip-path: inset(0 0 0 var(--split));
    }
    .divider {
      display: none;
      position: absolute;
      top: 0;
      bottom: 0;
      left: var(--split);
      width: 24px;
      margin-left: -12px;
      z-index: 20;
      cursor: ew-resize;
      touch-action: none;
    }
    .stage[data-mode="wipe"] .divider { display: block; }
    .divider::before {
      content: "";
      position: absolute;
      top: 0;
      bottom: 0;
      left: 50%;
      width: 1px;
      background: var(--accent);
    }
    .knob {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: 30px;
      height: 30px;
      border-radius: 999px;
      background: oklch(0.145 0 0 / 0.94);
      border: 1px solid var(--accent);
      color: var(--fg);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      user-select: none;
      box-shadow: 0 4px 14px oklch(0 0 0 / 0.35);
    }
    .wipe-labels {
      position: absolute;
      bottom: 18px;
      left: 50%;
      display: flex;
      align-items: center;
      gap: 18px;
      transform: translateX(-50%);
      pointer-events: none;
      white-space: nowrap;
    }
    .wipe-tag {
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 500;
      background: oklch(0.145 0 0 / 0.88);
      color: oklch(0.92 0 0);
      border: 1px solid oklch(1 0 0 / 14%);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
    }
    .wipe-tag.after { border-color: oklch(0.72 0.165 52 / 0.48); }

    /* Side-by-side mode */
    .stage[data-mode="side"] {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1px;
      background: var(--border);
    }
    .side-tag {
      display: none;
      position: absolute;
      bottom: 16px;
      left: 16px;
      z-index: 10;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 500;
      background: oklch(0.145 0 0 / 0.88);
      color: oklch(0.92 0 0);
      border: 1px solid oklch(1 0 0 / 14%);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      pointer-events: none;
    }
    .side-tag.after { border-color: oklch(0.72 0.165 52 / 0.48); }
    .stage[data-mode="side"] .side-tag { display: inline-flex; }

    /* Same bottom-right floating pill as standalone snapshot pages */
    .floater {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483647;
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
      appearance: none;
      background: transparent;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 28px;
      padding: 0 10px;
      border-radius: 999px;
      font-family: inherit;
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
    .btn[aria-current="page"],
    .btn[aria-pressed="true"] {
      color: oklch(0.985 0 0);
      background: oklch(0.24 0 0);
      border-color: oklch(1 0 0 / 0.1);
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--accent);
      flex-shrink: 0;
    }
    .dot.muted {
      background: oklch(0.55 0 0);
    }
    .sep {
      width: 1px;
      height: 14px;
      background: oklch(1 0 0 / 0.12);
      margin: 0 2px;
    }
    @media (max-width: 720px) {
      .floater { right: 10px; bottom: 10px; max-width: calc(100vw - 20px); overflow-x: auto; }
      .btn { padding: 0 8px; font-size: 11.5px; }
      .wipe-labels { display: none; }
    }
  </style>
</head>
<body>
  <div class="stage" id="stage" data-mode="wipe">
    <div class="pane pane-before">
      <span class="side-tag">${escapeHtml(before.label)}</span>
      <iframe id="frame-before" src="${escapeHtml(beforeEmbed)}" title="${escapeHtml(before.label)}"></iframe>
    </div>
    <div class="pane pane-after">
      <span class="side-tag after">${escapeHtml(after.label)}</span>
      <iframe id="frame-after" src="${escapeHtml(afterEmbed)}" title="${escapeHtml(after.label)}"></iframe>
    </div>
    <div class="divider" id="divider" role="separator" aria-orientation="vertical" aria-label="Drag comparison split">
      <div class="knob">↔</div>
      <div class="wipe-labels">
        <span class="wipe-tag">${escapeHtml(before.label)}</span>
        <span class="wipe-tag after">${escapeHtml(after.label)}</span>
      </div>
    </div>
  </div>

  <nav class="floater" aria-label="Snapshot switcher">
    <div class="seg">
      <a class="btn" id="link-before" href="${escapeHtml(beforeUrl)}">${escapeHtml(before.label)}</a>
      <a class="btn" id="link-after" href="${escapeHtml(afterUrl)}">${escapeHtml(after.label)}</a>
      <span class="btn" aria-current="page"><span class="dot"></span>Split</span>
    </div>
    <span class="sep"></span>
    <div class="seg">
      <button class="btn" id="mode-wipe" type="button" aria-pressed="true">Wipe</button>
      <button class="btn" id="mode-side" type="button" aria-pressed="false">Side</button>
      <button class="btn" id="toggle-sync" type="button" aria-pressed="true" title="Percentage-scaled scroll sync">
        <span class="dot" id="sync-dot"></span>Sync
      </button>
    </div>
    <span class="sep"></span>
    <a class="btn" href="/" title="All snapshots">All</a>
    <a class="btn" id="link-live" href="${escapeHtml(liveUrl)}" target="_blank" rel="noopener" title="Open live site">Live ↗</a>
  </nav>

  <script>
    const stage = document.getElementById("stage");
    const modeWipe = document.getElementById("mode-wipe");
    const modeSide = document.getElementById("mode-side");
    const toggleSync = document.getElementById("toggle-sync");
    const syncDot = document.getElementById("sync-dot");
    const divider = document.getElementById("divider");
    const frameBefore = document.getElementById("frame-before");
    const frameAfter = document.getElementById("frame-after");
    const linkBefore = document.getElementById("link-before");
    const linkAfter = document.getElementById("link-after");
    const linkLive = document.getElementById("link-live");

    const siteId = ${JSON.stringify(site.id)};
    const beforeId = ${JSON.stringify(before.id)};
    const afterId = ${JSON.stringify(after.id)};
    const liveOrigin = ${JSON.stringify(site.liveOrigin.replace(/\/+$/, ""))};
    let currentRoute = ${JSON.stringify(cleanRoute)};
    let syncEnabled = true;

    function setMode(mode) {
      stage.dataset.mode = mode;
      modeWipe.setAttribute("aria-pressed", String(mode === "wipe"));
      modeSide.setAttribute("aria-pressed", String(mode === "side"));
    }
    modeWipe.addEventListener("click", () => setMode("wipe"));
    modeSide.addEventListener("click", () => setMode("side"));

    toggleSync.addEventListener("click", () => {
      syncEnabled = !syncEnabled;
      toggleSync.setAttribute("aria-pressed", String(syncEnabled));
      syncDot.classList.toggle("muted", !syncEnabled);
      if (!syncEnabled) {
        try { frameBefore.contentWindow?.postMessage({ type: "hmziq-diff:cancel-glide" }, location.origin); } catch (_) {}
        try { frameAfter.contentWindow?.postMessage({ type: "hmziq-diff:cancel-glide" }, location.origin); } catch (_) {}
      }
    });

    // Drag wipe divider
    let dragging = false;
    divider.addEventListener("pointerdown", (ev) => {
      dragging = true;
      divider.setPointerCapture(ev.pointerId);
      frameBefore.style.pointerEvents = "none";
      frameAfter.style.pointerEvents = "none";
    });
    const stopDrag = () => {
      dragging = false;
      frameBefore.style.pointerEvents = "";
      frameAfter.style.pointerEvents = "";
    };
    divider.addEventListener("pointerup", stopDrag);
    divider.addEventListener("pointercancel", stopDrag);
    divider.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      const rect = stage.getBoundingClientRect();
      const pct = Math.min(95, Math.max(5, ((ev.clientX - rect.left) / rect.width) * 100));
      stage.style.setProperty("--split", pct.toFixed(2) + "%");
    });

    // Delta-driven, interruptible scroll sync (zero backward jumps, works past short-pane bottom)
    window.addEventListener("message", (ev) => {
      if (ev.origin !== location.origin || !ev.data) return;

      if (ev.data.type === "hmziq-diff:claim-leader") {
        if (!syncEnabled) {
          const other = ev.source === frameBefore.contentWindow ? frameAfter : frameBefore;
          try { other.contentWindow?.postMessage({ type: "hmziq-diff:cancel-glide" }, location.origin); } catch (_) {}
        }
        return;
      }

      if (ev.data.type === "hmziq-diff:scroll-delta") {
        if (!syncEnabled || typeof ev.data.deltaY !== "number") return;
        const target = ev.source === frameBefore.contentWindow ? frameAfter : frameBefore;
        try {
          target.contentWindow?.postMessage(
            { type: "hmziq-diff:apply-delta", deltaY: ev.data.deltaY },
            location.origin
          );
        } catch (_) {}
        return;
      }

      if (ev.data.type === "hmziq-diff:route" && typeof ev.data.routePath === "string") {
        const nextRoute = ev.data.routePath || "/";
        if (nextRoute === currentRoute) return;
        currentRoute = nextRoute;

        const bHref = "/" + siteId + "/" + beforeId + nextRoute;
        const aHref = "/" + siteId + "/" + afterId + nextRoute;
        if (linkBefore) linkBefore.href = bHref;
        if (linkAfter) linkAfter.href = aHref;
        if (linkLive) linkLive.href = liveOrigin + nextRoute;
        history.replaceState(null, "", "/__split/" + encodeURIComponent(siteId) + "?path=" + encodeURIComponent(nextRoute));

        const otherFrame = ev.source === frameBefore.contentWindow ? frameAfter : frameBefore;
        const otherEra = ev.source === frameBefore.contentWindow ? afterId : beforeId;
        const targetPath = "/" + siteId + "/" + otherEra + nextRoute;
        const targetUrl = targetPath + (nextRoute.includes("?") ? "&" : "?") + "__embed=1";
        try {
          if (otherFrame.contentWindow?.location.pathname !== targetPath) {
            otherFrame.src = targetUrl;
          }
        } catch (_) {
          otherFrame.src = targetUrl;
        }
      }
    });
  </script>
</body>
</html>`;
}
