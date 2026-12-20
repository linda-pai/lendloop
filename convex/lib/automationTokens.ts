// Signed messages between Convex and n8n.
//
// Both directions use JWTs signed with HS256, i.e. HMAC-SHA256 over the
// header and claims with a shared secret. The claims *are* the message, so
// the signature covers every field. n8n can verify and create them with its
// built-in JWT credential, which keeps the secret out of exported workflows.
//
// Each direction has its own secret, issuer and audience, so a token minted
// for one direction is rejected in the other.
import { jwtVerify, SignJWT, type JWTPayload } from "jose";

const TOKEN_TTL_SECONDS = 300;
const encoder = new TextEncoder();

export const CONVEX_ISSUER = "lendloop-convex";
export const N8N_ISSUER = "lendloop-n8n";

/** Token Convex sends to n8n. */
export async function signForN8n(claims: Record<string, unknown>, secret: string): Promise<string> {
  return await new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(CONVEX_ISSUER)
    .setAudience(N8N_ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${TOKEN_TTL_SECONDS}s`)
    .setJti(crypto.randomUUID())
    .sign(encoder.encode(secret));
}

/**
 * Verifies a token n8n sent to Convex. Throws on a bad signature, wrong
 * algorithm, issuer or audience, a missing claim, or a token that is expired
 * or older than five minutes. The caller still has to check `jti` for replay.
 */
export async function verifyFromN8n(token: string, secret: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, encoder.encode(secret), {
    algorithms: ["HS256"], // never accept "none" or an algorithm the attacker picks
    issuer: N8N_ISSUER,
    audience: CONVEX_ISSUER,
    maxTokenAge: `${TOKEN_TTL_SECONDS}s`,
    requiredClaims: ["iat", "exp", "jti", "purpose"],
  });
  return payload;
}
