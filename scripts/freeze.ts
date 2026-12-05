import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  guessContentType,
  isBlockedApiPath,
  isBlockedExternalUrl,
  normalizeOrigin,
  rewriteCssUrls,
  sanitizeHtmlStatic,
} from "../src/sanitize";
import type { DiffManifest, DiffSite, DiffSnapshot, SnapshotRoutingMode } from "../src/types";

interface CliOptions {
  siteId: string;
  era: string;
  fromDir?: string;
  fromUrl?: string;
  liveOrigin: string;
  name: string;
  symbol?: string;
  summary?: string;
  label: string;
  date?: string;
  stack?: string;
  routing: SnapshotRoutingMode;
  gitRef?: string;
  bucket: string;
  localRoot: string;
  remote: boolean;
  maxPages: number;
  concurrency: number;
  freezeApis: string[];
  excludePaths: string[];
}

const SKIP_FILES = new Set(["robots.txt", "sw.js", "_headers", "_redirects"]);

function printUsage(): void {
  console.log(`Usage:
  bun run freeze <siteId> <era> (--from-dir <dir> | --from-url <url>) [options]

Examples:
  bun run freeze blog before --from-url https://blog.hmziq.rs \\
    --live https://blog.hmziq.rs --name "Blog" --symbol Bl \\
    --label "Pre-brand" --date "2024–2026" --stack "Astro + DaisyUI"

  bun run freeze blog after --from-dir ../blog/apps/web/dist \\
    --live https://blog.hmziq.rs --name "Blog" --symbol Bl \\
    --label "Brand" --date "2026-11" --stack "Astro + Brand Kit" --remote

Options:
  --from-dir <path>       Freeze from a local static build directory
  --from-url <url>        Crawl and freeze directly from a live site URL
  --live <origin>         Live production origin (defaults to --from-url origin)
  --name <label>          Display name for the index page
  --symbol <2chars>       2-letter symbol badge (e.g. Bl, Hq, Ox)
  --summary <text>        Short description on the index card
  --label <text>          Era label (defaults to "Before" / "After")
  --date <text>           Date or lifespan (e.g. "2024–2026")
  --stack <text>          Stack summary (e.g. "Astro + DaisyUI")
  --routing <ssg|spa>     Routing mode (default: ssg)
  --git-ref <tag/sha>     Optional git tag or commit reference
  --freeze-api <url>      Capture a read-only external JSON endpoint (repeatable)
  --exclude <prefix>      Skip URL path prefixes while crawling (repeatable)
  --max-pages <n>         Max HTML pages when using --from-url (default: 200)
  --concurrency <n>       Parallel fetches / R2 uploads (default: 8)
  --bucket <name>         Cloudflare R2 bucket name (default: hmziq-diff)
  --remote                Upload snapshot + manifest.json to Cloudflare R2
`);
}

