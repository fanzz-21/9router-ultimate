import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchElevenLabsModels } from "../../open-sse/handlers/ttsCore.js";

const originalFetch = global.fetch;

describe("fetchElevenLabsModels (re-exported by ttsCore)", () => {
  beforeEach(() => {
    global.fetch = vi.fn();
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("returns only text-to-speech models in picker shape and caches per key", async () => {
    global.fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          { model_id: "eleven_v3", name: "Eleven v3", can_do_text_to_speech: true },
          { model_id: "scribe_v1", name: "Scribe", can_do_text_to_speech: false },
        ]),
        { status: 200 }
      )
    );
    const models = await fetchElevenLabsModels("key-a");
    expect(models).toEqual([{ id: "eleven_v3", name: "Eleven v3", type: "tts" }]);
    expect(global.fetch.mock.calls[0][0]).toBe("https://api.elevenlabs.io/v1/models");
    expect(global.fetch.mock.calls[0][1].headers["xi-api-key"]).toBe("key-a");

    await fetchElevenLabsModels("key-a");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects without a key and on upstream errors", async () => {
    await expect(fetchElevenLabsModels("")).rejects.toThrow(/API key required/);
    global.fetch.mockResolvedValueOnce(new Response("no", { status: 401 }));
    await expect(fetchElevenLabsModels("key-b")).rejects.toThrow(/401/);
  });
});
