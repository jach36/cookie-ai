CREATE TABLE `inventory` (
	`flavor` text PRIMARY KEY NOT NULL,
	`confirmation_type` text NOT NULL,
	`requested_quantity` integer,
	`exact_quantity` integer,
	`minimum_quantity` integer,
	`maximum_quantity` integer,
	`confirmed_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
