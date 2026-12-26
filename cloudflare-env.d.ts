declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;

    LOCAL_DEMO?: string;
    SIMULATION_TIME?: string;
    ALLOW_UNSIGNED_TRIAL_CALLS?: "true" | "false";
    OWNER_EMAIL?: string;
    VOICE_PATH?: string;
    VOICE_ENGINE?: "gather" | "conversationrelay";
    PUBLIC_BASE_URL?: string;

    TWILIO_ACCOUNT_SID?: string;
    TWILIO_AUTH_TOKEN?: string;
  }
}