function parseArgs(argv: string[]): CliOptions {
  const positionals: string[] = [];
  const flags = new Map<string, string[]>();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      printUsage();
      process.exit(0);
    }
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      if (key === "remote") {
        flags.set("remote", ["true"]);
      } else {
        const val = argv[++i];
        if (val === undefined) throw new Error(`Missing value for --${key}`);
        const list = flags.get(key) ?? [];
        list.push(val);
        flags.set(key, list);
      }
    } else {
      positionals.push(arg);
    }
  }

  const [siteId, era] = positionals;
  if (!siteId || !era) {
    printUsage();
    throw new Error("Both <siteId> and <era> are required (e.g. `blog before`).");
  }
  if (!/^[a-z0-9-]+$/.test(siteId) || !/^[a-z0-9-]+$/.test(era)) {
    throw new Error("siteId and era must be lowercase alphanumeric/hyphen slugs.");
  }

  const getOne = (k: string): string | undefined => flags.get(k)?.[0];
  const fromDir = getOne("from-dir");
  const fromUrl = getOne("from-url");
  if (!fromDir && !fromUrl) {
    throw new Error("Provide either --from-dir <path> or --from-url <url>.");
  }
  if (fromDir && fromUrl) {
    throw new Error("Provide only one of --from-dir or --from-url.");
  }

  const liveRaw = getOne("live") ?? (fromUrl ? normalizeOrigin(fromUrl) : "");
  if (!liveRaw) {
    throw new Error("--live <origin> is required when using --from-dir.");
  }

  const routing = (getOne("routing") ?? "ssg") as SnapshotRoutingMode;
  if (routing !== "ssg" && routing !== "spa") {
    throw new Error("--routing must be `ssg` or `spa`.");
  }

  const defaultLabel =
    era === "before" ? "Before" : era === "after" ? "After" : era;

  return {
    siteId,
    era,
    fromDir: fromDir ? path.resolve(fromDir) : undefined,
    fromUrl,
    liveOrigin: normalizeOrigin(liveRaw),
    name: getOne("name") ?? siteId,
    symbol: getOne("symbol"),
    summary: getOne("summary"),
    label: getOne("label") ?? defaultLabel,
    date: getOne("date"),
    stack: getOne("stack"),
    routing,
    gitRef: getOne("git-ref"),
    bucket: getOne("bucket") ?? "hmziq-diff",
    localRoot: path.resolve(import.meta.dir, "../.local-snapshots"),
    remote: flags.has("remote"),
    maxPages: Number(getOne("max-pages") ?? "200"),
    concurrency: Math.max(1, Number(getOne("concurrency") ?? "8")),
    freezeApis: flags.get("freeze-api") ?? [],
    excludePaths: flags.get("exclude") ?? [],
  };
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

async function walkFiles(rootDir: string, rel = ""): Promise<string[]> {
  const entries = await readdir(path.join(rootDir, rel), { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...(await walkFiles(rootDir, nextRel)));
    } else if (entry.isFile()) {
      results.push(nextRel);
    }
  }
  return results;
}

function shouldSkipFile(relPath: string): boolean {
  const base = path.posix.basename(relPath).toLowerCase();
  if (SKIP_FILES.has(base)) return true;
  if (/^sitemap.*\.xml$/i.test(base)) return true;
  if (base === ".ds_store") return true;
  return false;
}

/**
 * Copies & sanitizes a local static build directory into `outDir`.
 */
async function freezeFromDir(
  opts: CliOptions,
  outDir: string
): Promise<string[]> {
  if (!opts.fromDir) throw new Error("fromDir missing");
  const info = await stat(opts.fromDir);
  if (!info.isDirectory()) throw new Error(`Not a directory: ${opts.fromDir}`);

  const basePath = `/${opts.siteId}/${opts.era}`;
  const files = (await walkFiles(opts.fromDir)).filter((f) => !shouldSkipFile(f));
  const written: string[] = [];

  await runPool(files, opts.concurrency, async (rel) => {
    const srcPath = path.join(opts.fromDir!, rel);
    const dstPath = path.join(outDir, rel);
    await mkdir(path.dirname(dstPath), { recursive: true });

    const lower = rel.toLowerCase();
    if (lower.endsWith(".html") || lower.endsWith(".htm")) {
      const raw = await readFile(srcPath, "utf8");
      const clean = sanitizeHtmlStatic(raw, {
        basePath,
        liveOrigin: opts.liveOrigin,
      });
      await writeFile(dstPath, clean, "utf8");
    } else if (lower.endsWith(".css")) {
      const raw = await readFile(srcPath, "utf8");
      const clean = rewriteCssUrls(raw, basePath, opts.liveOrigin);
      await writeFile(dstPath, clean, "utf8");
    } else {
      const bytes = await readFile(srcPath);
      await writeFile(dstPath, bytes);
    }
    written.push(rel);
  });

  return written;
}

function extractSitemapUrls(xml: string): string[] {
  const urls: string[] = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    urls.push(m[1].trim());
  }
  return urls;
}

