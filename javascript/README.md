# AgentSecrets SDK for JavaScript and TypeScript

Credential infrastructure at the code layer. Your app uses credential
placeholders; the SDK routes them through the local `agentsecrets` binary or the
cloud resolver. No credential value is ever held by this SDK.

## Install

```bash
npm install @agentsecrets/sdk
```

Node 18+, Bun, or Deno with npm compatibility.

## The shortest path

Initialize once at boot, then use `credential.KEY_NAME` wherever a secret would
normally go:

```typescript
import { init, credential } from "@agentsecrets/sdk";
import OpenAI from "openai";

init(); // installs transparent fetch interception

const openai = new OpenAI({
  apiKey: credential.OPENAI_API_KEY, // "AS_SECRET_OPENAI_API_KEY", never a value
});

const answer = await openai.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "hello" }],
});
```

The marker is replaced by an AgentSecrets key name before the request leaves
your process. The local proxy or cloud resolver injects the real value on the
hop to OpenAI. Standard SDKs work unchanged; there is no adapter to write.

The same works for any library that uses `fetch` and accepts a header value:

```typescript
import { init, credential } from "@agentsecrets/sdk";

init();

await fetch("https://api.stripe.com/v1/balance", {
  headers: { Authorization: `Bearer ${credential.STRIPE_KEY}` },
});
```

`init()` defaults to local mode. To use cloud mode:

```typescript
init({ mode: "cloud" }); // reads AGENTSECRETS_TOKEN
```

or set `AGENTSECRETS_MODE=cloud`. A workload token in the environment does
**not** silently switch modes; mode is explicit, matching the CLI.

## Direct calls

When you need the response envelope rather than a library integration:

```typescript
import { AgentSecrets } from "@agentsecrets/sdk";

const client = new AgentSecrets(); // local by default

const response = await client.call({
  url: "https://api.stripe.com/v1/charges",
  method: "POST",
  bearer: "STRIPE_KEY", // key NAME, not value
  body: { amount: 1000, currency: "usd" },
});

console.log(response.statusCode, response.json());
```

Use `new AgentSecrets({ mode: "cloud" })` for headless cloud calls. The SDK
posts the key name to `https://resolver.agentsecrets.tech/v1/resolve` and
rejects a non-JSON 2xx rather than passing it through.

## Process injection

Local mode can inject secrets into a child process without putting values in
the parent environment:

```typescript
const result = await client.spawn({
  command: ["node", "worker.mjs"],
});
```

Cloud-mode `spawn` requires the `agentsecrets` binary to hold the sealed
envelope. Use `client.call()` for headless HTTP.

## Management

```typescript
await client.workspaces.list();
await client.secrets.list("my-project");
await client.allowlist.add("api.stripe.com");
await client.rotation.status("STRIPE_KEY");
```

Management calls delegate to the CLI locally and to the control plane in cloud
mode. No method accepts or returns a credential value.

## Testing

```typescript
import { MockAgentSecrets } from "@agentsecrets/sdk/testing";

const mock = new MockAgentSecrets();
await mock.call({ url: "https://example.com", bearer: "STRIPE_KEY" });
assert.equal(mock.calls[0]?.bearer, "STRIPE_KEY");
```

The mock records key names only. It never stores a value.

## Zero-knowledge guarantees

- `credential.KEY` is a string marker, not a value.
- `CallOptions` fields for injection take key names.
- `AgentSecretsResponse` has no field that can hold a credential value.
- Error bodies are truncated and scrubbed.
- The control plane and resolver see ciphertext; only the CLI/child process can
  decrypt with the workspace DEK.

## Subpath exports

| Import | Purpose |
| --- | --- |
| `@agentsecrets/sdk` | Client, `init`, response, errors |
| `@agentsecrets/sdk/credential` | `credential` proxy and marker helpers |
| `@agentsecrets/sdk/intercept` | `installInterceptor`, `uninstallInterceptor` |
| `@agentsecrets/sdk/node` | Local engine and process helpers |
| `@agentsecrets/sdk/testing` | `MockAgentSecrets` |

## Configuration

| Config | Env | Meaning |
| --- | --- | --- |
| `mode` | `AGENTSECRETS_MODE` | `local` or `cloud`; explicit wins |
| `port` | `AGENTSECRETS_PORT` | Local proxy port, default 8765 |
| `token` | `AGENTSECRETS_TOKEN` | Workload token for cloud mode |
| `workspace` | `AGENTSECRETS_WORKSPACE` | Workspace scope |
| `project` | `AGENTSECRETS_PROJECT` | Project scope |
| `environment` | `AGENTSECRETS_ENV` | Environment scope |
| — | — | The resolver is always `https://resolver.agentsecrets.tech`; no setting moves it |

## Upgrading from 0.1.0

`@the-17/agentsecrets-sdk` is now `@agentsecrets/sdk`. `AgentSecrets.call()`
still exists; `call()` no longer requires a running proxy in cloud mode. Add
`init()` once at boot if you want transparent interception.
