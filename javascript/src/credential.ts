/**
 * Zero-knowledge credential placeholders.
 *
 * `credential.STRIPE_KEY` is the string `AS_SECRET_STRIPE_KEY`, never a value.
 * The interceptor or `client.call()` resolves the key name through the local
 * proxy or the cloud resolver. No credential value is ever held here.
 */

export const CREDENTIAL_PREFIX = "AS_SECRET_";

export type CredentialMap = Readonly<Record<string, string>>;

function placeholder(name: string): string {
  if (!name) throw new Error("credential key must not be empty");
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`credential key "${name}" must be a plain identifier`);
  }
  return CREDENTIAL_PREFIX + name;
}

export const credential: CredentialMap = new Proxy({} as Record<string, string>, {
  get(_target, prop: string | symbol) {
    if (typeof prop !== "string") return undefined as unknown as string;
    if (prop === "then" || prop === "toJSON" || prop === "toString") return undefined as unknown as string;
    return placeholder(prop);
  },
});

export function isCredentialPlaceholder(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(CREDENTIAL_PREFIX);
}

export function secretKeyFromPlaceholder(value: string): string | undefined {
  return isCredentialPlaceholder(value) ? value.slice(CREDENTIAL_PREFIX.length) : undefined;
}
