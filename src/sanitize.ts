import type { DiffManifest, DiffSite, DiffSnapshot } from "./types";

const BLOCKED_HOST_SUFFIXES = [
  "firebaseio.com",
  "firebasestorage.app",
  "firebasestorage.googleapis.com",
  "firebaseinstallations.googleapis.com",
  "firebase.googleapis.com",
  "identitytoolkit.googleapis.com",
  "securetoken.googleapis.com",
  "google-analytics.com",
  "analytics.google.com",
  "googletagmanager.com",
  "doubleclick.net",
  "googlesyndication.com",
  "challenges.cloudflare.com",
  "cloudflareinsights.com",
  "plausible.io",
  "posthog.com",
  "us.i.posthog.com",
  "eu.i.posthog.com",
  "sentry.io",
] as const;

const BLOCKED_INLINE_SCRIPT_PATTERNS = [
  /googletagmanager\.com/i,
  /google-analytics\.com/i,
  /cloudflareinsights\.com/i,
  /challenges\.cloudflare\.com\/turnstile/i,
  /firebaseinstallations\.googleapis\.com/i,
  /\bgtag\s*\(\s*['"]config['"]/i,
  /\bwindow\.__initAnalytics\b/,
];

export function normalizeBasePath(basePath: string): string {
  const trimmed = basePath.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function normalizeOrigin(origin: string): string {
  try {
    return new URL(origin).origin;
  } catch {
    return origin.replace(/\/+$/, "");
  }
}

export function isBlockedExternalUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let candidate = trimmed;
  if (candidate.startsWith("//")) candidate = `https:${candidate}`;
  if (!/^https?:\/\//i.test(candidate)) return false;
  try {
    const host = new URL(candidate).hostname.toLowerCase();
    return BLOCKED_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

export function isBlockedApiPath(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    /\/api\/(newsletter|subscribe|unsubscribe|auth|login|logout|contact|webhook)(\/|$)/i.test(
      pathname
    )
  );
}

export function rewriteSnapshotUrl(
  rawUrl: string,
  basePath: string,
  liveOrigin?: string
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return rawUrl;

  const prefix = normalizeBasePath(basePath);
  if (!prefix) return rawUrl;

  // Leave fragments, data/mailto/tel/js schemes, and protocol-relative URLs untouched.
  if (
    trimmed.startsWith("#") ||
    trimmed.startsWith("?") ||
    trimmed.startsWith("//") ||
    /^(?:mailto|tel|javascript|data|blob):/i.test(trimmed)
  ) {
    return rawUrl;
  }

  // Never rewrite internal diff harness paths.
  if (trimmed.startsWith("/__diff/") || trimmed.startsWith("/__split/")) {
    return rawUrl;
  }

  // Already prefixed with this snapshot base path.
  if (trimmed === prefix || trimmed.startsWith(`${prefix}/`)) {
    return rawUrl;
  }

  // Root-relative URL -> prepend basePath.
  if (trimmed.startsWith("/")) {
    return `${prefix}${trimmed}`;
  }

  // Absolute URL matching the live site's origin -> rewrite into this snapshot.
  if (liveOrigin && /^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const normalizedLive = normalizeOrigin(liveOrigin);
      if (parsed.origin === normalizedLive) {
        // Keep `/api/*` untouched so the sandbox/Worker intercepts it cleanly.
        if (isBlockedApiPath(parsed.pathname)) {
          return `${prefix}${parsed.pathname}${parsed.search}${parsed.hash}`;
        }
        return `${prefix}${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
    } catch {
      return rawUrl;
    }
  }

  return rawUrl;
}

export function rewriteSrcset(
  srcset: string,
  basePath: string,
  liveOrigin?: string
): string {
  if (!srcset.trim()) return srcset;
  return srcset
    .split(",")
    .map((entry) => {
      const part = entry.trim();
      if (!part) return part;
      const wsIdx = part.search(/\s/);
      if (wsIdx === -1) {
        return rewriteSnapshotUrl(part, basePath, liveOrigin);
      }
      const url = part.slice(0, wsIdx);
      const descriptor = part.slice(wsIdx);
      return `${rewriteSnapshotUrl(url, basePath, liveOrigin)}${descriptor}`;
    })
    .join(", ");
}

export function rewriteCssUrls(
  css: string,
  basePath: string,
  liveOrigin?: string
): string {
  const prefix = normalizeBasePath(basePath);
  if (!prefix) return css;

  // Rewrite url(...) declarations.
  let out = css.replace(
    /url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi,
    (match, quote: string, target: string) => {
      if (isBlockedExternalUrl(target)) return match;
      const rewritten = rewriteSnapshotUrl(target, prefix, liveOrigin);
      if (rewritten === target) return match;
      return `url(${quote}${rewritten}${quote})`;
    }
  );

  // Rewrite @import "..." / @import '...'
  out = out.replace(
    /@import\s+(['"])([^'"]+)\1/gi,
    (match, quote: string, target: string) => {
      if (isBlockedExternalUrl(target)) return match;
      const rewritten = rewriteSnapshotUrl(target, prefix, liveOrigin);
      if (rewritten === target) return match;
      return `@import ${quote}${rewritten}${quote}`;
    }
  );

  return out;
}

/**
 * Static build/crawl-time HTML sanitizer.
 * Strips third-party Firebase/analytics/Turnstile scripts, cookie consent
 * banners, canonical/robots/manifest tags, and rewrites root-relative asset
 * and link attributes to `basePath`.
 */
export function sanitizeHtmlStatic(
  html: string,
  options: {
    basePath: string;
    liveOrigin?: string;
    stripIds?: string[];
  }
): string {
  const prefix = normalizeBasePath(options.basePath);
  const liveOrigin = options.liveOrigin;
  let out = html;

  // 1. Strip external script tags targeting blocked Firebase/analytics/Turnstile domains.
  out = out.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script>/gi,
    (full, attrs: string, body: string) => {
      const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const src = srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? "") : "";
      if (src && isBlockedExternalUrl(src)) {
        return "<!-- stripped blocked script -->";
      }
      if (!src && BLOCKED_INLINE_SCRIPT_PATTERNS.some((re) => re.test(body))) {
        return "<!-- stripped analytics script -->";
      }
      return full;
    }
  );

  // 2. Strip canonical, robots, and PWA manifest tags (Worker injects canonical + noindex).
  out = out.replace(/<link\b[^>]*\brel\s*=\s*["']?(?:canonical|manifest)["']?[^>]*>/gi, "");
  out = out.replace(/<meta\b[^>]*\bname\s*=\s*["']?robots["']?[^>]*>/gi, "");

  // 3. Strip known consent banners (e.g. `#consent-banner`) so frozen pages stay clean.
  const idsToStrip = options.stripIds ?? ["consent-banner"];
  for (const id of idsToStrip) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = stripElementById(out, escaped);
  }

  // 4. Rewrite URL attributes (`href`, `src`, `poster`, `action`).
  out = out.replace(
    /\b(href|src|poster|action)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (match, attr: string, dq: string | undefined, sq: string | undefined) => {
      const quote = dq !== undefined ? '"' : "'";
      const val = dq ?? sq ?? "";
      const rewritten = rewriteSnapshotUrl(val, prefix, liveOrigin);
      if (rewritten === val) return match;
      return `${attr}=${quote}${rewritten}${quote}`;
    }
  );

  // 5. Rewrite `srcset` attributes.
  out = out.replace(
    /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (match, dq: string | undefined, sq: string | undefined) => {
      const quote = dq !== undefined ? '"' : "'";
      const val = dq ?? sq ?? "";
      const rewritten = rewriteSrcset(val, prefix, liveOrigin);
      if (rewritten === val) return match;
      return `srcset=${quote}${rewritten}${quote}`;
    }
  );

  // 6. Rewrite inline `<style>` blocks.
  out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs: string, css: string) => {
    return `<style${attrs}>${rewriteCssUrls(css, prefix, liveOrigin)}</style>`;
  });

  return out;
}

/**
 * Balanced-tag removal for a top-level element matching `id="..."` (handles
 * nested tags of the same tagName, e.g. nested `<div>` inside `#consent-banner`).
 */
function stripElementById(html: string, escapedId: string): string {
  const openRe = new RegExp(
    `<([a-z][a-z0-9-]*)\\b[^>]*\\bid\\s*=\\s*["']${escapedId}["'][^>]*>`,
    "i"
  );
  const match = openRe.exec(html);
  if (!match) return html;

  const tagName = match[1].toLowerCase();
  const start = match.index;
  const tagTokenRe = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, "gi");
  tagTokenRe.lastIndex = start;

  let depth = 0;
  let token: RegExpExecArray | null;
  while ((token = tagTokenRe.exec(html)) !== null) {
    const isClosing = Boolean(token[1]);
    const isSelfClosing = token[0].endsWith("/>");
    if (!isClosing && !isSelfClosing) {
      depth++;
    } else if (isClosing) {
      depth--;
      if (depth <= 0) {
        return html.slice(0, start) + html.slice(tagTokenRe.lastIndex);
      }
    }
  }
  return html;
}

export function serializeJsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export interface ResolvedDiffRoute {
  site: DiffSite;
  snapshot: DiffSnapshot;
  /** The era-relative route path starting with `/`, e.g. `/` or `/posts/hello/`. */
  routePath: string;
  /** True when the URL omitted the era (`/blog/posts/x`) and should redirect to `/blog/<defaultEra>/posts/x`. */
  needsDefaultEraRedirect: boolean;
}

export function resolveDiffRoute(
  pathname: string,
  manifest: DiffManifest
): ResolvedDiffRoute | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return null;

  const [siteSlug, maybeEra, ...rest] = segments;
  const site = manifest.sites.find((s) => s.id === siteSlug);
  if (!site || site.snapshots.length === 0) return null;

  const trailingSlash = pathname.endsWith("/") && pathname.length > 1;
  const directSnap = maybeEra
    ? site.snapshots.find((snap) => snap.id === maybeEra)
    : undefined;

  if (directSnap) {
    const joined = rest.length > 0 ? `/${rest.join("/")}${trailingSlash ? "/" : ""}` : "/";
    return {
      site,
      snapshot: directSnap,
      routePath: joined,
      needsDefaultEraRedirect: false,
    };
  }

  const defaultSnap =
    site.snapshots.find((s) => s.id === (site.defaultEra ?? "after")) ??
    site.snapshots[site.snapshots.length - 1];

  const aliasParts = maybeEra ? [maybeEra, ...rest] : [];
  const joined =
    aliasParts.length > 0 ? `/${aliasParts.join("/")}${trailingSlash ? "/" : ""}` : "/";

  return {
    site,
    snapshot: defaultSnap,
    routePath: joined,
    needsDefaultEraRedirect: true,
  };
}

export function inferSnapshotFromReferer(
  refererHeader: string | null,
  manifest: DiffManifest
): ResolvedDiffRoute | null {
  if (!refererHeader) return null;
  try {
    const url = new URL(refererHeader);
    return resolveDiffRoute(url.pathname, manifest);
  } catch {
    return null;
  }
}

export function applyRouteMap(
  routePath: string,
  routeMap?: Record<string, string>
): string | null {
  if (!routeMap) return null;
  const normalized = routePath.endsWith("/") && routePath.length > 1
    ? routePath.slice(0, -1)
    : routePath;

  if (routeMap[routePath]) return routeMap[routePath];
  if (routeMap[normalized]) return routeMap[normalized];

  for (const [pattern, replacement] of Object.entries(routeMap)) {
    if (!pattern.endsWith("/*")) continue;
    const prefix = pattern.slice(0, -1); // includes trailing "/"
    if (routePath.startsWith(prefix)) {
      const tail = routePath.slice(prefix.length);
      return replacement.endsWith("/*")
        ? `${replacement.slice(0, -1)}${tail}`
        : replacement;
    }
  }
  return null;
}

export function guessContentType(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html; charset=utf-8";
  if (lower.endsWith(".css")) return "text/css; charset=utf-8";
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".ico")) return "image/x-icon";
  if (lower.endsWith(".woff2")) return "font/woff2";
  if (lower.endsWith(".woff")) return "font/woff";
  if (lower.endsWith(".ttf")) return "font/ttf";
  if (lower.endsWith(".wasm")) return "application/wasm";
  if (lower.endsWith(".xml")) return "application/xml; charset=utf-8";
  if (lower.endsWith(".txt")) return "text/plain; charset=utf-8";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  return "application/octet-stream";
}
