CREATE TABLE IF NOT EXISTS bakery_knowledge (
  question_key TEXT PRIMARY KEY NOT NULL,
  question TEXT NOT NULL CHECK(length(question) BETWEEN 1 AND 240),
  answer TEXT NOT NULL CHECK(length(answer) BETWEEN 1 AND 500),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  revision TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS skipped_questions (
  review_pk TEXT NOT NULL REFERENCES call_reviews(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  PRIMARY KEY(review_pk, idx)
);
