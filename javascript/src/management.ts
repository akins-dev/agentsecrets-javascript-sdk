/**
 * Management sub-clients. Local mode delegates to the CLI; cloud mode uses the
 * control plane. No method accepts or returns a credential value.
 */

import type { ResolvedConfig } from "./config.js";
import { localRun } from "./local.js";
import { cloudRequest } from "./cloud.js";

export interface SecretMeta {
  key: string;
  project_id?: string;
  environment?: string;
}

export interface WorkspaceMeta {
  id: string;
  name: string;
}

export interface AllowlistEntry {
  domain: string;
}

export interface RotationStatus {
  rotation_type?: string;
  next_rotation_at?: string;
  versions?: Array<{ staging_label?: string }>;
}

async function run(
  localArgs: string[],
  cloudMethod: string,
  cloudPath: string,
  config: ResolvedConfig,
  body?: unknown
): Promise<unknown> {
  if (config.mode === "local") {
    const result = await localRun(localArgs, config);
    return result.data;
  }
  return (await cloudRequest(cloudMethod, cloudPath, config, body)).data;
}

export class SecretsClient {
  constructor(private readonly config: ResolvedConfig) {}

  async list(project?: string): Promise<SecretMeta[]> {
    const args = ["secrets", "list", "--output", "json"];
    if (project) args.push("--project", project);
    const path = project
      ? `/api/secrets/?project_id=${encodeURIComponent(project)}`
      : "/api/secrets/";
    return (await run(args, "GET", path, this.config)) as SecretMeta[];
  }

  async status(key: string): Promise<RotationStatus> {
    const project = this.config.project;
    if (!project) throw new Error("project is required for secret status");
    const args = ["secrets", "rotation", key, "--output", "json"];
    const path = `/api/secrets/${encodeURIComponent(project)}/production/${encodeURIComponent(key)}/rotation/`;
    return (await run(args, "GET", path, this.config)) as RotationStatus;
  }
}

export class WorkspacesClient {
  constructor(private readonly config: ResolvedConfig) {}

  async list(): Promise<WorkspaceMeta[]> {
    return (await run(["workspace", "list", "--output", "json"], "GET", "/api/workspaces/", this.config)) as WorkspaceMeta[];
  }

  async switch(name: string): Promise<void> {
    await run(["workspace", "use", name, "--output", "json"], "POST", "/api/workspaces/switch/", this.config, { name });
  }
}

export class AllowlistClient {
  constructor(private readonly config: ResolvedConfig) {}

  async list(): Promise<AllowlistEntry[]> {
    const workspace = this.config.workspace;
    if (!workspace) throw new Error("workspace is required for allowlist operations");
    return (await run(
      ["workspace", "allowlist", "list", "--output", "json"],
      "GET",
      `/api/workspaces/${encodeURIComponent(workspace)}/allowlist/`,
      this.config
    )) as AllowlistEntry[];
  }

  async add(domain: string): Promise<void> {
    const workspace = this.config.workspace;
    if (!workspace) throw new Error("workspace is required for allowlist operations");
    await run(
      ["workspace", "allowlist", "add", domain, "--output", "json"],
      "POST",
      `/api/workspaces/${encodeURIComponent(workspace)}/allowlist/`,
      this.config,
      { domains: [domain] }
    );
  }

  async remove(domain: string): Promise<void> {
    const workspace = this.config.workspace;
    if (!workspace) throw new Error("workspace is required for allowlist operations");
    await run(
      ["workspace", "allowlist", "remove", domain, "--output", "json"],
      "DELETE",
      `/api/workspaces/${encodeURIComponent(workspace)}/allowlist/${encodeURIComponent(domain)}/`,
      this.config
    );
  }
}

export class RotationClient {
  constructor(private readonly config: ResolvedConfig) {}

  async status(key: string): Promise<RotationStatus> {
    return new SecretsClient(this.config).status(key);
  }

  /** Stage a rotation. Promotion stays with a human or the resolver's policy. */
  async rotate(key: string): Promise<unknown> {
    const project = this.config.project;
    if (!project) throw new Error("project is required for rotation");
    return run(
      ["secrets", "rotate", key, "--output", "json"],
      "POST",
      `/api/secrets/${encodeURIComponent(project)}/production/${encodeURIComponent(key)}/rotate/`,
      this.config
    );
  }
}
