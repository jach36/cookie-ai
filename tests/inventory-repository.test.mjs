import test, {
  beforeEach,
  afterEach,
} from "node:test";

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

import {
  saveConfirmation,
  findConfirmation,
  findAllConfirmations,
  deleteExpiredConfirmations,
} from "../worker/inventory/repository.mjs";

import {
  createConfirmation,
  CONFIRMATION_TYPES,
} from "../worker/inventory/confirmation.mjs";

import {
  confirmInventory,
  getInventoryConfirmation,
  getActiveInventory,
  evaluateInventory,
} from "../worker/inventory/service.mjs";

import {
  clearInventory,
  getConfirmation,
  updateInventory,
} from "../worker/inventory/cache.mjs";

const NOW = Date.parse("2026-12-22T14:00:00-05:00");
const MINUTE = 60 * 1000;

let sqlite;
let db;

function createTestDatabase(sqlite) {
  return {
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    prepare(query) {
      const statement = sqlite.prepare(query);

      return {
        bind(...params) {
          return {
            async run() {
              const result = statement.run(...params);

              return {
                meta: {
                  changes: result.changes,
                },
              };
            },

            async first() {
              return statement.get(...params) ?? null;
            },

            async all() {
              return {
                results: statement.all(...params),
              };
            },
          };
        },
      };
    },
  };
}

beforeEach(() => {
  clearInventory();
  sqlite = new DatabaseSync(":memory:");

  const migrations = new URL("../drizzle/", import.meta.url);

  const files = readdirSync(migrations)
    .filter(file => file.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const sql = readFileSync(
      new URL(file, migrations),
      "utf8"
    );

    sqlite.exec(sql);
  }

  db = createTestDatabase(sqlite);
});

afterEach(() => {
  sqlite.close();
});

test("Saves and retrieves inventory", async () => {
  const confirmation = createConfirmation({
    flavor: "Snickerdoodles",
    requestedQuantity: 14,
    type: CONFIRMATION_TYPES.EXACT,
    quantity: 30,
    now: NOW,
  });

  const saved = await saveConfirmation(db, confirmation);

  assert.equal(saved, true);

  const result = await findConfirmation(
    db,
    "Snickerdoodles",
    NOW
  );

  assert.equal(result.flavor, "Snickerdoodles");
  assert.equal(result.exactQuantity, 30);
  assert.equal(result.minimumQuantity, 30);
  assert.equal(result.confirmedAt, NOW);
});

test("Updates existing inventory", async () => {
  for (const [quantity, time] of [
    [30, NOW],
    [20, NOW + 5 * MINUTE],
  ]) {
    await saveConfirmation(db, createConfirmation({
      flavor: "Chocolate Chip",
      requestedQuantity: 7,
      type: CONFIRMATION_TYPES.EXACT,
      quantity,
      now: time,
    }));
  }

  const result = await findConfirmation(
    db,
    "Chocolate Chip",
    NOW + 6 * MINUTE
  );

  assert.equal(result.exactQuantity, 20);

  const inventory = await findAllConfirmations(
    db,
    NOW + 6 * MINUTE
  );

  assert.equal(inventory.length, 1);
});

test("Rejects older inventory confirmations", async () => {
  const newer = createConfirmation({
    flavor: "Peanut Butter",
    requestedQuantity: 7,
    type: CONFIRMATION_TYPES.EXACT,
    quantity: 14,
    now: NOW + 5 * MINUTE,
  });

  const older = createConfirmation({
    flavor: "Peanut Butter",
    requestedQuantity: 7,
    type: CONFIRMATION_TYPES.EXACT,
    quantity: 30,
    now: NOW,
  });

  await saveConfirmation(db, newer);

  const saved = await saveConfirmation(db, older);

  assert.equal(saved, false);

  const result = await findConfirmation(
    db,
    "Peanut Butter",
    NOW + 6 * MINUTE
  );

  assert.equal(result.exactQuantity, 14);
});

test("Preserves approximate inventory", async () => {
  await saveConfirmation(db, createConfirmation({
    flavor: "Snickerdoodles",
    requestedQuantity: 28,
    type: CONFIRMATION_TYPES.GREATER_THAN,
    now: NOW,
  }));

  const result = await findConfirmation(
    db,
    "Snickerdoodles",
    NOW
  );

  assert.equal(result.minimumQuantity, 29);
  assert.equal(result.maximumQuantity, null);
  assert.equal(result.exactQuantity, null);
});

test("Expired inventory cannot be retrieved", async () => {
  await saveConfirmation(db, createConfirmation({
    flavor: "Snickerdoodles",
    requestedQuantity: 7,
    type: CONFIRMATION_TYPES.EXACT,
    quantity: 30,
    now: NOW,
  }));

  const result = await findConfirmation(
    db,
    "Snickerdoodles",
    NOW + 15 * MINUTE
  );

  assert.equal(result, null);
});

