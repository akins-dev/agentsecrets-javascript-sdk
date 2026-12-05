/**
 * AgentSecrets client.
 *
 * One object for calls, process injection, and management. Mode is explicit;
 * a workload token alone does not change a local workflow into a cloud one.
 */

import type {
  CallOptions,
  SpawnOptions,
  SpawnResult,
  ProxyStatus,
  AgentSecretsResponse,
} from "./types.js";
import { AgentSecretsError } from "./types.js";
import { resolveConfig, type SdkConfig, type SdkMode, type ResolvedConfig } from "./config.js";
import { cloudCall, cloudRequest } from "./cloud.js";
import { localCall, localSpawn, localRun } from "./local.js";
import { DEFAULT_PORT } from "./proxy.js";
import {
  AllowlistClient,
  RotationClient,
  SecretsClient,
  WorkspacesClient,
} from "./management.js";

class Mutex {
  private _queue: Promise<void> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const slot = new Promise<void>((r) => { release = r; });
    const result = this._queue.then(() => fn()).finally(release);
    this._queue = slot;
    return result;
  }
}

export class AgentSecrets {
  readonly config: ResolvedConfig;
  readonly secrets: SecretsClient;
  readonly workspaces: WorkspacesClient;
  readonly allowlist: AllowlistClient;
  readonly rotation: RotationClient;
  private readonly _contextMutex = new Mutex();

  constructor(config: SdkConfig = {}) {
    this.config = resolveConfig(config);
    this.secrets = new SecretsClient(this.config);
    this.workspaces = new WorkspacesClient(this.config);
    this.allowlist = new AllowlistClient(this.config);
    this.rotation = new RotationClient(this.config);
  }

  get mode(): SdkMode { return this.config.mode; }

  async call<T = unknown>(opts: CallOptions): Promise<AgentSecretsResponse<T>> {
    const merged: CallOptions = {
      ...opts,
      ...(opts.workspace === undefined && this.config.workspace !== undefined ? { workspace: this.config.workspace } : {}),
      ...(opts.project === undefined && this.config.project !== undefined ? { project: this.config.project } : {}),
      ...(opts.environment === undefined && this.config.environment !== undefined ? { environment: this.config.environment } : {}),
    };
    const response = this.config.mode === "cloud"
      ? await cloudCall(merged, this.config)
      : await localCall(merged, this.config);
    return response as AgentSecretsResponse<T>;
  }

  asyncCall<T = unknown>(opts: CallOptions): Promise<AgentSecretsResponse<T>> {
    return this.call<T>(opts);
  }

  async spawn(opts: SpawnOptions): Promise<SpawnResult> {
    if (this.config.mode === "cloud") {
      // Cloud process injection requires the CLI to hold the sealed envelope.
      // Without it, fail loudly rather than leaking values into this process.
      throw new AgentSecretsError(
        "Cloud-mode spawn requires the agentsecrets binary. Use client.call() for headless credentialed HTTP."
      );
    }
    return localSpawn(opts, this.config);
  }

  async isProxyRunning(): Promise<boolean> {
    if (this.config.mode === "cloud") return true;
    try {
      await localRun(["proxy", "status"], this.config, false);
      return true;
    } catch {
      return false;
    }
  }

  async proxyStatus(): Promise<ProxyStatus> {
    if (this.config.mode === "cloud") return { running: true, port: this.config.port };
    return { running: await this.isProxyRunning(), port: this.config.port ?? DEFAULT_PORT };
  }

  async withWorkspace<T>(name: string, fn: () => Promise<T>): Promise<T> {
    return this._contextMutex.run(async () => {
      await this.workspaces.switch(name);
      const previous = this.config.workspace;
      (this.config as { workspace?: string }).workspace = name;
      try {
        return await fn();
      } finally {
        if (previous !== undefined) {
          await this.workspaces.switch(previous);
          (this.config as { workspace?: string }).workspace = previous;
        }
      }
    });
  }

  withProject<T>(name: string, fn: () => Promise<T>): Promise<T> {
    return this._contextMutex.run(async () => {
      const previous = this.config.project;
      (this.config as { project?: string }).project = name;
      try {
        return await fn();
      } finally {
        if (previous !== undefined) (this.config as { project?: string }).project = previous;
        else delete (this.config as { project?: string }).project;
      }
    });
  }

  /** Generic control-plane access for advanced callers. */
  async request(method: string, path: string, body?: unknown): Promise<unknown> {
    if (this.config.mode === "cloud") {
      return (await cloudRequest(method, path, this.config, body)).data;
    }
    const parts = path.split("/").filter(Boolean);
    return localRun([...parts, "--output", "json"], this.config);
  }

  close(): void {
    // No long-lived handles. Kept for parity with the Python SDK.
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.close();
  }
}
