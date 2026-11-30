import type { DiffManifest, DiffSite } from "../types";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSiteRow(site: DiffSite): string {
  const before = site.snapshots.find((s) => s.id === "before");
  const after = site.snapshots.find((s) => s.id === "after");
  const hasBoth = Boolean(before && after);
  const symbol = site.symbol || site.name.slice(0, 2);
  const cleanHost = site.liveOrigin.replace(/^https?:\/\//, "").replace(/\/+$/, "");

  const eraPills = site.snapshots
    .map((snap) => {
      const meta = [snap.stack, snap.date].filter(Boolean).join(" · ");
      return `<a class="era-card" href="/${encodeURIComponent(site.id)}/${encodeURIComponent(snap.id)}/">
        <span class="era-top">
          <span class="era-label">${escapeHtml(snap.label)}</span>
          <span class="era-id">/${escapeHtml(site.id)}/${escapeHtml(snap.id)}/</span>
        </span>
        ${meta ? `<span class="era-meta">${escapeHtml(meta)}</span>` : ""}
      </a>`;
    })
    .join("");

  return `<article class="site-card">
    <div class="site-head">
      <div class="site-title-group">
        <span class="symbol" aria-hidden="true">${escapeHtml(symbol)}</span>
        <div>
          <h2>${escapeHtml(site.name)}</h2>
          <p class="site-sub">${escapeHtml(site.summary || cleanHost)}</p>
        </div>
      </div>
      <div class="site-actions">
        ${
          hasBoth
            ? `<a class="action primary" href="/__split/${encodeURIComponent(site.id)}">Split compare</a>`
            : ""
        }
        <a class="action" href="${escapeHtml(site.liveOrigin)}" target="_blank" rel="noopener">${escapeHtml(cleanHost)} ↗</a>
      </div>
    </div>
    <div class="eras">${eraPills}</div>
  </article>`;
}

export function renderIndexHtml(manifest: DiffManifest): string {
  const count = manifest.sites.length;
  const body =
    count > 0
      ? `<div class="list">${manifest.sites.map(renderSiteRow).join("")}</div>`
      : `<div class="empty">
          <p>No snapshots frozen yet.</p>
          <pre><code>bun run freeze blog before --from-url https://blog.hmziq.rs --live https://blog.hmziq.rs --name Blog
bun run freeze blog after --from-dir ../blog/apps/web/dist --live https://blog.hmziq.rs --name Blog</code></pre>
        </div>`;

  return `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <title>diff.hmziq.rs — Before &amp; After</title>
  <script>
    (function(){
      try {
        var t = localStorage.getItem("diff-theme");
        if (t === "light") document.documentElement.classList.remove("dark");
      } catch(_) {}
    })();
  </script>
  <style>
    :root {
      --bg: oklch(1 0 0);
      --fg: oklch(0.08 0 0);
      --card: oklch(1 0 0);
      --muted: oklch(0.42 0 0);
      --border: oklch(0.86 0 0);
      --surface: oklch(0.97 0 0);
      --accent: oklch(0.72 0.165 52);
      --accent-ink: oklch(0.42 0.11 48);
    }
    html.dark {
      --bg: oklch(0.145 0 0);
      --fg: oklch(0.985 0 0);
      --card: oklch(0.205 0 0);
      --muted: oklch(0.708 0 0);
      --border: oklch(1 0 0 / 10%);
      --surface: oklch(0.24 0 0);
      --accent: oklch(0.72 0.165 52);
      --accent-ink: oklch(0.72 0.165 52);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--fg);
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      max-width: 880px;
      margin: 0 auto;
      padding: 40px 20px 80px;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 24px;
      border-bottom: 1px solid var(--border);
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-weight: 600;
      font-size: 15px;
      letter-spacing: -0.02em;
    }
    .brand-dot {
      width: 8px;
      height: 8px;
      border-radius: 2px;
      background: var(--accent);
    }
    .theme-btn {
      appearance: none;
      background: transparent;
      color: var(--muted);
      border: 1px solid var(--border);
      border-radius: 8px;
      height: 30px;
      padding: 0 10px;
      font-size: 12px;
      cursor: pointer;
    }
    .theme-btn:hover { color: var(--fg); background: var(--surface); }

    .intro {
      padding: 36px 0 28px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: clamp(26px, 4vw, 36px);
      font-weight: 600;
      letter-spacing: -0.03em;
      line-height: 1.15;
    }
    .lead {
      margin: 0;
      max-width: 60ch;
      color: var(--muted);
      font-size: 15px;
      line-height: 1.6;
    }
    .list {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .site-card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px;
    }
    .site-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
      margin-bottom: 14px;
    }
    .site-title-group {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .symbol {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border-radius: 8px;
      background: var(--surface);
      border: 1px solid var(--border);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      font-weight: 600;
      color: var(--accent-ink);
      flex-shrink: 0;
    }
    h2 {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
      letter-spacing: -0.02em;
    }
    .site-sub {
      margin: 2px 0 0;
      font-size: 13px;
      color: var(--muted);
    }
    .site-actions {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .action {
      display: inline-flex;
      align-items: center;
      height: 30px;
      padding: 0 11px;
      border-radius: 8px;
      border: 1px solid var(--border);
      color: var(--muted);
      text-decoration: none;
      font-size: 12.5px;
      font-weight: 500;
    }
    .action:hover { color: var(--fg); background: var(--surface); }
    .action.primary {
      color: oklch(0.145 0 0);
      background: var(--accent);
      border-color: transparent;
    }
    .action.primary:hover { opacity: 0.92; background: var(--accent); color: oklch(0.145 0 0); }

    .eras {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 10px;
    }
    .era-card {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 12px 14px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: inherit;
      text-decoration: none;
    }
    .era-card:hover { background: var(--surface); }
    .era-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
    }
    .era-label {
      font-size: 13.5px;
      font-weight: 500;
    }
    .era-id {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: var(--muted);
    }
    .era-meta {
      font-size: 12px;
      color: var(--muted);
    }
    .empty {
      padding: 24px;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: var(--card);
    }
    .empty p { margin: 0 0 12px; color: var(--muted); font-size: 14px; }
    .empty pre {
      margin: 0;
      padding: 14px;
      border-radius: 8px;
      background: var(--bg);
      border: 1px solid var(--border);
      overflow-x: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      line-height: 1.6;
    }
    footer {
      margin-top: 48px;
      padding-top: 20px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      font-size: 12px;
      color: var(--muted);
    }
    footer a { color: inherit; text-decoration: none; }
    footer a:hover { color: var(--fg); }
  </style>
</head>
<body>
  <div class="shell">
    <header>
      <div class="brand">
        <span class="brand-dot" aria-hidden="true"></span>
        <span>diff.hmziq.rs</span>
      </div>
      <button class="theme-btn" id="theme-toggle" type="button">Theme</button>
    </header>

    <section class="intro">
      <h1>Before &amp; After</h1>
      <p class="lead">
        One-time frozen snapshots of hmziq sites before and after the brand rewrite.
        Firebase, analytics, and live backend APIs are stripped and sandboxed. Every page carries a floating switcher to flip versions in place.
      </p>
    </section>

    <main>${body}</main>

    <footer>
      <span>${count} ${count === 1 ? "site" : "sites"} frozen · Alt+D flips Before ↔ After</span>
      <span><a href="/__diff/manifest.json">manifest.json</a> · <a href="https://hmziq.rs">hmziq.rs</a></span>
    </footer>
  </div>
  <script>
    document.getElementById("theme-toggle").addEventListener("click", function() {
      var dark = document.documentElement.classList.toggle("dark");
      try { localStorage.setItem("diff-theme", dark ? "dark" : "light"); } catch(_) {}
    });
  </script>
</body>
</html>`;
}
