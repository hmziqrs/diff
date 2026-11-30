import { describe, expect, it } from "bun:test";
import {
  isBlockedApiPath,
  isBlockedExternalUrl,
  resolveDiffRoute,
  rewriteCssUrls,
  rewriteSnapshotUrl,
  rewriteSrcset,
  sanitizeHtmlStatic,
} from "../src/sanitize";
import type { DiffManifest } from "../src/types";
import { handleDiffRequest, type SnapshotStore } from "../src/worker";

const SAMPLE_MANIFEST: DiffManifest = {
  version: 1,
  updatedAt: "2026-11-30T00:00:00.000Z",
  sites: [
    {
      id: "blog",
      name: "Blog",
      symbol: "Bl",
      summary: "Notes on Rust and UI",
      liveOrigin: "https://blog.hmziq.rs",
      snapshots: [
        {
          id: "before",
          label: "Pre-brand",
          date: "2024–2026",
          stack: "Astro + DaisyUI",
          prefix: "blog/before",
          routing: "ssg",
          frozenAt: "2026-11-30T00:00:00.000Z",
        },
        {
          id: "after",
          label: "Brand",
          date: "2026-11",
          stack: "Astro + Brand Kit",
          prefix: "blog/after",
          routing: "ssg",
          frozenAt: "2026-11-30T00:00:00.000Z",
        },
      ],
    },
  ],
};

function makeMemoryStore(files: Record<string, string>): SnapshotStore {
  return {
    async get(key: string) {
      const value = files[key];
      if (value === undefined) return null;
      return { body: value };
    },
  };
}

describe("sanitize helpers", () => {
  it("rewrites root-relative and live-origin URLs without double-prefixing", () => {
    const base = "/blog/before";
    const live = "https://blog.hmziq.rs";

    expect(rewriteSnapshotUrl("/_astro/main.css", base, live)).toBe("/blog/before/_astro/main.css");
    expect(rewriteSnapshotUrl("/", base, live)).toBe("/blog/before/");
    expect(rewriteSnapshotUrl("/blog/before/posts/hi", base, live)).toBe("/blog/before/posts/hi");
    expect(rewriteSnapshotUrl("https://blog.hmziq.rs/posts/hi#top", base, live)).toBe(
      "/blog/before/posts/hi#top"
    );
    expect(rewriteSnapshotUrl("https://nutter.tools", base, live)).toBe("https://nutter.tools");
    expect(rewriteSnapshotUrl("#heading", base, live)).toBe("#heading");
    expect(rewriteSnapshotUrl("mailto:hi@hmziq.rs", base, live)).toBe("mailto:hi@hmziq.rs");
    expect(rewriteSnapshotUrl("/__diff/switcher.js", base, live)).toBe("/__diff/switcher.js");
  });

  it("rewrites srcset and CSS urls", () => {
    expect(rewriteSrcset("/img/a.webp 1x, /img/b.webp 2x", "/blog/before")).toBe(
      "/blog/before/img/a.webp 1x, /blog/before/img/b.webp 2x"
    );

    const css = `@font-face{src:url('/fonts/onest.woff2')} .hero{background:url("/bg.png");}`;
    const out = rewriteCssUrls(css, "/blog/after");
    expect(out).toContain("url('/blog/after/fonts/onest.woff2')");
    expect(out).toContain('url("/blog/after/bg.png")');
  });

  it("detects blocked Firebase, analytics, Turnstile, and API URLs", () => {
    expect(isBlockedExternalUrl("https://www.googletagmanager.com/gtag/js?id=G-123")).toBe(true);
    expect(isBlockedExternalUrl("https://challenges.cloudflare.com/turnstile/v0/api.js")).toBe(true);
    expect(isBlockedExternalUrl("https://firebaseinstallations.googleapis.com/v1/projects")).toBe(
      true
    );
    expect(isBlockedExternalUrl("https://r2.blog.hmziq.rs/cover.webp")).toBe(false);

    expect(isBlockedApiPath("/api/newsletter/subscribe")).toBe(true);
    expect(isBlockedApiPath("/posts/api-design")).toBe(false);
  });

  it("strips Firebase/Turnstile scripts, canonical/robots/manifest, and nested #consent-banner", () => {
    const raw = `<!doctype html>
<html>
<head>
  <link rel="canonical" href="https://blog.hmziq.rs/posts/hi">
  <link rel="manifest" href="/site.webmanifest">
  <meta name="robots" content="index,follow">
  <link rel="stylesheet" href="/_astro/app.css">
  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async></script>
  <script>window.__initAnalytics?.();</script>
</head>
<body>
  <a href="/posts/hi">Post</a>
  <div id="consent-banner"><div><p>Cookies</p></div></div>
  <main>Hello</main>
</body>
</html>`;

    const clean = sanitizeHtmlStatic(raw, {
      basePath: "/blog/before",
      liveOrigin: "https://blog.hmziq.rs",
    });

    expect(clean).not.toContain("turnstile");
    expect(clean).not.toContain("__initAnalytics");
    expect(clean).not.toContain("consent-banner");
    expect(clean).not.toContain('rel="canonical"');
    expect(clean).not.toContain('rel="manifest"');
    expect(clean).toContain('href="/blog/before/_astro/app.css"');
    expect(clean).toContain('href="/blog/before/posts/hi"');
    expect(clean).toContain("<main>Hello</main>");
  });

  it("resolves direct era routes and default era aliases", () => {
    const direct = resolveDiffRoute("/blog/before/posts/hi/", SAMPLE_MANIFEST);
    expect(direct?.snapshot.id).toBe("before");
    expect(direct?.routePath).toBe("/posts/hi/");
    expect(direct?.needsDefaultEraRedirect).toBe(false);

    const alias = resolveDiffRoute("/blog/posts/hi", SAMPLE_MANIFEST);
    expect(alias?.snapshot.id).toBe("after");
    expect(alias?.routePath).toBe("/posts/hi");
    expect(alias?.needsDefaultEraRedirect).toBe(true);
  });
});

