import test from "node:test";
import assert from "node:assert/strict";
import { createConversation } from "../worker/ai/conversation/memory.mjs";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { generateConversationResponse } from "../worker/ai/conversation/response.mjs";
import { validateReply } from "../worker/ai/conversation/generate-reply.mjs";
import { buildInventoryReply } from "../worker/voice/inventory-listener.mjs";

test("brief social turns avoid a model hold and immediate repetition", async () => {
  const conversation = createConversation();
  const ask = text => runStructuredAgent(text, { conversation, baseUrl: "http://127.0.0.1:1" });
  const first = await ask("Hey Cookie, how are you doing today?");
  const second = await ask("How are you?");
  assert.equal(first.responseSource, "PERSONALITY");
  assert.notEqual(first.response, second.response);
  assert.doesNotMatch(first.response, /order|assist/i);
  assert.match((await ask("Today has been exhausting.")).response, /sorry/i);
});

test("a check acknowledges a changed quantity without confirming inventory", () => {
  const items = [{ flavor: "Snickerdoodles", quantity: 14 }];
  const result = { type: "CHECK_STOCK", success: true, requestId: "test", data: { items, requiresEmployee: true, results: [] } };
  const reply = generateConversationResponse({ results: [result] }, [{ flavor: "Snickerdoodles", quantity: 7 }]);
  assert.match(reply, /14 instead/);
  assert.doesNotMatch(reply, /reserved|available/);
});

test("staff counts use spoken singular and plural forms", () => {
  const count = exactQuantity => buildInventoryReply({ items: [{ flavor: "Snickerdoodles" }], response: { Snickerdoodles: { confirmation: { exactQuantity } } } });
  assert.match(count(1), /There is 1 Snickerdoodle left/);
  assert.match(count(7), /7 Snickerdoodles left/);
});

test("small talk stays speakable and avoids fake stock claims", () => {
  for (const text of ["[laughs] Hi!", "Cookie: Hi!", "What can I get for you, Iverson Cookies?", "We have seven in stock.", "I understand how you feel."]) {
    assert.equal(validateReply(text, "CASUAL"), false);
  }
});
