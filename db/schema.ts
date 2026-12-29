import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";


export const checks = sqliteTable("checks", {
 id: text("id").primaryKey(), payload: text("payload").notNull(),
 expires: integer("expires").notNull(), result: text("result").notNull(),
});


export const inventory = sqliteTable("inventory", {
  flavor: text("flavor").primaryKey(),

  checkId: text("check_id"),

  confirmationType: text("confirmation_type").notNull(),

  requestedQuantity: integer("requested_quantity"),

  exactQuantity: integer("exact_quantity"),

  minimumQuantity: integer("minimum_quantity"),

  maximumQuantity: integer("maximum_quantity"),

  confirmedAt: integer("confirmed_at").notNull(),

  expiresAt: integer("expires_at").notNull(),
});

export const catalogSnapshot = sqliteTable("catalog_snapshot", {
  id: integer("id").primaryKey(),
  json: text("json").notNull(),
  itemCount: integer("item_count").notNull(),
  syncedAt: integer("synced_at").notNull(),
  source: text("source").notNull(),
});

export const squareWebhookEvents = sqliteTable("square_webhook_events", {
  eventId: text("event_id").primaryKey(),
  receivedAt: integer("received_at").notNull(),
});

export const inventoryRequests = sqliteTable(
  "inventory_requests",
  {
    id: text("id").primaryKey(),

    callId: text("call_id").notNull(),

    status: text("status", {
      enum: [
        "PENDING",
        "COMPLETED",
        "EXPIRED",
        "CANCELLED",
      ],
    }).notNull().default("PENDING"),

    items: text("items", {
      mode: "json",
    }).notNull(),

    response: text("response", {
      mode: "json",
    }),

    createdAt: integer("created_at").notNull(),

    expiresAt: integer("expires_at").notNull(),

    respondedAt: integer("responded_at"),
  },
  (table) => [
    index("inventory_requests_call_idx")
      .on(table.callId),

    index("inventory_requests_pending_idx")
      .on(table.status, table.expiresAt),
  ]
);
// Training loop: one row per voice call / SMS exchange, with outcome
// and sentiment categories, reviewer labels, and the expected response
// for labeled failures (exported as regression test cases).
export const conversations = sqliteTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    channel: text("channel", { enum: ["voice", "sms"] }).notNull(),
    caller: text("caller"),
    startedAt: integer("started_at").notNull(),
    endedAt: integer("ended_at").notNull(),
    turnCount: integer("turn_count").notNull(),
    transcriptJson: text("transcript_json").notNull(),
    outcome: text("outcome", {
      enum: ["answered", "transferred", "transfer_no_answer",
             "unanswered", "abandoned", "error"],
    }).notNull(),
    sentiment: text("sentiment", {
      enum: ["positive", "neutral", "negative"],
    }).notNull(),
    topicsJson: text("topics_json").notNull(),
    flagsJson: text("flags_json").notNull(),
    label: text("label", { enum: ["good", "bad"] }),
    failureTag: text("failure_tag", {
      enum: ["misunderstood", "wrong_answer", "missing_knowledge",
             "robotic", "gave_up", "bad_transfer", "other"],
    }),
    expectedResponse: text("expected_response"),
    reviewedAt: integer("reviewed_at"),
  },
  (table) => [
    index("conversations_outcome_idx").on(table.outcome),
    index("conversations_sentiment_idx").on(table.sentiment),
    index("conversations_started_idx").on(table.startedAt),
  ]
);

export const intentExamples = sqliteTable("intent_examples", {
  conversationId: text("conversation_id").primaryKey().references(() => conversations.id, { onDelete: "cascade" }),
  intent: text("intent").notNull(),
  model: text("model").notNull(),
  vector: text("vector").notNull(),
  indexedAt: integer("indexed_at").notNull(),
}, table => [index("intent_examples_recent").on(table.model, table.indexedAt)]);
