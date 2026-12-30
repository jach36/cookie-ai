CREATE TABLE `call_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`review_id` text NOT NULL,
	`schema_version` text NOT NULL,
	`revision` integer NOT NULL DEFAULT 1,
	`payload_hash` text NOT NULL,
	`payload_json` text NOT NULL,
	`reviewer_provider` text NOT NULL,
	`reviewer_model` text NOT NULL,
	`reviewer_version` text NOT NULL,
	`verdict` text NOT NULL,
	`confidence` real NOT NULL,
	`scores_json` text NOT NULL,
	`requests_json` text NOT NULL,
	`missing_knowledge_json` text NOT NULL,
	`status` text NOT NULL DEFAULT 'pending_approval',
	`approved_by` text,
	`approved_at` integer,
	`rejected_by` text,
	`rejected_at` integer,
	`superseded_by` text,
	`reviewed_at` integer NOT NULL,
	`received_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `call_reviews_review_id_uidx` ON `call_reviews` (`review_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `call_reviews_conversation_current_uidx` ON `call_reviews` (`conversation_id`) WHERE `superseded_by` IS NULL;
--> statement-breakpoint
CREATE INDEX `call_reviews_status_idx` ON `call_reviews` (`status`, `received_at`);
--> statement-breakpoint
CREATE INDEX `call_reviews_verdict_idx` ON `call_reviews` (`verdict`, `received_at`);
--> statement-breakpoint
CREATE TABLE `review_issues` (
 status text NOT NULL DEFAULT 'pending_approval', approved_by text, approved_at integer,
	`id` text PRIMARY KEY NOT NULL,
	`review_pk` text NOT NULL,
	`idx` integer NOT NULL,
	`type` text NOT NULL,
	`severity` text NOT NULL,
	`turn_index` integer NOT NULL,
	`quoted_cookie_text` text NOT NULL,
	`explanation` text NOT NULL,
	`confidence` real NOT NULL,
	`tool_used` text,
	`expected_tool` text,
	`topic` text,
	`owner_question` text,
	FOREIGN KEY (`review_pk`) REFERENCES `call_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_issues_review_idx` ON `review_issues` (`review_pk`, `idx`);
--> statement-breakpoint
CREATE INDEX `review_issues_type_idx` ON `review_issues` (`type`, `severity`);
--> statement-breakpoint
CREATE TABLE `review_lessons` (
	`id` text PRIMARY KEY NOT NULL,
	`review_pk` text NOT NULL,
	`idx` integer NOT NULL,
	`situation` text NOT NULL,
	`guidance` text NOT NULL,
	`applies_to_json` text NOT NULL,
	`confidence` real NOT NULL,
	`status` text NOT NULL DEFAULT 'pending_approval',
	`approved_by` text,
	`approved_at` integer,
	FOREIGN KEY (`review_pk`) REFERENCES `call_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_lessons_status_idx` ON `review_lessons` (`status`);
--> statement-breakpoint
CREATE TABLE `review_regression_tests` (
	`id` text PRIMARY KEY NOT NULL,
	`review_pk` text NOT NULL,
	`idx` integer NOT NULL,
	`name` text NOT NULL,
	`customer_turns_json` text NOT NULL,
	`expected_behaviors_json` text NOT NULL,
	`failure_class` text NOT NULL,
	`status` text NOT NULL DEFAULT 'pending_approval',
	`approved_by` text,
	`approved_at` integer,
	FOREIGN KEY (`review_pk`) REFERENCES `call_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_regression_tests_status_idx` ON `review_regression_tests` (`status`, `failure_class`);
--> statement-breakpoint
CREATE TABLE `review_suggested_responses` (
 status text NOT NULL DEFAULT 'pending_approval', approved_by text, approved_at integer,
	`id` text PRIMARY KEY NOT NULL,
	`review_pk` text NOT NULL,
	`idx` integer NOT NULL,
	`turn_index` integer NOT NULL,
	`original` text NOT NULL,
	`improved` text NOT NULL,
	`variants_json` text NOT NULL,
	FOREIGN KEY (`review_pk`) REFERENCES `call_reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `review_suggested_responses_review_idx` ON `review_suggested_responses` (`review_pk`, `turn_index`);

--> statement-breakpoint
CREATE INDEX review_lessons_review ON review_lessons(review_pk);
--> statement-breakpoint
CREATE INDEX review_tests_review ON review_regression_tests(review_pk);