function extractUrlsFromHtml(html: string, pageUrl: string): {
  pages: string[];
  assets: string[];
} {
  const pages = new Set<string>();
  const assets = new Set<string>();
  const origin = new URL(pageUrl).origin;

  const resolveSameOrigin = (raw: string): URL | null => {
    const trimmed = raw.trim();
    if (
      !trimmed ||
      trimmed.startsWith("#") ||
      /^(?:mailto|tel|javascript|data|blob):/i.test(trimmed) ||
      isBlockedExternalUrl(trimmed)
    ) {
      return null;
    }
    try {
      const resolved = new URL(trimmed, pageUrl);
      if (resolved.origin !== origin) return null;
      resolved.hash = "";
      return resolved;
    } catch {
      return null;
    }
  };

  // `<a href="...">` -> page candidates (or downloadable asset if extension matches).
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const raw = m[1] ?? m[2] ?? "";
    const u = resolveSameOrigin(raw);
    if (!u) continue;
    if (isBlockedApiPath(u.pathname)) continue;
    const ext = path.posix.extname(u.pathname).toLowerCase();
    if (!ext || ext === ".html" || ext === ".htm") {
      pages.add(u.pathname);
    } else if (ext !== ".xml") {
      assets.add(u.pathname);
    }
  }

  // `<link href>`, `<script src>`, `<img src>`, `<source src>`, `<video poster>` -> assets.
  for (const m of html.matchAll(
    /<(?:link|script|img|source|video|audio)\b[^>]*\b(?:href|src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
  )) {
    const raw = m[1] ?? m[2] ?? "";
    const u = resolveSameOrigin(raw);
    if (!u || isBlockedApiPath(u.pathname)) continue;
    if (u.pathname === "/" || u.pathname.endsWith("/")) continue;
    assets.add(u.pathname);
  }

  // `srcset="..."` -> assets.
  for (const m of html.matchAll(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const srcset = m[1] ?? m[2] ?? "";
    for (const part of srcset.split(",")) {
      const candidate = part.trim().split(/\s+/)[0];
      if (!candidate) continue;
      const u = resolveSameOrigin(candidate);
      if (u && !isBlockedApiPath(u.pathname)) assets.add(u.pathname);
    }
  }

  // Inline `<style>` url(...) -> assets.
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const cssAsset of extractCssAssetPaths(m[1], pageUrl)) {
      assets.add(cssAsset);
    }
  }

  // Inline `<script>` string references to root-relative static assets (e.g. theme-swapped SVGs).
  for (const m of html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    for (const jsAsset of extractJsImportPaths(m[1], pageUrl)) {
      assets.add(jsAsset);
    }
  }

  return { pages: [...pages], assets: [...assets] };
}

function extractCssAssetPaths(css: string, cssUrl: string): string[] {
  const origin = new URL(cssUrl).origin;
  const assets = new Set<string>();
  const patterns = [
    /url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/gi,
    /@import\s+['"]([^'"]+)['"]/gi,
  ];
  for (const re of patterns) {
    for (const m of css.matchAll(re)) {
      const target = m[1]?.trim();
      if (!target || target.startsWith("data:") || isBlockedExternalUrl(target)) continue;
      try {
        const u = new URL(target, cssUrl);
        if (u.origin === origin && !isBlockedApiPath(u.pathname)) {
          assets.add(u.pathname);
        }
      } catch {
        // Ignore invalid URL token.
      }
    }
  }
  return [...assets];
}

