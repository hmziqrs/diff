import { renderIndexHtml } from "./pages/index-html";
import { renderSplitHtml } from "./pages/split-html";
import { buildSandboxHeadHtml } from "./sandbox";
import {
  applyRouteMap,
  guessContentType,
  inferSnapshotFromReferer,
  isBlockedApiPath,
  isBlockedExternalUrl,
  resolveDiffRoute,
  rewriteSnapshotUrl,
  rewriteSrcset,
  sanitizeHtmlStatic,
} from "./sanitize";
import { SWITCHER_JS } from "./switcher";
import type { DiffManifest, DiffSite, DiffSnapshot, SnapshotContextPayload } from "./types";

export interface Env {
  SNAPSHOTS: R2Bucket;
}

export interface StoredObject {
  body: BodyInit;
  contentType?: string;
}

export interface SnapshotStore {
  get(key: string): Promise<StoredObject | null>;
}

const EMPTY_MANIFEST: DiffManifest = {
  version: 1,
  updatedAt: new Date(0).toISOString(),
  sites: [],
};

const SNAPSHOT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

const NO_INDEX_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

const UNREGISTER_SW_JS = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", async () => {
  try { await self.registration.unregister(); } catch (_) {}
});`;

function createR2Store(bucket: R2Bucket): SnapshotStore {
  return {
    async get(key: string): Promise<StoredObject | null> {
      const obj = await bucket.get(key);
      if (!obj) return null;
      return {
        body: obj.body,
        contentType: obj.httpMetadata?.contentType,
      };
    },
  };
}

let cachedManifest: { value: DiffManifest; expiresAt: number } | null = null;

async function readManifest(store: SnapshotStore, bypassCache = false): Promise<DiffManifest> {
  const now = Date.now();
  if (!bypassCache && cachedManifest && cachedManifest.expiresAt > now) {
    return cachedManifest.value;
  }
  const obj = await store.get("manifest.json");
  if (!obj) return EMPTY_MANIFEST;
  try {
    const text = await new Response(obj.body).text();
    const parsed = JSON.parse(text) as DiffManifest;
    if (parsed && Array.isArray(parsed.sites)) {
      cachedManifest = { value: parsed, expiresAt: now + 30_000 };
      return parsed;
    }
  } catch {
    return EMPTY_MANIFEST;
  }
  return EMPTY_MANIFEST;
}

function buildKeyCandidates(prefix: string, routePath: string): string[] {
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
  const cleanRoute = routePath.replace(/^\/+/, "");

  if (!cleanRoute) {
    return [`${cleanPrefix}/index.html`];
  }

  const trimmed = cleanRoute.replace(/\/+$/, "");
  const lastSeg = trimmed.split("/").pop() ?? "";
  const looksLikeFile = lastSeg.includes(".") && !trimmed.endsWith(".");

  if (looksLikeFile) {
    return [`${cleanPrefix}/${trimmed}`];
  }

  return [
    `${cleanPrefix}/${trimmed}/index.html`,
    `${cleanPrefix}/${trimmed}.html`,
    `${cleanPrefix}/${trimmed}`,
  ];
}

async function fetchSnapshotObject(
  store: SnapshotStore,
  snapshot: DiffSnapshot,
  routePath: string
): Promise<{ key: string; object: StoredObject } | null> {
  const candidates = buildKeyCandidates(snapshot.prefix, routePath);
  for (const key of candidates) {
    const object = await store.get(key);
    if (object) return { key, object };
  }
  return null;
}

function buildContextPayload(
  site: DiffSite,
  snapshot: DiffSnapshot,
  routePath: string,
  missingFrom?: string
): SnapshotContextPayload {
  return {
    siteId: site.id,
    siteName: site.name,
    liveOrigin: site.liveOrigin,
    currentEra: snapshot.id,
    currentLabel: snapshot.label,
    currentDate: snapshot.date,
    currentStack: snapshot.stack,
    routePath,
    missingFrom,
    snapshots: site.snapshots.map((s) => ({
      id: s.id,
      label: s.label,
      date: s.date,
      stack: s.stack,
      basePath: `/${site.id}/${s.id}`,
    })),
    frozenApis: snapshot.frozenApis,
  };
}

function injectHtmlResponse(
  rawHtml: string,
  site: DiffSite,
  snapshot: DiffSnapshot,
  routePath: string,
  missingFrom?: string
): Response {
  const basePath = `/${site.id}/${snapshot.id}`;
  const ctx = buildContextPayload(site, snapshot, routePath, missingFrom);
  const canonical = `${site.liveOrigin.replace(/\/+$/, "")}${routePath}`;
  const headInject =
    `<meta name="robots" content="noindex, nofollow, noarchive">` +
    `<link rel="canonical" href="${canonical.replace(/"/g, "&quot;")}">` +
    buildSandboxHeadHtml(ctx);
  const bodyInject = `<script src="/__diff/switcher.js" defer></script>`;

  // Run static pass first so stray root paths/analytics/consent banners are always clean.
  let html = sanitizeHtmlStatic(rawHtml, {
    basePath,
    liveOrigin: site.liveOrigin,
  });

  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headInject}\n`);
  } else {
    html = `${headInject}\n${html}`;
  }

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${bodyInject}\n</body>`);
  } else {
    html = `${html}\n${bodyInject}`;
  }

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Content-Security-Policy": SNAPSHOT_CSP,
      ...NO_INDEX_HEADERS,
    },
  });
}

