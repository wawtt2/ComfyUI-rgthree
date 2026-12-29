/**
 * Returns ComfyUI's base path (no trailing slash) for the current page, e.g. `""` when served at
 * the root or `"/comfyui"` when served under a sub-path.
 *
 * For standalone rgthree pages (like `/rgthree/link_fixer/` or the newer
 * `/api/rgthree/link_fixer/`) the `/rgthree/` marker and an optional preceding `/api` prefix are
 * stripped.
 */
export function getComfyBasePath(): string {
  const pathname = window.location.pathname;
  const marker = "/rgthree/";
  const markerIndex = pathname.indexOf(marker);
  if (markerIndex >= 0) {
    const before = pathname.slice(0, markerIndex);
    return before.endsWith("/api") ? before.slice(0, -4) : before;
  }
  // Main ComfyUI page: strip the trailing file segment ("/comfyui/" -> "/comfyui", "/" -> "").
  return pathname.replace(/\/[^/]*$/, "");
}

/**
 * Returns the base URL for rgthree's server routes (no trailing slash).
 *
 * Newer ComfyUI versions expose every custom route under the `/api` prefix and log a deprecation
 * warning when the unprefixed path is requested, so we always use `/api/rgthree` here.
 */
export function getRgthreeServerBase(): string {
  return `${getComfyBasePath()}/api/rgthree`;
}

/**
 * Returns the base URL for rgthree's own API endpoints (no trailing slash).
 */
export function getRgthreeApiBase(): string {
  return `${getRgthreeServerBase()}/api`;
}