function extractJsImportPaths(js: string, jsUrl: string): string[] {
  const origin = new URL(jsUrl).origin;
  const assets = new Set<string>();
  const patterns = [
    /\b(?:from|import)\s*['"](\.{1,2}\/[^'"]+\.(?:m?js|css|json|wasm))['"]/g,
    /\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+\.(?:m?js|css|json|wasm))['"]\s*\)/g,
    /['"](\/[a-z0-9_./-]+\.(?:svg|png|jpe?g|webp|avif|gif|ico|woff2?|ttf|wasm))['"]/gi,
  ];
  for (const re of patterns) {
    for (const m of js.matchAll(re)) {
      const target = m[1]?.trim();
      if (!target) continue;
      try {
        const u = new URL(target, jsUrl);
        if (u.origin === origin && !isBlockedApiPath(u.pathname)) {
          assets.add(u.pathname);
        }
      } catch {
        // Ignore invalid relative import.
      }
    }
  }
  return [...assets];
}

function pagePathToRelFile(pathname: string): string {
  const clean = pathname.replace(/^\/+|\/+$/g, "");
  if (!clean) return "index.html";
  if (clean.endsWith(".html") || clean.endsWith(".htm")) return clean;
  return `${clean}/index.html`;
}

/**
 * Crawls a live site directly from `--from-url` (sitemap + BFS links + same-origin assets),
 * strips Firebase/analytics/consent banners, rewrites paths to `/<site>/<era>/`, and writes to `outDir`.
 */
async function freezeFromUrl(
  opts: CliOptions,
  outDir: string
): Promise<string[]> {
  if (!opts.fromUrl) throw new Error("fromUrl missing");
  const startUrl = new URL(opts.fromUrl);
  const origin = startUrl.origin;
  const basePath = `/${opts.siteId}/${opts.era}`;

  const isExcluded = (p: string): boolean => {
    if (isBlockedApiPath(p)) return true;
    if (p.startsWith("/newsletter/unsubscribe")) return true;
    return opts.excludePaths.some((prefix) => p.startsWith(prefix));
  };

  const pageQueue: string[] = [startUrl.pathname || "/"];
  const seenPages = new Set<string>(pageQueue);
  const assetQueue: string[] = [];
  const seenAssets = new Set<string>();
  const written = new Set<string>();

  // 1. Seed from sitemap-index.xml / sitemap.xml if available.
  const sitemapCandidates = [
    `${origin}/sitemap-index.xml`,
    `${origin}/sitemap.xml`,
  ];
  for (const smUrl of sitemapCandidates) {
    try {
      const res = await fetch(smUrl);
      if (!res.ok) continue;
      const xml = await res.text();
      const locs = extractSitemapUrls(xml);
      for (const loc of locs) {
        if (loc.endsWith(".xml")) {
          try {
            const subRes = await fetch(loc);
            if (!subRes.ok) continue;
            const subXml = await subRes.text();
            for (const subLoc of extractSitemapUrls(subXml)) {
              const u = new URL(subLoc);
              if (u.origin === origin && !isExcluded(u.pathname) && !seenPages.has(u.pathname)) {
                seenPages.add(u.pathname);
                pageQueue.push(u.pathname);
              }
            }
          } catch {
            // Skip unreachable sub-sitemap.
          }
        } else {
          const u = new URL(loc);
          if (u.origin === origin && !isExcluded(u.pathname) && !seenPages.has(u.pathname)) {
            seenPages.add(u.pathname);
            pageQueue.push(u.pathname);
          }
        }
      }
      if (pageQueue.length > 1) break;
    } catch {
      // No sitemap; fall back to BFS from `/`.
    }
  }

  console.log(`Crawling ${origin} (seeded ${pageQueue.length} URLs, max ${opts.maxPages} pages)...`);

  // 2. Crawl HTML pages (BFS up to maxPages).
  let crawledPages = 0;
  let pageIdx = 0;
  while (pageIdx < pageQueue.length && crawledPages < opts.maxPages) {
    const batchSize = Math.min(opts.concurrency, opts.maxPages - crawledPages, pageQueue.length - pageIdx);
    const batch = pageQueue.slice(pageIdx, pageIdx + batchSize);
    pageIdx += batchSize;

    await Promise.all(
      batch.map(async (pathname) => {
        if (isExcluded(pathname)) return;
        const targetUrl = `${origin}${pathname}`;
        try {
          const res = await fetch(targetUrl, {
            headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
          });
          if (!res.ok) return;
          const ct = (res.headers.get("content-type") || "").toLowerCase();
          if (!ct.includes("text/html")) return;

          const rawHtml = await res.text();
          crawledPages++;

          const { pages, assets } = extractUrlsFromHtml(rawHtml, targetUrl);
          for (const nextPage of pages) {
            if (!isExcluded(nextPage) && !seenPages.has(nextPage) && pageQueue.length < opts.maxPages * 2) {
              seenPages.add(nextPage);
              pageQueue.push(nextPage);
            }
          }
          for (const asset of assets) {
            if (!seenAssets.has(asset)) {
              seenAssets.add(asset);
              assetQueue.push(asset);
            }
          }

          const cleanHtml = sanitizeHtmlStatic(rawHtml, {
            basePath,
            liveOrigin: opts.liveOrigin,
          });
          const rel = pagePathToRelFile(pathname);
          const dstPath = path.join(outDir, rel);
          await mkdir(path.dirname(dstPath), { recursive: true });
          await writeFile(dstPath, cleanHtml, "utf8");
          written.add(rel);
        } catch (err) {
          console.warn(`  [warn] skipped page ${pathname}:`, (err as Error).message);
        }
      })
    );
  }

  console.log(`  captured ${crawledPages} HTML pages; downloading ${assetQueue.length}+ static assets...`);

  // 3. Download same-origin assets (and recurse into CSS url(...) references).
  let assetIdx = 0;
  while (assetIdx < assetQueue.length) {
    const batch = assetQueue.slice(assetIdx, assetIdx + opts.concurrency);
    assetIdx += batch.length;

    await Promise.all(
      batch.map(async (assetPath) => {
        const cleanRel = decodeURIComponent(assetPath).replace(/^\/+/, "");
        if (!cleanRel || shouldSkipFile(cleanRel) || written.has(cleanRel)) return;
        const targetUrl = `${origin}${assetPath}`;
        try {
          const res = await fetch(targetUrl);
          if (!res.ok) return;
          const ct = (res.headers.get("content-type") || "").toLowerCase();
          const dstPath = path.join(outDir, cleanRel);
          await mkdir(path.dirname(dstPath), { recursive: true });

          if (ct.includes("text/css") || cleanRel.toLowerCase().endsWith(".css")) {
            const rawCss = await res.text();
            for (const nested of extractCssAssetPaths(rawCss, targetUrl)) {
              if (!seenAssets.has(nested)) {
                seenAssets.add(nested);
                assetQueue.push(nested);
              }
            }
            const cleanCss = rewriteCssUrls(rawCss, basePath, opts.liveOrigin);
            await writeFile(dstPath, cleanCss, "utf8");
          } else if (
            ct.includes("javascript") ||
            cleanRel.toLowerCase().endsWith(".js") ||
            cleanRel.toLowerCase().endsWith(".mjs")
          ) {
            const rawJs = await res.text();
            for (const nested of extractJsImportPaths(rawJs, targetUrl)) {
              if (!seenAssets.has(nested)) {
                seenAssets.add(nested);
                assetQueue.push(nested);
              }
            }
            await writeFile(dstPath, rawJs, "utf8");
          } else {
            const buf = new Uint8Array(await res.arrayBuffer());
            await writeFile(dstPath, buf);
          }
          written.add(cleanRel);
        } catch (err) {
          console.warn(`  [warn] skipped asset ${assetPath}:`, (err as Error).message);
        }
      })
    );
  }

  return [...written];
}

async function captureFrozenApis(
  opts: CliOptions,
  outDir: string
): Promise<Record<string, string> | undefined> {
  if (opts.freezeApis.length === 0) return undefined;
  const mapping: Record<string, string> = {};
  const frozenDir = path.join(outDir, "__frozen");
  await mkdir(frozenDir, { recursive: true });

  for (let i = 0; i < opts.freezeApis.length; i++) {
    const apiUrl = opts.freezeApis[i];
    const res = await fetch(apiUrl);
    if (!res.ok) {
      throw new Error(`Failed to freeze API ${apiUrl}: HTTP ${res.status}`);
    }
    const body = await res.text();
    const safeName = `api-${i}-${apiUrl.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.json`;
    const rel = `__frozen/${safeName}`;
    await writeFile(path.join(outDir, rel), body, "utf8");
    mapping[apiUrl] = rel;
  }

  return mapping;
}

async function loadLocalManifest(localRoot: string): Promise<DiffManifest> {
  const manifestPath = path.join(localRoot, "manifest.json");
  try {
    const raw = await readFile(manifestPath, "utf8");
    return JSON.parse(raw) as DiffManifest;
  } catch {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      sites: [],
    };
  }
}

