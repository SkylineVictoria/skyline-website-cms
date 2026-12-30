// CERT-SIGNED-PDF / CERT-BADGE: SLIT's signing key of a kind, made on first use and kept in Vault (certificate_signing_key*, service role).
import { functionUrl } from "./function-region.ts";
import { rtoPath, rtoWords } from "./per-rto.ts";
import { makeSigningKey } from "./pdf-signature.ts";

export interface SigningKey { id: string; certificate: string; privateKey: string }
// deno-lint-ignore no-explicit-any
type Rpc = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: { code?: string } | null }> };

export async function signingKey(admin: Rpc, kind: "document" | "badge"): Promise<SigningKey> {
  const found = await admin.rpc("certificate_signing_key", { p_kind: kind });
  if (found.error) throw new Error(`the signing key could not be read: ${found.error.code ?? "unknown"}`);
  if (found.data) return found.data;
  const made = await makeSigningKey(rtoWords("Skyline Institute of Technology"), kind === "document" ? "Certificates" : "Digital badges");
  const kept = await admin.rpc("certificate_signing_key_add", { p_kind: kind, p_certificate: made.certificate, p_public_jwk: made.publicJwk, p_private_key: made.privateKey });
  if (kept.error || !kept.data) throw new Error(`the signing key could not be kept: ${kept.error?.code ?? "unknown"}`);
  return kept.data;
}
/** The first RTO's badges keep the addresses they were issued with; every other RTO's carry its id. */
export const badgeBase = (url: string) => functionUrl(url, `certificate-badge${rtoPath()}`);
