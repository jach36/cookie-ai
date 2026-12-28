import { createVoiceSession, cleanupVoiceSession} from "./session.mjs";
import { handleVoiceEvent} from "./handlers.mjs";


export function handleRelay(
  request,
  db,
  { env, simulator = false, ctx = null } = {}
) {
  const upgrade = request.headers.get("Upgrade");

  if (upgrade?.toLowerCase() !== "websocket") {
    return new Response(
      "Expected WebSocket connection",
      { status: 426 }
    );
  }

  const pair = new WebSocketPair();

  const [client, server] = Object.values(pair);

  server.accept();

  const session = createVoiceSession();

  session.simulator = simulator;
  session.env = env;
  session.ctx = ctx;

  console.log("WebSocket connected");

  server.addEventListener("message", async event => {
    try {
      if (typeof event.data !== "string") {
        return;
      }

      const message = JSON.parse(event.data);

      await handleVoiceEvent(
        message,
        session,
        server,
        db
      );

    } catch (error) {
      console.error(
        "Voice event error:",
        error.message
      );
    }
  });

  server.addEventListener("close", async () => {
    await cleanupVoiceSession(session, db, ctx);

    console.log("Voice session ended");
  });

  server.addEventListener("error", async () => {
    console.error("WebSocket error");

    await cleanupVoiceSession(session, db, ctx);
  });

  return new Response(null, {
    status: 101,
    webSocket: client
  });
}