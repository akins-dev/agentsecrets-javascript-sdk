/**
 * SDK configuration and mode resolution.
 *
 * Mode is explicit. A workload token in the environment does not silently
 * move a local workflow onto the billed cloud path. This matches the CLI's
 * precedence and the Python SDK.
 */

import { ConfigurationError } from "./types.js";

export type SdkMode = "local" | "cloud";

export interface SdkConfig {
  /** Force a mode. Otherwise AGENTSECRETS_MODE, then AGENTSECRETS_USE_CLOUD. */
  mode?: SdkMode;
  /** Local proxy port. Default: 8765 or AGENTSECRETS_PORT. */
  port?: number;
  /** Local CLI path. Default: agentsecrets on PATH. */
  binaryPath?: string;
  /** Auto-start the local proxy when it is down. Default: true. */
  autoStart?: boolean;
  /** Cloud resolver. Default: https://resolver.agentsecrets.tech */
  cloudResolverUrl?: string;
  /** Control plane for management endpoints. Default: https://api.agentsecrets.tech */
  controlPlaneUrl?: string;
  /** Workload token. Default: AGENTSECRETS_TOKEN or AS_AGENT_TOKEN. */
  token?: string;
  /** Workspace hint for routed control planes and cloud scoping. */
  workspace?: string;
  /** Project scope for management and login-posture calls. */
  project?: string;
  /** Environment scope. Default: AGENTSECRETS_ENV or AGENTSECRETS_AS_ENV. */
  environment?: string;
  /** Request timeout in ms. Default: 30000. */
  timeout?: number;
}

export const DEFAULT_PORT = 8765;
export const DEFAULT_RESOLVER_URL = "https://resolver.agentsecrets.tech";
export const DEFAULT_CONTROL_PLANE_URL = "https://api.agentsecrets.tech";

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

function parseCloud(value: string): SdkMode {
  const v = value.toLowerCase();
  if (v === "true" || v === "1") return "cloud";
  if (v === "false" || v === "0") return "local";
  throw new ConfigurationError(`AGENTSECRETS_USE_CLOUD must be true, 1, false or 0, got "${value}"`);
}

/**
 * Resolve mode with CLI precedence: explicit > AGENTSECRETS_MODE >
 * AGENTSECRETS_USE_CLOUD > local. Conflicting env vars fail closed.
 */
export function resolveMode(explicit?: SdkMode): SdkMode {
  if (explicit !== undefined) {
    if (explicit !== "local" && explicit !== "cloud") {
      throw new ConfigurationError(`mode must be "local" or "cloud", got "${String(explicit)}"`);
    }
    return explicit;
  }

  const modeVar = env("AGENTSECRETS_MODE");
  const cloudVar = env("AGENTSECRETS_USE_CLOUD");
  if (modeVar !== undefined) {
    const parsed = modeVar.toLowerCase();
    if (parsed !== "local" && parsed !== "cloud") {
      throw new ConfigurationError(`AGENTSECRETS_MODE must be "local" or "cloud", got "${modeVar}"`);
    }
    if (cloudVar !== undefined && parseCloud(cloudVar) !== parsed) {
      throw new ConfigurationError("AGENTSECRETS_MODE conflicts with AGENTSECRETS_USE_CLOUD; set only one");
    }
    return parsed;
  }
  if (cloudVar !== undefined) return parseCloud(cloudVar);
  return "local";
}

export interface ResolvedConfig {
  mode: SdkMode;
  port: number;
  binaryPath: string;
  autoStart: boolean;
  cloudResolverUrl: string;
  controlPlaneUrl: string;
  token?: string;
  workspace?: string;
  project?: string;
  environment?: string;
  timeout: number;
}

export function resolveConfig(config: SdkConfig = {}): ResolvedConfig {
  const port = config.port ?? (() => {
    const value = Number(env("AGENTSECRETS_PORT") ?? "");
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_PORT;
  })();

  const token = config.token ?? env("AGENTSECRETS_TOKEN") ?? env("AS_AGENT_TOKEN");
  const environment = config.environment ?? env("AGENTSECRETS_ENV") ?? env("AS_ENV");

  const resolved: ResolvedConfig = {
    mode: resolveMode(config.mode),
    port,
    binaryPath: config.binaryPath ?? env("AGENTSECRETS_BINARY") ?? "agentsecrets",
    autoStart: config.autoStart ?? true,
    // The resolver host is fixed. Only the low-level transport argument may
    // point at another URL, for tests against a local server. No environment
    // variable can move resolution or billing off the official host.
    cloudResolverUrl: (config.cloudResolverUrl ?? DEFAULT_RESOLVER_URL).replace(/\/$/, ""),
    controlPlaneUrl: (config.controlPlaneUrl ?? env("AGENTSECRETS_API_URL") ?? DEFAULT_CONTROL_PLANE_URL).replace(/\/$/, ""),
    timeout: config.timeout ?? 30_000,
  };
  if (token !== undefined) resolved.token = token;
  const workspace = config.workspace ?? env("AGENTSECRETS_WORKSPACE");
  const project = config.project ?? env("AGENTSECRETS_PROJECT");
  if (workspace !== undefined) resolved.workspace = workspace;
  if (project !== undefined) resolved.project = project;
  if (environment !== undefined) resolved.environment = environment;
  return resolved;
}
