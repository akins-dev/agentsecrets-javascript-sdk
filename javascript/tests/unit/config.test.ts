import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveMode, resolveConfig } from "../../dist/config.js";

function withEnv(values: Record<string, string | undefined>, fn: () => void): void {
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    saved.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe("mode resolution", () => {
  it("defaults to local", () => {
    withEnv({ AGENTSECRETS_MODE: undefined, AGENTSECRETS_USE_CLOUD: undefined, AGENTSECRETS_TOKEN: undefined }, () => {
      assert.equal(resolveMode(), "local");
    });
  });

  it("never infers cloud from a token alone", () => {
    withEnv({ AGENTSECRETS_MODE: undefined, AGENTSECRETS_USE_CLOUD: undefined, AGENTSECRETS_TOKEN: "agt_test" }, () => {
      assert.equal(resolveMode(), "local");
      assert.equal(resolveConfig().mode, "local");
    });
  });

  it("respects explicit mode and env precedence", () => {
    withEnv({ AGENTSECRETS_MODE: "cloud", AGENTSECRETS_USE_CLOUD: undefined }, () => {
      assert.equal(resolveMode(), "cloud");
      assert.equal(resolveMode("local"), "local");
    });
  });

  it("fails closed on conflicting env vars", () => {
    withEnv({ AGENTSECRETS_MODE: "local", AGENTSECRETS_USE_CLOUD: "true" }, () => {
      assert.throws(() => resolveMode(), /conflicts/);
    });
  });
});
