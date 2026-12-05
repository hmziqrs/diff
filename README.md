# diff.hmziq.rs

Frozen, one-time **Before & After** showcase for the hmziq brand rewrite.

- **Single domain**: `https://diff.hmziq.rs/<site>/before/` and `https://diff.hmziq.rs/<site>/after/`
- **Live sites stay untouched**: no switcher scripts or extra assets on production sites.
- **Zero live tracking or backend calls**: Firebase, Google Analytics, Turnstile, cookie consent banners, and `/api/*` endpoints (like newsletter signups) are stripped at freeze time and sandboxed at runtime.
- **Floating switcher on every page**: flip `Before` ↔ `After` (preserving route + scroll position, `Alt+D` shortcut), open same-origin live **Split** compare, or jump to the real live site.

## First-Time Cloudflare Setup

```bash
# 1. Create the R2 bucket once
cf r2 buckets create --name hmziq-diff

# 2. Deploy the Worker (auto-creates DNS + SSL for diff.hmziq.rs)
bun run deploy
```

## Freezing a Site (One-Time Per Migration)

### Option A: Capture "Before" directly from the live site (no build / no `.env` / no Firebase keys)
```bash
bun run freeze blog before \
  --from-url https://blog.hmziq.rs \
  --live https://blog.hmziq.rs \
  --name "Blog" \
  --symbol Bl \
  --summary "Writing on Rust, UI craft, and tools" \
  --label "Pre-brand" \
  --date "2024–2026" \
  --stack "Astro + DaisyUI"
```

### Option B: Capture "After" from a local static build
```bash
bun run freeze blog after \
  --from-dir ../blog/apps/web/dist \
  --live https://blog.hmziq.rs \
  --name "Blog" \
  --symbol Bl \
  --label "Brand" \
  --date "2026-11" \
  --stack "Astro + Brand Kit"
```

Add `--remote` to either command to upload the frozen files + `manifest.json` to Cloudflare R2 (`hmziq-diff`).

For sites that fetch a live JSON API on the client (e.g. `hmziq.rs` fetching `blog.hmziq.rs/api/index.json`), pass `--freeze-api https://blog.hmziq.rs/api/index.json` so the response is frozen forever alongside the HTML.

## Local Preview

```bash
bun run dev
# -> http://localhost:4333/
```

## Verification

```bash
bun run typecheck
bun test
```
