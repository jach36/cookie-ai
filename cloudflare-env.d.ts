declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    LOCAL_DEMO?: string;
    OWNER_EMAIL?: string;
    VOICE_PATH?: string;
    PUBLIC_BASE_URL?: string;
  }
}