function upsertManifest(
  manifest: DiffManifest,
  opts: CliOptions,
  frozenApis?: Record<string, string>
): DiffManifest {
  const prefix = `${opts.siteId}/${opts.era}`;
  const snapshot: DiffSnapshot = {
    id: opts.era,
    label: opts.label,
    date: opts.date,
    stack: opts.stack,
    prefix,
    routing: opts.routing,
    frozenAt: new Date().toISOString(),
    gitRef: opts.gitRef,
    sourceUrl: opts.fromUrl,
    frozenApis,
  };

  let site: DiffSite | undefined = manifest.sites.find((s) => s.id === opts.siteId);
  if (!site) {
    site = {
      id: opts.siteId,
      name: opts.name,
      symbol: opts.symbol,
      summary: opts.summary,
      liveOrigin: opts.liveOrigin,
      snapshots: [],
    };
    manifest.sites.push(site);
  } else {
    if (opts.name && opts.name !== opts.siteId) site.name = opts.name;
    if (opts.symbol) site.symbol = opts.symbol;
    if (opts.summary) site.summary = opts.summary;
    site.liveOrigin = opts.liveOrigin;
  }

  const existingIdx = site.snapshots.findIndex((s) => s.id === opts.era);
  if (existingIdx >= 0) {
    site.snapshots[existingIdx] = snapshot;
  } else {
    site.snapshots.push(snapshot);
  }

  // Keep `before` first and `after` second when both exist.
  site.snapshots.sort((a, b) => {
    const rank = (id: string) => (id === "before" ? 0 : id === "after" ? 1 : 2);
    return rank(a.id) - rank(b.id);
  });

  manifest.updatedAt = new Date().toISOString();
  return manifest;
}

