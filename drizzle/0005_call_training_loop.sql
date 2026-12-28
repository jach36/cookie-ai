CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`channel` text NOT NULL,
	`caller` text,
	`started_at` integer NOT NULL,
	`ended_at` integer NOT NULL,
	`turn_count` integer NOT NULL,
	`transcript_json` text NOT NULL,
	`outcome` text NOT NULL,
	`sentiment` text NOT NULL,
	`topics_json` text NOT NULL,
	`flags_json` text NOT NULL,
	`label` text,
	`failure_tag` text,
	`expected_response` text,
	`reviewed_at` integer
);
--> statement-breakpoint
CREATE INDEX `conversations_outcome_idx` ON `conversations` (`outcome`);--> statement-breakpoint
CREATE INDEX `conversations_sentiment_idx` ON `conversations` (`sentiment`);--> statement-breakpoint
CREATE INDEX `conversations_started_idx` ON `conversations` (`started_at`);