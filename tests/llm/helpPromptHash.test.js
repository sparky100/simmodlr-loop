// The shared llm-proxy treats a request as free Help only when its system
// prompt matches a SHA-256 hash listed in simmodlr-flow's
// supabase/functions/llm-proxy/helpPromptHashes.ts. If this test fails, this
// app's Help prompt (or the guide behind it) changed. To keep Help free:
//   1. In simmodlr-flow run: node scripts/help-prompt-hashes.mjs --loop ../sd-studio
//   2. ADD the new hash to helpPromptHashes.ts there (keep the old one while
//      older builds are live) and deploy llm-proxy.
//   3. Update EXPECTED_HASH below.
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { buildHelpAssistantSystemPrompt } from "../../src/llm/helpAssistant.js";

// Line endings are normalised so a Windows checkout (CRLF guides) hashes like the Linux build the app ships from.
const EXPECTED_HASH = "16610bc0a7ac09ecce56a5d67da34d8c51dd851a877bff8012f539aff0347652";

describe("Help prompt hash known to llm-proxy", () => {
  it("matches the hash registered in the proxy", () => {
    const hash = createHash("sha256").update(buildHelpAssistantSystemPrompt().replace(/\r\n/g, "\n"), "utf8").digest("hex");
    expect(hash).toBe(EXPECTED_HASH);
  });
});
