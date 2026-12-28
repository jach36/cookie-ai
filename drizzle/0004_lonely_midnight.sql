CREATE TABLE `catalog_snapshot` (
	`id` integer PRIMARY KEY NOT NULL,
	`json` text NOT NULL,
	`item_count` integer NOT NULL,
	`synced_at` integer NOT NULL,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `square_webhook_events` (
	`event_id` text PRIMARY KEY NOT NULL,
	`received_at` integer NOT NULL
);
