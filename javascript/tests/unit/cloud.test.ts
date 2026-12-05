import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cloudCall } from "../../dist/cloud.js";
import { resolveConfig } from "../../dist/config.js";
import { credential } from "../../dist/credential.js";
import {
  AgentSecretsError,
  AuthenticationError,
  DomainNotAllowed,
} from "../../dist/types.js";

const config = resolveConfig({
  mode: "cloud",
  token: "agt_test",
  cloudResolverUrl: "https://resolver.test",
  workspace: "ws1",
  environment: "production",
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("cloud resolver engine", () => {
  it("sends key names and returns a sanitized envelope", async () => {
    let seen = "";
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      seen = String(init?.body ?? "");
      return jsonResponse(200, {
        status_code: 200,
        headers: { "content-type": "application/json" },
        body: '{"ok":true}',
        redacted: true,
        duration_ms: 7,
      });
    }) as typeof globalThis.fetch;

    const result = await cloudCall({
      url: "https://api.stripe.com/v1/charges",
      bearer: credential.STRIPE_KEY,
    }, config, fakeFetch);

    assert.equal(result.statusCode, 200);
    assert.equal(result.redacted, true);
    assert.equal(result.durationMs, 7);
    assert.ok(seen.includes("{{STRIPE_KEY}}"));
    assert.ok(!seen.includes("AS_SECRET_STRIPE_KEY"));
    assert.ok(!seen.includes("sk_live_"));
  });

  it("rejects a non-JSON 2xx instead of passing it through", async () => {
    const fakeFetch = (async () => new Response("<html>ok</html>", { status: 200 })) as typeof globalThis.fetch;
    await assert.rejects(
      () => cloudCall({ url: "https://example.com" }, config, fakeFetch),
      /non-JSON 2xx/
    );
  });

  it("maps resolver errors to typed errors", async () => {
    const unauthorized = (async () => jsonResponse(401, { error_code: "invalid_token" })) as typeof globalThis.fetch;
    await assert.rejects(
      () => cloudCall({ url: "https://example.com" }, config, unauthorized),
      AuthenticationError
    );

    const blocked = (async () => jsonResponse(200, {
      status_code: 403,
      error_code: "domain_not_in_allowlist",
      message: "domain 'evil.example' is not allowed",
    })) as typeof globalThis.fetch;
    await assert.rejects(
      () => cloudCall({ url: "https://evil.example" }, config, blocked),
      DomainNotAllowed
    );
  });

  it("requires a token in cloud mode", async () => {
    const noToken = resolveConfig({ mode: "cloud", token: undefined });
    delete (noToken as { token?: string }).token;
    const fakeFetch = (async () => jsonResponse(200, { status_code: 200 })) as typeof globalThis.fetch;
    await assert.rejects(
      () => cloudCall({ url: "https://example.com" }, noToken, fakeFetch),
      AgentSecretsError
    );
  });
});
