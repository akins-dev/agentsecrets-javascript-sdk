import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  credential,
  CREDENTIAL_PREFIX,
  isCredentialPlaceholder,
  secretKeyFromPlaceholder,
} from "../../dist/credential.js";

describe("credential placeholders", () => {
  it("returns a marker, never a value", () => {
    assert.equal(credential.STRIPE_KEY, "AS_SECRET_STRIPE_KEY");
    assert.equal(credential.OPENAI_API_KEY, "AS_SECRET_OPENAI_API_KEY");
    assert.ok(credential.STRIPE_KEY.startsWith(CREDENTIAL_PREFIX));
  });

  it("rejects invalid key names", () => {
    assert.throws(() => credential["bad key"], /identifier/);
  });

  it("round trips a key name", () => {
    const marker = credential.STRIPE_KEY;
    assert.equal(isCredentialPlaceholder(marker), true);
    assert.equal(secretKeyFromPlaceholder(marker), "STRIPE_KEY");
    assert.equal(secretKeyFromPlaceholder("sk_live_real"), undefined);
  });
});
