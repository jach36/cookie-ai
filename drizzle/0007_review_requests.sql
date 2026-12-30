CREATE TABLE review_requests (
 id TEXT PRIMARY KEY NOT NULL,
 conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 provider TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','completed','failed')),
 created_at INTEGER NOT NULL, sent_at INTEGER, completed_at INTEGER,
 UNIQUE(conversation_id,provider)
);
--> statement-breakpoint
CREATE INDEX review_requests_status_idx ON review_requests(status,created_at);
