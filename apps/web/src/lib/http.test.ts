import { describe, expect, it, vi } from "vitest";
import { ApiError, buildQueryString, createHttpTransport } from "./http.js";

describe("createHttpTransport", () => {
  it("normalizes baseUrl, sends credentials, injects CSRF on mutating calls, and parses JSON", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: { ok: true } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );

    const transport = createHttpTransport({
      baseUrl: "/api/v1/",
      fetchFn,
      getCookie: (name) => (name === "lector_csrf" ? "csrf-123" : undefined),
    });

    const data = await transport.requestJson("/books", {
      method: "POST",
      body: { title: "Dune" },
    });

    expect(data).toEqual({ data: { ok: true } });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const call = fetchFn.mock.calls[0];
    expect(call).toBeDefined();
    const [url, init] = call ?? ["", undefined];
    expect(url).toBe("/api/v1/books");
    expect(init?.credentials).toBe("include");
    const headers = new Headers(init?.headers);
    expect(headers.get("X-CSRF-Token")).toBe("csrf-123");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(init?.body).toBe(JSON.stringify({ title: "Dune" }));
  });

  it("omits CSRF on GET and fires onUnauthorized on 401 responses", async () => {
    const onUnauthorized = vi.fn();
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "UNAUTHENTICATED",
              message: "Sign in required.",
              requestId: "11111111-1111-4111-8111-111111111111",
            },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        ),
    );

    const transport = createHttpTransport({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "csrf-abc",
      onUnauthorized,
    });

    await expect(transport.requestJson("/me")).rejects.toBeInstanceOf(ApiError);
    const call = fetchFn.mock.calls[0];
    expect(call).toBeDefined();
    const [, init] = call ?? ["", undefined];
    expect(new Headers(init?.headers).get("X-CSRF-Token")).toBeNull();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    const err = onUnauthorized.mock.calls[0]?.[0] as ApiError;
    expect(err.isUnauthorized).toBe(true);
    expect(err.requestId).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("builds query strings omitting empty and undefined entries", () => {
    expect(buildQueryString({ q: "dune", limit: 10, empty: "", skip: undefined })).toBe(
      "?q=dune&limit=10",
    );
    expect(buildQueryString({ a: undefined, b: "" })).toBe("");
  });
});
