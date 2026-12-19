import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSession,
  deleteSession,
  getSession,
  getSessionReport,
  listSessions,
  requestNextAgentTurn,
  saveNegotiationSession,
  submitParticipantMessage,
} from "@/features/sessions/session-api";
import type { SessionConfiguration } from "@/types/negotiation";

describe("session API", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("creates a session with the supplied configuration", async () => {
    const payload = { scenario: "vendor", max_rounds: 8 } as unknown as SessionConfiguration;
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ id: "session-1" }));
    vi.stubGlobal("fetch", fetchMock);

    await createSession(payload);

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/v1/sessions",
      expect.objectContaining({ method: "POST", body: JSON.stringify(payload) }),
    );
  });

  it("encodes session IDs and posts participant messages and agent turns", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: "session/a" }))
      .mockResolvedValueOnce(Response.json({ id: "session/a" }))
      .mockResolvedValueOnce(Response.json({ id: "session/a" }));
    vi.stubGlobal("fetch", fetchMock);

    await getSession("session/a");
    await submitParticipantMessage("session/a", "Please revise the price.");
    await requestNextAgentTurn("session/a");

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "http://localhost:8000/api/v1/sessions/session%2Fa",
      "http://localhost:8000/api/v1/sessions/session%2Fa/turns",
      "http://localhost:8000/api/v1/sessions/session%2Fa/turns/next",
    ]);
    expect(fetchMock.mock.calls[1][1]).toEqual(expect.objectContaining({
      method: "POST", body: JSON.stringify({ content: "Please revise the price." }),
    }));
    expect(fetchMock.mock.calls[2][1]).toEqual(expect.objectContaining({ method: "POST", body: "{}" }));
  });

  it("gets reports and applies only supplied session filters", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ session_id: "session/a" }))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetchMock);

    await getSessionReport("session/a");
    await listSessions({ scenario: "vendor & supply", outcome: "deal", limit: 10, skip: 0 });
    await listSessions();

    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:8000/api/v1/sessions/session%2Fa/report");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://localhost:8000/api/v1/sessions?scenario=vendor+%26+supply&outcome=deal&limit=10&skip=0",
    );
    expect(fetchMock.mock.calls[2][0]).toBe("http://localhost:8000/api/v1/sessions");
  });

  it("saves completed negotiation details and handles a no-content delete", async () => {
    const payload = {
      scenario: "vendor", opener_personality: "aggressive", responder_personality: "collaborative",
      max_rounds: 8, config: null, outcome: "deal", outcome_reason: "Accepted", rounds: 3,
      final_terms: { price: 100 }, satisfaction: { Buyer: 0.8 }, transcript: [], analytics: null,
      parties: [], total_input_tokens: 12, total_output_tokens: 5,
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: "session-1" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await saveNegotiationSession(payload);
    await expect(deleteSession("session/1")).resolves.toBeUndefined();

    expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({
      method: "POST", body: JSON.stringify(payload),
    }));
    expect(fetchMock.mock.calls[1]).toEqual([
      "http://localhost:8000/api/v1/sessions/session%2F1",
      expect.objectContaining({ method: "DELETE" }),
    ]);
  });
});
