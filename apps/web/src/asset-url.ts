/**
 * Resolves a static asset path from `apps/web/public/` against Vite's `BASE_URL`
 * so assets work both on web (`/` base) and Electron `file://` (`./` base).
 */
export function resolvePublicAssetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, "");
  const envBase =
    typeof import.meta !== "undefined" &&
    typeof (import.meta as { env?: { BASE_URL?: unknown } }).env?.BASE_URL === "string"
      ? (import.meta as { env: { BASE_URL: string } }).env.BASE_URL
      : "/";
  const normalizedBase = envBase.endsWith("/") ? envBase : `${envBase}/`;
  return `${normalizedBase}${clean}`;
}
