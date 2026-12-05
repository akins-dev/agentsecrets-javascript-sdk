import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { installInterceptor, uninstallInterceptor } from "../../dist/intercept.js";
import { credential } from "../../dist/credential.js";

describe("fetch interceptor", () => {
  it("replaces a bearer marker with a key name and strips it from upstream headers", async () => {
    const original = globalThis.fetch;
    let seenBody = "";
    let seenUrl = "";
    globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
      seenUrl = String(input);
      seenBody = String(init?.body ?? "");
      return new Response(JSON.stringify({ status_code: 200, body: '{"ok":true}', redacted: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    try {
      const restore = installInterceptor({
        mode: "cloud",
        token: "agt_test",
        cloudResolverUrl: "https://resolver.test",
        environment: "production",
      });
      const response = await fetch("https://api.openai.com/v1/models", {
        method: "GET",
        headers: { Authorization: `Bearer ${credential.OPENAI_KEY}` },
      });
      assert.equal(response.status, 200);
      assert.ok(seenUrl.startsWith("https://resolver.test/v1/resolve"));
      assert.ok(seenBody.includes("{{OPENAI_KEY}}"));
      assert.ok(!seenBody.includes("AS_SECRET_OPENAI_KEY"));
      assert.ok(!seenBody.includes("sk-proj-"));
      restore();
    } finally {
      globalThis.fetch = original;
      uninstallInterceptor();
    }
  });

  it("passes requests without markers straight through", async () => {
    const original = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (async () => { called++; return new Response("direct"); }) as typeof globalThis.fetch;
    try {
      const restore = installInterceptor({ mode: "local" });
      const response = await fetch("https://example.com/", { headers: { Authorization: "Bearer plain" } });
      assert.equal(await response.text(), "direct");
      assert.equal(called, 1);
      restore();
    } finally {
      globalThis.fetch = original;
      uninstallInterceptor();
    }
  });
});