async function uploadToR2(
  bucket: string,
  localFile: string,
  r2Key: string
): Promise<void> {
  const contentType = guessContentType(r2Key);
  const proc = Bun.spawn(
    [
      "cf",
      "r2",
      "objects",
      "put",
      r2Key,
      "--bucket-name",
      bucket,
      "--file",
      localFile,
      "--content-type",
      contentType,
    ],
    {
      stdout: "pipe",
      stderr: "pipe",
    }
  );
  const code = await proc.exited;
  if (code !== 0) {
    const errText = await new Response(proc.stderr).text();
    throw new Error(`cf r2 objects put failed for ${r2Key}: ${errText.trim()}`);
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const prefix = `${opts.siteId}/${opts.era}`;
  const outDir = path.join(opts.localRoot, opts.siteId, opts.era);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const writtenFiles = opts.fromDir
    ? await freezeFromDir(opts, outDir)
    : await freezeFromUrl(opts, outDir);

  const frozenApis = await captureFrozenApis(opts, outDir);
  if (frozenApis) {
    writtenFiles.push(...Object.values(frozenApis));
  }

  const manifest = upsertManifest(await loadLocalManifest(opts.localRoot), opts, frozenApis);
  const manifestPath = path.join(opts.localRoot, "manifest.json");
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  console.log(`Frozen ${writtenFiles.length} files to ${outDir}`);

  if (opts.remote) {
    console.log(`Uploading ${writtenFiles.length} files + manifest.json to R2 bucket "${opts.bucket}"...`);
    let uploaded = 0;
    await runPool(writtenFiles, opts.concurrency, async (rel) => {
      await uploadToR2(opts.bucket, path.join(outDir, rel), `${prefix}/${rel}`);
      uploaded++;
      if (uploaded % 25 === 0 || uploaded === writtenFiles.length) {
        console.log(`  uploaded ${uploaded}/${writtenFiles.length}`);
      }
    });
    await uploadToR2(opts.bucket, manifestPath, "manifest.json");
    console.log(`Uploaded manifest.json to R2 bucket "${opts.bucket}".`);
  } else {
    console.log(`Local snapshot ready. Run "bun run dev" to preview at http://localhost:4333/${prefix}/`);
    console.log(`Add --remote when ready to publish to Cloudflare R2 (${opts.bucket}).`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
