/**
 * Local engine: delegate to the official `agentsecrets` binary.
 *
 * The binary is the only process authorized to hold the session token and
 * touch the keychain. The SDK passes key NAMES and parses a structured
 * envelope; it never sees a credential value.
 */

import { execFile, spawn as nodeSpawn } from "node:child_process";
import { promisify } from "node:util";
import {
  AgentSecretsError,
  AgentSecretsResponse,
  AuthenticationError,
  CLINotFound,
  DomainNotAllowed,
  ForbiddenError,
  RateLimitError,
  SecretNotFound,
  UpstreamError,
  type CallOptions,
  type SpawnOptions,
  type SpawnResult,
} from "./types.js";
import type { ResolvedConfig } from "./config.js";
import { which } from "./which.js";

const execFileAsync = promisify(execFile);

interface CallEnvelope {
  status?: number;
  status_code?: number;
  headers?: Record<string, string | string[]>;
  body?: string;
  redacted?: boolean;
  duration_ms?: number;
  error?: string;
  message?: string;
}

function flattenHeaders(raw: Record<string, string | string[]> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const [name, value] of Object.entries(raw)) {
    out[name] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  return out;
}

function mapError(envelope: CallEnvelope, url: string): Error {
  const code = String(envelope.error ?? "").toLowerCase();
  const message = String(envelope.message ?? envelope.error ?? "call failed");
  const status = envelope.status ?? envelope.status_code ?? 0;

  if (code.includes("domain_not_in_allowlist") || code.includes("empty_allowlist") || /allowlist/i.test(message)) {
    const domain = (message.match(/'([^']+)'/)?.[1]) ?? new URL(url).host;
    return new DomainNotAllowed(domain);
  }
  if (/not found in keychain|secret '/.test(message.toLowerCase())) {
    return new SecretNotFound(message.match(/secret '([^']+)'/)?.[1] ?? "unknown");
  }
  if (code.includes("unauthorized") || status === 401) return new AuthenticationError(message);
  if (code.includes("forbidden") || code.includes("permission") || status === 403) return new ForbiddenError(message);
  if (status === 429 || code.includes("quota")) return new RateLimitError(message);
  if (status >= 400) return new UpstreamError(status, message.slice(0, 500), url);
  return new AgentSecretsError(message);
}

export function buildCallArgs(opts: CallOptions, config: ResolvedConfig): string[] {
  const args: string[] = ["call", "--url", opts.url, "--method", (opts.method ?? "GET").toUpperCase(), "--output", "json"];

  if (opts.body !== undefined) {
    args.push("--body", typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body));
  }
  if (opts.bearer) args.push("--bearer", opts.bearer);
  if (opts.basic) args.push("--basic", opts.basic);
  for (const [name, key] of Object.entries(opts.header ?? {})) args.push("--header", `${name}=${key}`);
  for (const [param, key] of Object.entries(opts.query ?? {})) args.push("--query", `${param}=${key}`);
  for (const [path, key] of Object.entries(opts.bodyField ?? {})) args.push("--body-field", `${path}=${key}`);
  for (const [field, key] of Object.entries(opts.formField ?? {})) args.push("--form-field", `${field}=${key}`);
  for (const [name, value] of Object.entries(opts.setHeaders ?? {})) args.push("--set-header", `${name}=${value}`);
  if (config.token !== undefined) args.push("--token", config.token);

  const mode = opts.mode ?? config.mode;
  if (mode === "local" || mode === "cloud") args.push("--mode", mode);
  if (opts.workspace ?? config.workspace) args.push("--expect-workspace", (opts.workspace ?? config.workspace)!);
  if (opts.project ?? config.project) args.push("--expect-project", (opts.project ?? config.project)!);
  if (opts.environment ?? config.environment) args.push("--expect-env", (opts.environment ?? config.environment)!);
  if (opts.agentId) args.push("--agent-id", opts.agentId);
  return args;
}

async function resolveBinary(config: ResolvedConfig): Promise<string> {
  if (config.binaryPath !== "agentsecrets") return config.binaryPath;
  const found = await which("agentsecrets");
  if (!found) throw new CLINotFound();
  return found;
}

