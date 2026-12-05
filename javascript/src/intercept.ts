/**
 * Transparent fetch interception.
 *
 * Install once at boot, then pass `credential.STRIPE_KEY` anywhere a key would
 * normally go. The marker is replaced by a key name in an AgentSecrets request;
 * the real value is injected by the resolver or local proxy, never by this SDK.
 */

import type { SdkConfig } from "./config.js";
import { resolveConfig } from "./config.js";
import { isCredentialPlaceholder, secretKeyFromPlaceholder } from "./credential.js";
import { cloudCall } from "./cloud.js";
import { localCall } from "./local.js";
import type { CallOptions } from "./types.js";

let originalFetch: typeof globalThis.fetch | null = null;

function placeholdersIn(headers: Headers): { bearer?: string; headers: Record<string, string> } {
  const result: { bearer?: string; headers: Record<string, string> } = { headers: {} };
  for (const [name, value] of headers.entries()) {
    if (name.toLowerCase() === "authorization") {
      const match = value.match(/^Bearer\s+(AS_SECRET_[A-Za-z0-9_]+)$/i);
      if (match) {
        const key = secretKeyFromPlaceholder(match[1]!);
        if (key !== undefined) result.bearer = key;
        continue;
      }
    }
    if (!isCredentialPlaceholder(value)) continue;
    const key = secretKeyFromPlaceholder(value)!;
    if (name.toLowerCase() === "authorization" && /^Bearer\s+/i.test(value)) {
      result.bearer = key;
    } else {
      result.headers[name] = key;
    }
  }
  return result;
}

/**
 * Replace globalThis.fetch with a wrapper that resolves credential markers.
 * Returns a function that restores the original fetch.
 */
export function installInterceptor(config: SdkConfig = {}): () => void {
  if (originalFetch !== null) return () => {};
  const resolved = resolveConfig(config);
  const baseFetch = globalThis.fetch;
  originalFetch = baseFetch;

  globalThis.fetch = async function agentSecretsFetch(
    input: Request | URL | string,
    init?: RequestInit
  ): Promise<Response> {
    const request = input instanceof Request ? input : new Request(input, init);
    const found = placeholdersIn(request.headers);
    const hasAny = found.bearer !== undefined || Object.keys(found.headers).length > 0;
    if (!hasAny) return baseFetch(input, init);

    const headers: Record<string, string> = {};
    for (const [name, value] of request.headers.entries()) {
      if (isCredentialPlaceholder(value)) continue;
      headers[name] = value;
    }

    const allowedMethods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
    const method = (
      allowedMethods.has(request.method) ? request.method : "GET"
    ) as NonNullable<CallOptions["method"]>;

    const opts: CallOptions = {
      url: request.url,
      method,
      headers,
      ...(found.bearer !== undefined ? { bearer: found.bearer } : {}),
      header: found.headers,
      ...(resolved.workspace !== undefined ? { workspace: resolved.workspace } : {}),
      ...(resolved.project !== undefined ? { project: resolved.project } : {}),
      ...(resolved.environment !== undefined ? { environment: resolved.environment } : {}),
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      opts.body = await request.clone().text();
    }

    const response = resolved.mode === "cloud"
      ? await cloudCall(opts, resolved, baseFetch)
      : await localCall(opts, resolved);

    return new Response(response.text, {
      status: response.statusCode,
      headers: response.headers,
    });
  } as typeof globalThis.fetch;

  return () => {
    if (originalFetch !== null) {
      globalThis.fetch = originalFetch;
      originalFetch = null;
    }
  };
}

export function uninstallInterceptor(): void {
  if (originalFetch !== null) {
    globalThis.fetch = originalFetch;
    originalFetch = null;
  }
}
