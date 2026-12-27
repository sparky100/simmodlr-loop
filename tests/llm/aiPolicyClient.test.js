import { describe, expect, it } from "vitest";
import { describeAiPolicy } from "../../src/llm/userKey.js";
import { proxyErrorMessage } from "../../src/llm/apiClient.js";

describe("describeAiPolicy", () => {
  it("says nothing when AI is free or unknown", () => {
    expect(describeAiPolicy(null)).toBe("");
    expect(describeAiPolicy({ mode: "free", hasKey: false })).toBe("");
  });
  it("tells a trial user how much is left", () => {
    expect(describeAiPolicy({ mode: "taster", hasKey: false, used: 4, limit: 15, daysLeft: 12 })).toMatch(/4 of 15 requests used, 12 days left/);
    expect(describeAiPolicy({ mode: "taster", hasKey: false, used: 15, limit: 15, daysLeft: 3 })).toMatch(/trial is over/);
  });
  it("gives notice before a limit starts, and mentions own key afterwards", () => {
    expect(describeAiPolicy({ mode: "taster", hasKey: false, startsOn: "2027-01-10T00:00:00Z" })).toMatch(/From 10 January, you'll get a free trial/);
    expect(describeAiPolicy({ mode: "key_required", hasKey: false, startsOn: "2027-01-10T00:00:00Z" })).toMatch(/will need your own Anthropic key/);
    expect(describeAiPolicy({ mode: "key_required", hasKey: false })).toMatch(/needs your own Anthropic key/);
    expect(describeAiPolicy({ mode: "taster", hasKey: true })).toMatch(/your own key/);
    expect(describeAiPolicy({ mode: "blocked", hasKey: false })).toMatch(/switched off/);
  });
});

describe("proxyErrorMessage", () => {
  it("shows the proxy's plain sentence for a refused AI request", () => {
    const body = JSON.stringify({ message: "Add your own key.", code: "key_required" });
    expect(proxyErrorMessage(402, body)).toBe("Add your own key.");
    expect(proxyErrorMessage(403, body)).toBe("Add your own key.");
  });
});
