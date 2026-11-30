export type SnapshotEra = "before" | "after" | (string & {});

export type SnapshotRoutingMode = "ssg" | "spa";

export interface DiffSnapshot {
  /** Path segment under `/<site>/<id>/`, typically `"before"` or `"after"`. */
  id: SnapshotEra;
  /** Human label shown in the switcher and index (e.g. `"Pre-brand"`, `"Rebrand"`). */
  label: string;
  /** Short date or span (e.g. `"2024–2026"`, `"2026-11"`). */
  date?: string;
  /** Stack summary shown on the index card (e.g. `"Astro + DaisyUI"`). */
  stack?: string;
  /** R2 key prefix where this snapshot's static files live, e.g. `"blog/before"`. */
  prefix: string;
  /** `"ssg"` serves `<path>/index.html`; `"spa"` falls back to `<prefix>/index.html`. */
  routing: SnapshotRoutingMode;
  /** ISO timestamp when this snapshot was frozen. */
  frozenAt: string;
  /** Optional git tag or commit SHA captured for cold source reference. */
  gitRef?: string;
  /** Optional source URL if captured via `--from-url`. */
  sourceUrl?: string;
  /** Optional path rewrites when navigating from another era into this era. */
  routeMap?: Record<string, string>;
  /** Frozen external JSON API responses saved under `<prefix>/__frozen/*.json`. */
  frozenApis?: Record<string, string>;
}

export interface DiffSite {
  /** URL slug under `diff.hmziq.rs/<id>/`, e.g. `"blog"`, `"hmziqrs"`, `"oxlabs"`. */
  id: string;
  /** Display name, e.g. `"Blog"`, `"hmziq.rs"`. */
  name: string;
  /** Optional 2-letter brand symbol, e.g. `"Bl"`, `"Hq"`, `"Ox"`. */
  symbol?: string;
  /** Short description shown on the index page. */
  summary?: string;
  /** Live production origin, e.g. `"https://blog.hmziq.rs"`. */
  liveOrigin: string;
  /** Default era when visiting `/<site>/` directly (defaults to `"after"` if present, else first). */
  defaultEra?: SnapshotEra;
  /** Ordered snapshots for this site (typically `before`, then `after`). */
  snapshots: DiffSnapshot[];
}

export interface DiffManifest {
  version: 1;
  updatedAt: string;
  sites: DiffSite[];
}

export interface SnapshotContextPayload {
  siteId: string;
  siteName: string;
  liveOrigin: string;
  currentEra: string;
  currentLabel: string;
  currentDate?: string;
  currentStack?: string;
  routePath: string;
  missingFrom?: string;
  snapshots: Array<{
    id: string;
    label: string;
    date?: string;
    stack?: string;
    basePath: string;
  }>;
  frozenApis?: Record<string, string>;
}