export async function localCall(opts: CallOptions, config: ResolvedConfig): Promise<AgentSecretsResponse> {
  const binary = await resolveBinary(config);
  const args = buildCallArgs(opts, config);
  const start = Date.now();
  let stdout: string;
  let stderr: string;
  let exitCode = 0;
  try {
    const result = await execFileAsync(binary, args, {
      timeout: opts.timeout ?? config.timeout,
      maxBuffer: 8 * 1024 * 1024,
      env: process.env as NodeJS.ProcessEnv,
    });
    stdout = result.stdout;
    stderr = result.stderr;
  } catch (error: unknown) {
    const e = error as { stdout?: string; stderr?: string; code?: number | string };
    stdout = e.stdout ?? "";
    stderr = e.stderr ?? "";
    exitCode = typeof e.code === "number" ? e.code : 1;
  }
  const durationMs = Date.now() - start;

  let envelope: CallEnvelope;
  try {
    envelope = JSON.parse(stdout.trim()) as CallEnvelope;
  } catch {
    throw new AgentSecretsError(
      `agentsecrets call did not emit a JSON envelope (exit ${exitCode}). ${stderr.slice(0, 300)}`
    );
  }

  if (exitCode !== 0 || envelope.error || (envelope.status ?? envelope.status_code ?? 0) >= 400) {
    throw mapError(envelope, opts.url);
  }

  return new AgentSecretsResponse({
    statusCode: envelope.status ?? envelope.status_code ?? 0,
    headers: flattenHeaders(envelope.headers),
    body: new TextEncoder().encode(envelope.body ?? ""),
    redacted: Boolean(envelope.redacted),
    durationMs: envelope.duration_ms ?? durationMs,
  });
}

export async function localSpawn(opts: SpawnOptions, config: ResolvedConfig): Promise<SpawnResult> {
  if (!opts.command.length) throw new AgentSecretsError("command must not be empty");
  const binary = await resolveBinary(config);
  const args = ["env", "--", ...opts.command];

  return new Promise<SpawnResult>((resolvePromise) => {
    const proc = nodeSpawn(binary, args, {
      stdio: opts.capture === false ? "inherit" : "pipe",
      timeout: opts.timeout,
      env: { ...process.env, ...(config.token !== undefined ? { AGENTSECRETS_TOKEN: config.token } : {}) },
    });
    let stdout = "";
    let stderr = "";
    if (opts.capture !== false) {
      proc.stdout?.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
      proc.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    }
    proc.on("close", (code, signal) => {
      if (signal === "SIGTERM" && opts.timeout) {
        resolvePromise({ exitCode: 124, stdout, stderr: `Process timed out after ${opts.timeout}ms` });
      } else {
        resolvePromise({ exitCode: code ?? 1, stdout, stderr });
      }
    });
    proc.on("error", (err: NodeJS.ErrnoException) => {
      resolvePromise({ exitCode: err.code === "ENOENT" ? 127 : 1, stdout, stderr: err.message });
    });
  });
}

/** Run a management command and parse its JSON envelope when requested. */
export async function localRun(
  args: string[],
  config: ResolvedConfig,
  expectJson = true
): Promise<{ stdout: string; stderr: string; data?: unknown }> {
  const binary = await resolveBinary(config);
  try {
    const result = await execFileAsync(binary, args, {
      timeout: config.timeout,
      maxBuffer: 8 * 1024 * 1024,
      env: process.env as NodeJS.ProcessEnv,
    });
    if (!expectJson) return { stdout: result.stdout, stderr: result.stderr };
    const parsed = JSON.parse(result.stdout.trim()) as { data?: unknown };
    return { stdout: result.stdout, stderr: result.stderr, data: parsed.data };
  } catch (error: unknown) {
    const e = error as { stderr?: string; message?: string };
    throw new AgentSecretsError(`agentsecrets ${args[0]} failed: ${(e.stderr ?? e.message ?? "unknown error").slice(0, 500)}`);
  }
}
