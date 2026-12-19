import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "@/lib/api-client";

describe("apiRequest", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("serializes JSON and preserves caller headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/api/v1/example", {
      method: "POST",
      headers: { Authorization: "Bearer token" },
      body: { value: 3 },
    })).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledWith("http://localhost:8000/api/v1/example", expect.objectContaining({
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token" },
      body: JSON.stringify({ value: 3 }),
      cache: "no-store",
    }));
  });

  it("surfaces API detail and falls back for invalid error bodies", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ detail: "Session expired" }, { status: 401 }))
      .mockResolvedValueOnce(new Response("not json", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/private")).rejects.toMatchObject({
      name: "ApiError", message: "Session expired", status: 401,
    } satisfies Partial<ApiError>);
    await expect(apiRequest("/unavailable")).rejects.toMatchObject({
      name: "ApiError", message: "API request failed (502)", status: 502,
    });
  });
});