describe("Worker request handling", () => {
  const store = makeMemoryStore({
    "manifest.json": JSON.stringify(SAMPLE_MANIFEST),
    "blog/before/index.html": `<!doctype html><html><head><title>Old Blog</title></head><body><h1>Old Home</h1></body></html>`,
    "blog/before/posts/hello/index.html": `<!doctype html><html><head><link rel="stylesheet" href="/_astro/a.css"></head><body><div id="consent-banner"><div>Banner</div></div><a href="https://blog.hmziq.rs/">Home</a></body></html>`,
    "blog/before/fonts/onest.woff2": "FONTBYTES",
    "blog/after/index.html": `<!doctype html><html><head><title>New Blog</title></head><body><h1>New Home</h1></body></html>`,
  });

  it("serves index page and robots.txt", async () => {
    const indexRes = await handleDiffRequest(new Request("https://diff.hmziq.rs/"), store, {
      bypassManifestCache: true,
    });
    expect(indexRes.status).toBe(200);
    const html = await indexRes.text();
    expect(html).toContain("diff.hmziq.rs");
    expect(html).toContain("/__split/blog");
    expect(indexRes.headers.get("X-Robots-Tag")).toContain("noindex");

    const robotsRes = await handleDiffRequest(
      new Request("https://diff.hmziq.rs/robots.txt"),
      store
    );
    expect(await robotsRes.text()).toBe("User-agent: *\nDisallow: /\n");
  });

  it("redirects /blog/posts/hello to default era /blog/after/posts/hello", async () => {
    const res = await handleDiffRequest(
      new Request("https://diff.hmziq.rs/blog/posts/hello"),
      store,
      { bypassManifestCache: true }
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://diff.hmziq.rs/blog/after/posts/hello");
  });

  it("injects sandbox, canonical, noindex, CSP, and switcher on frozen HTML pages", async () => {
    const res = await handleDiffRequest(
      new Request("https://diff.hmziq.rs/blog/before/posts/hello/"),
      store,
      { bypassManifestCache: true }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Security-Policy")).toContain("connect-src 'self'");
    expect(res.headers.get("X-Robots-Tag")).toContain("noindex");

    const html = await res.text();
    expect(html).toContain('meta name="robots" content="noindex, nofollow, noarchive"');
    expect(html).toContain('link rel="canonical" href="https://blog.hmziq.rs/posts/hello/"');
    expect(html).toContain("data-hmziq-diff-sandbox");
    expect(html).toContain("/__diff/switcher.js");
    expect(html).toContain('href="/blog/before/_astro/a.css"');
    expect(html).toContain('href="/blog/before/"');
    expect(html).not.toContain("consent-banner");
  });

  it("blocks /api/* requests inside and outside snapshot prefixes", async () => {
    const res1 = await handleDiffRequest(
      new Request("https://diff.hmziq.rs/blog/before/api/newsletter/subscribe", { method: "POST" }),
      store,
      { bypassManifestCache: true }
    );
    expect(res1.status).toBe(503);
    expect((await res1.json()) as { frozen: boolean }).toMatchObject({ frozen: true });

    const res2 = await handleDiffRequest(
      new Request("https://diff.hmziq.rs/api/newsletter/subscribe", { method: "POST" }),
      store,
      { bypassManifestCache: true }
    );
    expect(res2.status).toBe(503);
  });

  it("redirects missing HTML routes to snapshot home with __missing param", async () => {
    const res = await handleDiffRequest(
      new Request("https://diff.hmziq.rs/blog/before/posts/new-2027/", {
        headers: { Accept: "text/html" },
      }),
      store,
      { bypassManifestCache: true }
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(
      "https://diff.hmziq.rs/blog/before/?__missing=%2Fposts%2Fnew-2027%2F"
    );
  });

  it("falls back via Referer for stray root-relative asset requests", async () => {
    const res = await handleDiffRequest(
      new Request("https://diff.hmziq.rs/fonts/onest.woff2", {
        headers: { Referer: "https://diff.hmziq.rs/blog/before/posts/hello/" },
      }),
      store,
      { bypassManifestCache: true }
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("FONTBYTES");
  });

  it("renders same-origin split comparison view", async () => {
    const res = await handleDiffRequest(
      new Request("https://diff.hmziq.rs/__split/blog?path=/posts/hello/"),
      store,
      { bypassManifestCache: true }
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("/blog/before/posts/hello/?__embed=1");
    expect(html).toContain("/blog/after/posts/hello/?__embed=1");
  });
});
