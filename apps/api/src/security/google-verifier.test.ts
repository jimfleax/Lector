import { describe, expect, it, vi } from "vitest";
import {
  type GoogleIdTokenClient,
  InvalidIdTokenError,
  createGoogleIdTokenVerifier,
} from "./google-verifier.js";

const CLIENT_ID = "1234567890-testclient.apps.googleusercontent.com";
const NOW_SEC = Math.floor(Date.now() / 1000);

function makeMockClient(payload: Record<string, unknown> | undefined): GoogleIdTokenClient {
  return {
    verifyIdToken: vi.fn(async () => ({
      getPayload: () =>
        payload as ReturnType<GoogleIdTokenClient["verifyIdToken"]> extends Promise<infer T>
          ? T extends { getPayload(): infer P }
            ? P
            : never
          : never,
    })),
  };
}

describe("createGoogleIdTokenVerifier", () => {
  it("verifies a valid token and returns sanitized identity", async () => {
    const client = makeMockClient({
      iss: "https://accounts.google.com",
      aud: CLIENT_ID,
      sub: "google-sub-123",
      exp: NOW_SEC + 3600,
      email: "reader@example.com",
      email_verified: true,
      name: "Ada Reader",
      picture: "https://lh3.googleusercontent.com/a/avatar",
      nonce: "nonce-abc",
    });

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });
    const identity = await verifier.verify("valid.jwt.token", { expectedNonce: "nonce-abc" });

    expect(client.verifyIdToken).toHaveBeenCalledWith({
      idToken: "valid.jwt.token",
      audience: CLIENT_ID,
    });
    expect(identity).toEqual({
      subject: "google-sub-123",
      email: "reader@example.com",
      emailVerified: true,
      displayName: "Ada Reader",
      avatarUrl: "https://lh3.googleusercontent.com/a/avatar",
    });
  });

  it("accepts issuer without https scheme (accounts.google.com)", async () => {
    const client = makeMockClient({
      iss: "accounts.google.com",
      aud: CLIENT_ID,
      sub: "google-sub-456",
      exp: NOW_SEC + 3600,
    });

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });
    const identity = await verifier.verify("valid.jwt.token");

    expect(identity).toEqual({
      subject: "google-sub-456",
      emailVerified: false,
    });
  });

  it("rejects wrong audience without leaking raw token", async () => {
    const rawToken = "secret.raw.jwt.wrong.aud";
    const client = makeMockClient({
      iss: "https://accounts.google.com",
      aud: "other-client-id.apps.googleusercontent.com",
      sub: "google-sub-123",
      exp: NOW_SEC + 3600,
    });

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });

    await expect(verifier.verify(rawToken)).rejects.toMatchObject({
      name: "InvalidIdTokenError",
      code: "INVALID_AUDIENCE",
    });
    try {
      await verifier.verify(rawToken);
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidIdTokenError);
      expect((error as Error).message).not.toContain(rawToken);
    }
  });

  it("rejects invalid issuer", async () => {
    const client = makeMockClient({
      iss: "https://evil.example.com",
      aud: CLIENT_ID,
      sub: "google-sub-123",
      exp: NOW_SEC + 3600,
    });

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });

    await expect(verifier.verify("token.wrong.iss")).rejects.toMatchObject({
      code: "INVALID_ISSUER",
    });
  });

  it("rejects expired token", async () => {
    const client = makeMockClient({
      iss: "https://accounts.google.com",
      aud: CLIENT_ID,
      sub: "google-sub-123",
      exp: NOW_SEC - 600,
    });

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });

    await expect(verifier.verify("token.expired")).rejects.toMatchObject({
      code: "TOKEN_EXPIRED",
    });
  });

  it("rejects missing or empty sub claim", async () => {
    const clientMissing = makeMockClient({
      iss: "https://accounts.google.com",
      aud: CLIENT_ID,
      exp: NOW_SEC + 3600,
    });
    const clientEmpty = makeMockClient({
      iss: "https://accounts.google.com",
      aud: CLIENT_ID,
      sub: "   ",
      exp: NOW_SEC + 3600,
    });

    await expect(
      createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client: clientMissing }).verify("tok"),
    ).rejects.toMatchObject({ code: "MISSING_SUBJECT" });
    await expect(
      createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client: clientEmpty }).verify("tok"),
    ).rejects.toMatchObject({ code: "MISSING_SUBJECT" });
  });

  it("rejects unverified email when email claim is returned", async () => {
    const client = makeMockClient({
      iss: "https://accounts.google.com",
      aud: CLIENT_ID,
      sub: "google-sub-123",
      exp: NOW_SEC + 3600,
      email: "unverified@example.com",
      email_verified: false,
    });

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });

    await expect(verifier.verify("token.unverified.email")).rejects.toMatchObject({
      code: "UNVERIFIED_EMAIL",
    });
  });

  it("rejects mismatched nonce when expectedNonce is supplied", async () => {
    const client = makeMockClient({
      iss: "https://accounts.google.com",
      aud: CLIENT_ID,
      sub: "google-sub-123",
      exp: NOW_SEC + 3600,
      nonce: "actual-nonce",
    });

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });

    await expect(
      verifier.verify("token.nonce", { expectedNonce: "expected-nonce" }),
    ).rejects.toMatchObject({ code: "NONCE_MISMATCH" });
  });

  it("wraps client verification errors into InvalidIdTokenError without leaking raw token", async () => {
    const rawToken = "super.secret.google.id.token";
    const client: GoogleIdTokenClient = {
      verifyIdToken: vi.fn(async () => {
        throw new Error(`Signature invalid for ${rawToken}`);
      }),
    };

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });

    try {
      await verifier.verify(rawToken);
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidIdTokenError);
      expect((error as InvalidIdTokenError).code).toBe("VERIFICATION_FAILED");
      expect((error as Error).message).not.toContain(rawToken);
    }
  });

  it("rejects empty or whitespace-only token before calling client", async () => {
    const client = makeMockClient({});
    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });

    await expect(verifier.verify("   ")).rejects.toMatchObject({ code: "MALFORMED_TOKEN" });
    expect(client.verifyIdToken).not.toHaveBeenCalled();
  });

  it("strips non-https avatarUrl", async () => {
    const client = makeMockClient({
      iss: "https://accounts.google.com",
      aud: CLIENT_ID,
      sub: "google-sub-789",
      exp: NOW_SEC + 3600,
      picture: "http://insecure.example.com/avatar.png",
    });

    const verifier = createGoogleIdTokenVerifier({ clientId: CLIENT_ID, client });
    const identity = await verifier.verify("valid.jwt.token");

    expect(identity.avatarUrl).toBeUndefined();
    expect("avatarUrl" in identity).toBe(false);
  });

  it("throws when clientId is empty", () => {
    expect(() => createGoogleIdTokenVerifier({ clientId: "  " })).toThrow();
  });
});
