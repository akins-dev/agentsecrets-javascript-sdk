/**
 * Cloud engine: talk directly to the hosted resolver.
 *
 * The SDK sends key NAMES and receives sanitized response envelopes. It never
 * receives a secret value. A non-JSON 2xx is rejected, never passed through.
 */

import {
  AgentSecretsError,
  AgentSecretsResponse,
  AuthenticationError,
  DomainNotAllowed,
  ForbiddenError,
  RateLimitError,
  SecretNotFound,
  UpstreamError,
  type CallOptions,
} from "./types.js";
import type { ResolvedConfig } from "./config.js";
import { isCredentialPlaceholder, secretKeyFromPlaceholder } from "./credential.js";

interface ResolverEnvelope {
  status_code?: number;
  status?: number;
  headers?: Record<string, string | string[]>;
  body?: string;
  redacted?: boolean;
  duration_ms?: number;
  error_code?: string;
  error?: string;
  message?: string;
}

function handle(key: string): string {
  const normalized = secretKeyFromPlaceholder(key) ?? key;
  return `{{${normalized}}}`;
}

function cloudHeaders(opts: CallOptions): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(opts.headers ?? {})) {
    if (name.toLowerCase().startsWith("x-as-")) continue;
    if (value.includes("AS_SECRET_")) continue; // rewritten below
    headers[name] = value;
  }

  // The v4 resolver substitutes {{KEY}} handles in header values. It does not
  // accept X-AS-Inject-* control headers; those belong to the local CLI.
  if (opts.bearer) headers["Authorization"] = `Bearer ${handle(opts.bearer)}`;
  else if (opts.basic) headers["Authorization"] = `Basic ${handle(opts.basic)}`;

  for (const [name, key] of Object.entries(opts.header ?? {})) {
    headers[name] = handle(key);
  }

  if (opts.query !== undefined || opts.bodyField !== undefined || opts.formField !== undefined) {
    throw new AgentSecretsError(
      "query, bodyField, and formField injection are CLI-only. In cloud mode put {{KEY}} handles in headers or body."
    );
  }

  for (const [name, value] of Object.entries(opts.headers ?? {})) {
    const key = secretKeyFromPlaceholder(value);
    if (key === undefined) continue;
    if (name.toLowerCase() === "authorization" && /^Bearer\s+AS_SECRET_/i.test(value)) {
      headers["Authorization"] = `Bearer ${handle(key)}`;
    } else {
      headers[name] = handle(key);
    }
  }
  return headers;
}

function mapResolverError(status: number, envelope: ResolverEnvelope, url: string): Error {
  const code = String(envelope.error_code ?? envelope.error ?? "").toLowerCase();
  const message = String(envelope.message ?? envelope.error ?? `resolver returned ${status}`);
  if (status === 401 || code.includes("unauthorized") || code.includes("invalid_token")) return new AuthenticationError(message);
  if (code.includes("domain_not_in_allowlist") || code.includes("empty_allowlist") || code.includes("ssrf")) {
    const domain = message.match(/'([^']+)'/)?.[1] ?? new URL(url).host;
    return new DomainNotAllowed(domain);
  }
  if (code.includes("not_found_in_keychain") || code.includes("secret_not_found")) return new SecretNotFound(message);
  if (status === 403 || code.includes("permission") || code.includes("forbidden")) return new ForbiddenError(message);
  if (status === 429 || code.includes("quota")) return new RateLimitError(message);
  if (status >= 400) return new UpstreamError(status, message.slice(0, 500), url);
  return new AgentSecretsError(message);
}

function flattenHeaders(raw: Record<string, string | string[]> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw ?? {})) out[name] = Array.isArray(value) ? value.join(", ") : String(value);
  return out;
}

export async function cloudCall(
  opts: CallOptions,
  config: ResolvedConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch
): Promise<AgentSecretsResponse> {
  if (config.token === undefined) {
    throw new AuthenticationError("Cloud mode requires a workload token. Set AGENTSECRETS_TOKEN or pass config.token.");
  }
  const method = (opts.method ?? "GET").toUpperCase();
  const start = Date.now();
  const payload: Record<string, unknown> = {
    target_url: opts.url,
    method,
    headers: cloudHeaders(opts),
    scope: {
      ...(opts.workspace ?? config.workspace ? { workspace_id: opts.workspace ?? config.workspace } : {}),
      ...(opts.project ?? config.project ? { project_id: opts.project ?? config.project } : {}),
      ...(opts.environment ?? config.environment ? { environment: opts.environment ?? config.environment } : {}),
    },
  };
  if (opts.body !== undefined) payload.body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);

  let response: Response;
  try {
    response = await fetchImpl(`${config.cloudResolverUrl}/v1/resolve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.token}`,
        ...(config.workspace ? { "X-AS-Workspace-ID": config.workspace } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(opts.timeout ?? config.timeout),
    });
  } catch (error: unknown) {
    throw new AgentSecretsError(`Cloud resolver request failed: ${(error as Error).message}`);
  }

  const text = await response.text();
  let envelope: ResolverEnvelope;
  try {
    envelope = JSON.parse(text) as ResolverEnvelope;
  } catch {
    if (response.ok) {
      throw new AgentSecretsError("Cloud resolver returned a non-JSON 2xx; refusing to pass it through.");
    }
    throw new AgentSecretsError(`Cloud resolver returned an unreadable error (${response.status}).`);
  }

  const status = envelope.status_code ?? envelope.status ?? response.status;
  if (!response.ok || status >= 400 || envelope.error_code || envelope.error) {
    throw mapResolverError(response.ok ? status : response.status, envelope, opts.url);
  }

  return new AgentSecretsResponse({
    statusCode: status,
    headers: flattenHeaders(envelope.headers),
    body: new TextEncoder().encode(envelope.body ?? ""),
    redacted: Boolean(envelope.redacted),
    durationMs: envelope.duration_ms ?? Date.now() - start,
  });
}

/** Generic control-plane request used by management sub-clients in cloud mode. */
export async function cloudRequest(
  method: string,
  path: string,
  config: ResolvedConfig,
  body?: unknown,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch
): Promise<{ status: number; data?: unknown }> {
  if (config.token === undefined) throw new AuthenticationError("Cloud management requires a workload token.");
  const init: RequestInit = {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.token}`,
    },
    signal: AbortSignal.timeout(config.timeout),
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await fetchImpl(`${config.controlPlaneUrl}${path}`, init);
  const text = await response.text();
  let parsed: { data?: unknown; message?: string; detail?: string } = {};
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    if (response.ok) throw new AgentSecretsError("Control plane returned a non-JSON 2xx; refusing to pass it through.");
  }
  if (!response.ok) {
    const message = String(parsed.message ?? parsed.detail ?? `control plane returned ${response.status}`);
    if (response.status === 401) throw new AuthenticationError(message);
    if (response.status === 403) throw new ForbiddenError(message);
    if (response.status === 429) throw new RateLimitError(message);
    throw new AgentSecretsError(message);
  }
  return { status: response.status, data: parsed.data };
}

export function assertNoPlaintext(headers: Record<string, string>): void {
  for (const value of Object.values(headers)) {
    if (isCredentialPlaceholder(value)) {
      throw new AgentSecretsError("An unresolved credential placeholder reached the cloud request path.");
    }
  }
}