test("Deletes expired inventory only", async () => {
  for (const flavor of ["Chocolate Chip", "Peanut Butter"]) {
    await saveConfirmation(db, createConfirmation({
      flavor,
      requestedQuantity: 7,
      type: flavor === "Chocolate Chip"
        ? CONFIRMATION_TYPES.SOLD_OUT
        : CONFIRMATION_TYPES.EXACT,
      quantity: flavor === "Chocolate Chip" ? 0 : 20,
      now: NOW,
    }));
  }

  const deleted = await deleteExpiredConfirmations(
    db,
    NOW + 6 * MINUTE
  );

  assert.equal(deleted, 1);

  const remaining = await findAllConfirmations(
    db,
    NOW + 6 * MINUTE
  );

  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].flavor, "Peanut Butter");
});

test("Employee confirmation updates database and cache", async () => {
  const result = await confirmInventory(db, {
    flavor: "Snickerdoodles",
    requestedQuantity: 7,
    type: CONFIRMATION_TYPES.EXACT,
    quantity: 30,
    now: NOW,
  });

  assert.equal(result.success, true);

  const cached = getConfirmation("Snickerdoodles", NOW);

  const saved = await findConfirmation(
    db,
    "Snickerdoodles",
    NOW
  );

  assert.equal(cached.exactQuantity, 30);
  assert.equal(saved.exactQuantity, 30);
});

test("Recovers inventory after clearing local cache", async () => {
  await confirmInventory(db, {
    flavor: "Chocolate Chip",
    requestedQuantity: 7,
    type: CONFIRMATION_TYPES.EXACT,
    quantity: 28,
    now: NOW,
  });

  clearInventory();

  assert.equal(
    getConfirmation("Chocolate Chip", NOW),
    null
  );

  const recovered = await getInventoryConfirmation(
    db,
    "Chocolate Chip",
    NOW
  );

  assert.equal(recovered.exactQuantity, 28);

  const cached = getConfirmation("Chocolate Chip", NOW);

  assert.equal(cached.exactQuantity, 28);
});

test("Evaluates inventory using persistent storage", async () => {
  await confirmInventory(db, {
    flavor: "Snickerdoodles",
    requestedQuantity: 7,
    type: CONFIRMATION_TYPES.EXACT,
    quantity: 30,
    now: NOW,
  });

  clearInventory();

  const result = await evaluateInventory(
    db,
    [
      {
        flavor: "Snickerdoodles",
        quantity: 7,
      },
    ],
    NOW + 5 * MINUTE
  );

  assert.equal(result.requiresEmployee, false);

  assert.equal(
    result.results[0].status,
    "RECENTLY_AVAILABLE"
  );
});

test("Expired persistent inventory requires confirmation", async () => {
  await confirmInventory(db, {
    flavor: "Peanut Butter",
    requestedQuantity: 7,
    type: CONFIRMATION_TYPES.EXACT,
    quantity: 30,
    now: NOW,
  });

  const result = await evaluateInventory(
    db,
    [
      {
        flavor: "Peanut Butter",
        quantity: 7,
      },
    ],
    NOW + 16 * MINUTE
  );

  assert.equal(result.requiresEmployee, true);

  assert.equal(
    result.results[0].reason,
    "NO_RECENT_INVENTORY"
  );
});

test("Database takes priority over conflicting local cache", async () => {
  await confirmInventory(db, {
    flavor: "Chocolate Chip",
    requestedQuantity: 7,
    type: CONFIRMATION_TYPES.SOLD_OUT,
    now: NOW,
  });

  updateInventory(
    "Chocolate Chip",
    50,
    NOW + MINUTE
  );

  const result = await evaluateInventory(
    db,
    [
      {
        flavor: "Chocolate Chip",
        quantity: 7,
      },
    ],
    NOW + 2 * MINUTE
  );

  assert.equal(
    result.results[0].status,
    "RECENTLY_SOLD_OUT"
  );
});

test("Retrieves all active inventory from database", async () => {
  const flavors = [
    "Snickerdoodles",
    "Chocolate Chip",
    "Peanut Butter",
  ];

  for (const flavor of flavors) {
    await confirmInventory(db, {
      flavor,
      requestedQuantity: 7,
      type: CONFIRMATION_TYPES.EXACT,
      quantity: 30,
      now: NOW,
    });
  }

  clearInventory();

  const inventory = await getActiveInventory(
    db,
    NOW + 5 * MINUTE
  );

  assert.equal(inventory.length, 3);
});

