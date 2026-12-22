CREATE TABLE `checks` (
	`id` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`expires` integer NOT NULL,
	`result` text NOT NULL
);
