CREATE TABLE `inventory_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`call_id` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`items` text NOT NULL,
	`response` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`responded_at` integer
);
--> statement-breakpoint
CREATE INDEX `inventory_requests_call_idx` ON `inventory_requests` (`call_id`);--> statement-breakpoint
CREATE INDEX `inventory_requests_pending_idx` ON `inventory_requests` (`status`,`expires_at`);