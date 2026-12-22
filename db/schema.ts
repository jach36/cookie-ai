import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
export const checks = sqliteTable("checks", {
 id: text("id").primaryKey(), payload: text("payload").notNull(),
 expires: integer("expires").notNull(), result: text("result").notNull(),
});