import { answerInventoryCard } from "../worker/inventory/requests/service.mjs";
import { createDashboardCards } from "../worker/inventory/requests/aggregation.mjs";

const flavor = "Snickerdoodles";
const pending = [7, 14].map(quantity => ({
  id: String(quantity), status: "PENDING", expiresAt: NOW + MINUTE,
  items: [{ flavor, quantity }],
}));

test("14 then 7 share a check and persist the range 8 through 13", async () => {
  const first = await answerInventoryCard(db, pending, {
    flavor, requestedQuantity: 14, type: "LESS_THAN", now: NOW,
  });
  assert.deepEqual(first.resolutions.map(r => r.status), ["NEEDS_CLARIFICATION", "INSUFFICIENT"]);
  assert.equal(first.nextCard.requestedQuantity, 7);
  clearInventory();
  const second = await answerInventoryCard(db, pending.slice(0, 1), {
    ...first.nextCard, type: "GREATER_THAN", now: NOW + 1,
  });
  assert.equal(second.resolutions[0].status, "SUFFICIENT");
  assert.equal(second.nextCard, null);
  const stored = await findConfirmation(db, flavor, NOW + 2);
  assert.deepEqual([stored.minimumQuantity, stored.maximumQuantity], [8, 13]);
  assert.equal(stored.exactQuantity, null);
});

const reply = (type, requestedQuantity, offset, options = {}) => confirmInventory(db, {
  flavor, checkId: "one", type, requestedQuantity, now: NOW + offset, ...options,
});

test("Contradiction blocks estimates and requires an exact count", async () => {
  await reply("GREATER_THAN", 14, 0);
  const result = await answerInventoryCard(db, pending, {
    flavor, checkId: "one", type: "LESS_THAN", requestedQuantity: 7, now: NOW + 1,
  });
  assert.equal(result.nextCard.needsExactCount, true);
  assert.ok(result.resolutions.every(r => r.status === "NEEDS_CLARIFICATION"));
  assert.equal((await reply("CONFIRMED", 7, 2)).needsExactCount, true);
  const active = await getActiveInventory(db, NOW + 3);
  assert.equal(createDashboardCards(pending, NOW + 3, active)[0].needsExactCount, true);
  for (const source of [db, null]) {
    const check = await evaluateInventory(source, [{ flavor, quantity: 1 }], NOW + 3);
    assert.equal(check.requiresEmployee, true);
  }
  const fixed = await reply("EXACT", 7, 4, { quantity: 24 });
  assert.equal(fixed.confirmation.exactQuantity, 24);
  assert.equal(fixed.success, true);
});

test("A fresh batch discards old limits even without a new count", async () => {
  await reply("LESS_THAN", 14, 0);
  await reply("FRESH_BATCH", null, 1);
  const check = await evaluateInventory(db, [{ flavor, quantity: 1 }], NOW + 2);
  assert.equal(check.requiresEmployee, true);
  const next = await reply("GREATER_THAN", 30, 3);
  assert.equal(next.confirmation.maximumQuantity, null);
  const fresh = await reply("FRESH_BATCH", null, 4, { quantity: 12 });
  assert.equal(fresh.confirmation.exactQuantity, 12);
});

test("Independent checks and expired confirmations never share bounds", async () => {
  await reply("LESS_THAN", 14, 0);
  const next = await reply("GREATER_THAN", 21, 1, { checkId: "two" });
  assert.equal(next.confirmation.maximumQuantity, null);
  const late = await reply("LESS_THAN", 7, 16 * MINUTE, { checkId: "two" });
  assert.equal(late.confirmation.minimumQuantity, 1);
});

test("A single possible quantity becomes exact and sold out resets it", async () => {
  await reply("GREATER_THAN", 7, 0);
  const result = await reply("LESS_THAN", 9, 1);
  assert.equal(result.confirmation.exactQuantity, 8);
  const empty = await reply("SOLD_OUT", null, 2);
  assert.equal(empty.confirmation.exactQuantity, 0);
});

import { readCards, submitCard } from "../worker/inventory/requests/dashboard.mjs";
import { cancelRequest, enqueueRequest, expireRequests, findRequest } from "../worker/inventory/requests/repository.mjs";

const queue = (id, quantity, extra = [], expiresAt = NOW + MINUTE) =>
  enqueueRequest(db, { id, callId: id, now: NOW, expiresAt, items: [{ flavor, quantity }, ...extra] });