function streamWithHtmlRewriter(
  rawResponse: Response,
  site: DiffSite,
  snapshot: DiffSnapshot,
  routePath: string,
  missingFrom?: string
): Response {
  const basePath = `/${site.id}/${snapshot.id}`;
  const ctx = buildContextPayload(site, snapshot, routePath, missingFrom);
  const canonical = `${site.liveOrigin.replace(/\/+$/, "")}${routePath}`;
  const headInject =
    `<meta name="robots" content="noindex, nofollow, noarchive">` +
    `<link rel="canonical" href="${canonical.replace(/"/g, "&quot;")}">` +
    buildSandboxHeadHtml(ctx);
  const bodyInject = `<script src="/__diff/switcher.js" defer></script>`;

  const rewriteAttr = (attr: string) => ({
    element(el: Element) {
      const val = el.getAttribute(attr);
      if (!val) return;
      const next =
        attr === "srcset"
          ? rewriteSrcset(val, basePath, site.liveOrigin)
          : rewriteSnapshotUrl(val, basePath, site.liveOrigin);
      if (next !== val) el.setAttribute(attr, next);
    },
  });

  const rewriter = new HTMLRewriter()
    .on("head", {
      element(el) {
        el.prepend(headInject, { html: true });
      },
    })
    .on("body", {
      element(el) {
        el.append(bodyInject, { html: true });
      },
    })
    .on('link[rel="canonical"], link[rel="manifest"], meta[name="robots"], #consent-banner', {
      element(el) {
        el.remove();
      },
    })
    .on("script[src]", {
      element(el) {
        const src = el.getAttribute("src");
        if (src && isBlockedExternalUrl(src)) {
          el.remove();
          return;
        }
        if (src) {
          const next = rewriteSnapshotUrl(src, basePath, site.liveOrigin);
          if (next !== src) el.setAttribute("src", next);
        }
      },
    })
    .on("a[href], link[href], area[href]", rewriteAttr("href"))
    .on("img[src], source[src], video[src], audio[src], iframe[src], embed[src]", rewriteAttr("src"))
    .on("img[srcset], source[srcset]", rewriteAttr("srcset"))
    .on("video[poster]", rewriteAttr("poster"))
    .on("form[action]", rewriteAttr("action"));

  const out = rewriter.transform(rawResponse);
  const headers = new Headers(out.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=300");
  headers.set("Content-Security-Policy", SNAPSHOT_CSP);
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");

  return new Response(out.body, { status: 200, headers });
}

export async function handleDiffRequest(
  request: Request,
  store: SnapshotStore,
  options?: { bypassManifestCache?: boolean }
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  // 1. Virtual robots.txt (always disallow crawlers on diff.hmziq.rs).
  if (pathname === "/robots.txt" || pathname.endsWith("/robots.txt")) {
    return new Response("User-agent: *\nDisallow: /\n", {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
        ...NO_INDEX_HEADERS,
      },
    });
  }

  // 2. Unregister any legacy service workers.
  if (pathname === "/sw.js" || pathname.endsWith("/sw.js")) {
    return new Response(UNREGISTER_SW_JS, {
      headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
        ...NO_INDEX_HEADERS,
      },
    });
  }

  // 3. Built-in switcher script.
  if (pathname === "/__diff/switcher.js") {
    return new Response(SWITCHER_JS, {
      headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        ...NO_INDEX_HEADERS,
      },
    });
  }

  const manifest = await readManifest(store, options?.bypassManifestCache);

  // 4. Manifest endpoint.
  if (pathname === "/__diff/manifest.json") {
    return new Response(JSON.stringify(manifest, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60",
        ...NO_INDEX_HEADERS,
      },
    });
  }

  // 5. Index page (`/`).
  if (pathname === "/" || pathname === "/index.html") {
    return new Response(renderIndexHtml(manifest), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=60",
        ...NO_INDEX_HEADERS,
      },
    });
  }

  // 6. Same-origin live Split view (`/__split/<site>?path=...`).
  if (pathname.startsWith("/__split/")) {
    const siteId = decodeURIComponent(pathname.slice("/__split/".length).split("/")[0] ?? "");
    const site = manifest.sites.find((s) => s.id === siteId);
    if (!site || site.snapshots.length < 2) {
      return Response.redirect(new URL("/", url.origin), 302);
    }
    const targetPath = url.searchParams.get("path") || "/";
    return new Response(renderSplitHtml(site, targetPath), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=60",
        ...NO_INDEX_HEADERS,
      },
    });
  }

  // 7. Block any `/api/*` calls outright (both root and snapshot-prefixed).
  if (isBlockedApiPath(pathname)) {
    return new Response(
      JSON.stringify({
        ok: false,
        frozen: true,
        error: "Frozen snapshot — backend APIs are disabled here.",
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          ...NO_INDEX_HEADERS,
        },
      }
    );
  }

  // 8. Resolve `/<site>/<era>/<rest>` or `/<site>/<rest>`.
  const resolved = resolveDiffRoute(pathname, manifest);

  if (!resolved) {
    // Referer fallback: stray root-relative asset fetch (e.g. `/me.json`, `/_astro/x.js`, `/fonts/a.woff2`)
    // made by JS inside `/<site>/<era>/...`.
    const fromReferer = inferSnapshotFromReferer(request.headers.get("Referer"), manifest);
    if (fromReferer) {
      const hit = await fetchSnapshotObject(store, fromReferer.snapshot, pathname);
      if (hit) {
        const contentType = hit.object.contentType || guessContentType(hit.key);
        return new Response(hit.object.body, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Cache-Control": "public, max-age=31536000, immutable",
            ...NO_INDEX_HEADERS,
          },
        });
      }
    }
    return new Response("Snapshot not found", { status: 404, headers: NO_INDEX_HEADERS });
  }

  // Alias redirect: `/blog` or `/blog/posts/x` -> `/blog/<defaultEra>/posts/x`.
  if (resolved.needsDefaultEraRedirect) {
    const dest = new URL(
      `/${resolved.site.id}/${resolved.snapshot.id}${resolved.routePath}${url.search}`,
      url.origin
    );
    return Response.redirect(dest.toString(), 302);
  }

  // Ensure `/<site>/<era>` without trailing slash redirects to `/<site>/<era>/`
  // so relative URLs (`./foo.css`) resolve inside the snapshot folder.
  if (pathname === `/${resolved.site.id}/${resolved.snapshot.id}`) {
    return Response.redirect(new URL(`${pathname}/${url.search}`, url.origin).toString(), 302);
  }

  const { site, snapshot, routePath } = resolved;

  // Block `/<site>/<era>/api/*` calls cleanly.
  if (isBlockedApiPath(routePath)) {
    return new Response(
      JSON.stringify({
        ok: false,
        frozen: true,
        error: "Frozen snapshot — backend APIs are disabled here.",
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          ...NO_INDEX_HEADERS,
        },
      }
    );
  }

  // Lookup requested file in R2.
  let hit = await fetchSnapshotObject(store, snapshot, routePath);

  // If missing, check optional `routeMap` for renamed routes between eras.
  if (!hit) {
    const mapped = applyRouteMap(routePath, snapshot.routeMap);
    if (mapped) {
      const dest = new URL(`/${site.id}/${snapshot.id}${mapped}${url.search}`, url.origin);
      return Response.redirect(dest.toString(), 302);
    }
  }

  // SPA fallback (e.g. TanStack Router / Dioxus client-side routes).
  const acceptsHtml = (request.headers.get("Accept") || "").includes("text/html");
  if (!hit && snapshot.routing === "spa" && acceptsHtml) {
    hit = await fetchSnapshotObject(store, snapshot, "/");
  }

  // Missing page fallback: redirect to snapshot home with `?__missing=<routePath>` so the pill explains it.
  if (!hit) {
    if (acceptsHtml && routePath !== "/") {
      const home = new URL(`/${site.id}/${snapshot.id}/`, url.origin);
      home.searchParams.set("__missing", routePath);
      if (url.searchParams.get("__embed") === "1") {
        home.searchParams.set("__embed", "1");
      }
      return Response.redirect(home.toString(), 302);
    }
    return new Response("Not found in frozen snapshot", { status: 404, headers: NO_INDEX_HEADERS });
  }

  const contentType = hit.object.contentType || guessContentType(hit.key);

  if (contentType.startsWith("text/html")) {
    const missingFrom = url.searchParams.get("__missing") || undefined;
    if (typeof HTMLRewriter !== "undefined") {
      const rawResponse = new Response(hit.object.body, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
      return streamWithHtmlRewriter(rawResponse, site, snapshot, routePath, missingFrom);
    }
    const rawHtml = await new Response(hit.object.body).text();
    return injectHtmlResponse(rawHtml, site, snapshot, routePath, missingFrom);
  }

  const isHashedAsset =
    hit.key.includes("/_astro/") ||
    hit.key.includes("/assets/") ||
    /\.[a-f0-9]{8,}\./i.test(hit.key);

  return new Response(hit.object.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": isHashedAsset
        ? "public, max-age=31536000, immutable"
        : "public, max-age=3600",
      ...NO_INDEX_HEADERS,
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleDiffRequest(request, createR2Store(env.SNAPSHOTS));
  },
};
