import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MockAgentSecrets } from "../../dist/testing/mock.js";
import { credential } from "../../dist/credential.js";

describe("mock client", () => {
  it("records key names and never stores values", async () => {
    const mock = new MockAgentSecrets();
    await mock.call({
      url: "https://api.stripe.com/v1/charges",
      bearer: credential.STRIPE_KEY,
    });
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0]?.bearer, "AS_SECRET_STRIPE_KEY");
    assert.ok(!JSON.stringify(mock.calls).includes("sk_live_"));
  });
});
