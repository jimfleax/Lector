export declare const ALLOWED_DESKTOP_DEV_KEYS: readonly string[];
export declare function parseDotEnv(content: string): Record<string, string>;
export declare function buildDesktopDevEnv(
  repoRoot: string,
  baseEnv?: NodeJS.ProcessEnv,
): Record<string, string>;
