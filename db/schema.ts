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