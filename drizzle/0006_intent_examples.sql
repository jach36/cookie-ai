CREATE TABLE `intent_examples` (
	`conversation_id` text PRIMARY KEY NOT NULL,
	`intent` text NOT NULL,
	`model` text NOT NULL,
	`vector` text NOT NULL,
	`indexed_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `intent_examples_recent` ON `intent_examples` (`model`,`indexed_at`);