test("Shared card resolves 14, then 7, preserving partial and exact answers", async () => {
  await queue("A", 7);
  await queue("B", 14, [{ flavor: "Chocolate Chip", quantity: 7 }]);
  const cards = await readCards(db, NOW);
  assert.equal(cards.length, 2);
  const first = cards.find(c => c.flavor === flavor);
  assert.equal(first.requestedQuantity, 14);
  assert.equal(first.callId, undefined);
  assert.equal(await submitCard(db, { ...first, type:"LESS_THAN" }, NOW), 200);
  assert.equal((await findRequest(db, "B", NOW)).response[flavor].status, "INSUFFICIENT");
  assert.equal((await findRequest(db, "B", NOW)).status, "PENDING");
  assert.equal(await submitCard(db, { ...first, type:"CONFIRMED" }, NOW), 409);
  const next = (await readCards(db, NOW)).find(c => c.flavor === flavor);
  assert.equal(next.requestedQuantity, 7);
  assert.equal(await submitCard(db, { ...next, type:"GREATER_THAN" }, NOW + 1), 200);
  assert.equal((await findRequest(db, "A", NOW + 1)).status, "COMPLETED");
  const stored = await findConfirmation(db, flavor, NOW + 1);
  assert.deepEqual([stored.minimumQuantity, stored.maximumQuantity], [8,13]);
  const [last] = await readCards(db, NOW + 1);
  assert.equal(last.flavor, "Chocolate Chip");
  await submitCard(db, { ...last, type:"EXACT", quantity:9 }, NOW + 2);
  const final = await findRequest(db, "B", NOW + 2);
  assert.equal(final.status, "COMPLETED");
  assert.equal(final.response[flavor].status, "INSUFFICIENT");
  assert.equal(final.response["Chocolate Chip"].status, "SUFFICIENT");
  assert.deepEqual(await readCards(db, NOW + 2), []);
});

test("Queue prevents stale, invalid, cancelled and expired answers", async () => {
  await queue("A", 7, [], NOW + 1000);
  const [old] = await readCards(db, NOW);
  await queue("B", 14);
  assert.equal(await submitCard(db, { ...old, type:"CONFIRMED" }, NOW), 409);
  const [newer] = await readCards(db, NOW);
  assert.equal(await submitCard(db, { ...newer, type:"EXACT", quantity:-1 }, NOW), 400);
  await cancelRequest(db, "B", NOW);
  await expireRequests(db, NOW + 1000);
  assert.equal((await findRequest(db, "A", NOW + 1000)).status, "EXPIRED");
  assert.equal((await findRequest(db, "B", NOW + 1000)).status, "CANCELLED");
  assert.equal(await submitCard(db, { ...newer, type:"SOLD_OUT" }, NOW + 1000), 409);
  assert.equal(await findConfirmation(db, flavor, NOW + 1000), null);
});

import { executeAction } from "../worker/ai/actions/executor.mjs";

test("AI executor sends only unresolved counts to the shared queue", async () => {
  await reply("EXACT", 7, 0, { quantity: 35 });
  const action = { type: "CHECK_STOCK", items: [
    { flavor, quantity: 7 },
    { flavor: "Chocolate Chip", dollarAmount: 10 },
  ] };
  const result = await executeAction(action, new Date(NOW), db, "session");
  assert.ok(result.requestId);
  const [card] = await readCards(db, NOW);
  assert.equal(card.flavor, "Chocolate Chip");
  assert.equal(card.requestedQuantity, 14);
  assert.equal((await findRequest(db, result.requestId, NOW)).items.length, 1);
});

import { runAgent } from "../worker/ai/native/agent.mjs";

test("Native tools send one verified employee request, excluding cached flavors", async () => {
  await reply("EXACT", 7, 0, { quantity: 35 });
  const messages = [];
  const turn = await runAgent("Check 7 sugar, 3 chocolate chip and 9 peanut butter", {
    now: new Date(NOW), db, conversation: { history: [], callId: "native-test" },
    complete: async (chat, tools) => {
      messages.push({chat:chat.slice(),tools});
      const calls = messages.length === 1 ?
        ["sugar","Chocolate Chip","Peanut Butter"].map((name,i)=>({
          function:{ name:"checkInventory",arguments:{flavor:name,quantity:[7,3,9][i]} },
        })) : Array(2).fill({function:{name:"requestEmployeeConfirmation",arguments:{}}});
      return {role:"assistant",content:"",tool_calls:calls};
    },
  });
  assert.equal(messages.length,2);
  assert.equal(messages[0].tools.length,5);
  assert.equal(messages[1].tools.length,6);
  assert.equal(messages[1].chat.filter(m=>m.role==="tool").length,3);
  assert.match(turn.response,/asked the bakery/);
  const request=await findRequest(db,turn.executed.results[0].requestId,NOW);
  assert.equal(request.callId,"native-test");
  assert.deepEqual(request.items,[{flavor:"Chocolate Chip",quantity:3},{flavor:"Peanut Butter",quantity:9}]);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM inventory_requests").get().n,1);
});
