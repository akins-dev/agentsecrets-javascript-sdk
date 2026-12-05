/**
 * AgentSecrets SDK for JavaScript and TypeScript.
 *
 * Zero-knowledge credential infrastructure at the code layer: no credential
 * value is ever held by this SDK.
 */

export { AgentSecrets } from "./client.js";
export type { SdkConfig as AgentSecretsConfig } from "./config.js";
export type { SdkConfig, SdkMode, ResolvedConfig } from "./config.js";
export { resolveMode, resolveConfig, DEFAULT_RESOLVER_URL, DEFAULT_CONTROL_PLANE_URL } from "./config.js";

export { credential, CREDENTIAL_PREFIX, isCredentialPlaceholder, secretKeyFromPlaceholder } from "./credential.js";
export { installInterceptor, uninstallInterceptor } from "./intercept.js";
/** Python parity: one call at boot installs transparent fetch interception. */
export { installInterceptor as init } from "./intercept.js";

export { AgentSecretsResponse } from "./types.js";
export type {
  CallOptions,
  SpawnOptions,
  SpawnResult,
  ProxyStatus,
} from "./types.js";
export type { SecretMeta, WorkspaceMeta, AllowlistEntry, RotationStatus } from "./management.js";

export {
  AgentSecretsError,
  ConfigurationError,
  AuthenticationError,
  ForbiddenError,
  RateLimitError,
  AgentSecretsNotRunning,
  ProxyConnectionError,
  CLINotFound,
  CLIError,
  SessionExpired,
  SecretNotFound,
  DomainNotAllowed,
  UpstreamError,
  PermissionDenied,
  WorkspaceNotFound,
  ProjectNotFound,
  AllowlistModificationDenied,
} from "./types.js";

export { SDK_VERSION } from "./types.js";

export {
  buildProxyHeaders,
  validateUrl,
  sanitiseHeaderKey,
  DEFAULT_PORT,
  PROXY_PATH,
  HEALTH_PATH,
  PROXY_HEADERS,
} from "./proxy.js";
export { which } from "./which.js";
