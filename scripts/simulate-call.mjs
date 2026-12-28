import WebSocket from "ws";
import readline from "node:readline";
import { randomUUID } from "node:crypto";
import { getExpectedTwilioSignature } from "twilio/lib/webhooks/webhooks.js";

const token = process.env.TWILIO_AUTH_TOKEN;
const baseUrl = process.env.PUBLIC_BASE_URL;
const simulationTime =
  process.argv[2] || "2026-12-22T14:00:00-05:00";

if (!token || !baseUrl) {
  throw new Error("Missing Twilio configuration");
}

const path = "/voice/relay/?test=" + randomUUID();

const publicUrl = baseUrl.replace(/\/$/, "") + path;

const signature = getExpectedTwilioSignature(
  token,
  publicUrl,
  {}
);

const socket = new WebSocket(
  "ws://127.0.0.1:5173" + path,
  {
    headers: {
      "X-Twilio-Signature": signature
    },
    handshakeTimeout: 5000
  }
);

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

let startTime = null;

function send(event) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(event));
  }
}

socket.on("open", () => {
  console.log("✅ Connected to Cookie");
  console.log("Type /end to hang up");
  console.log("Type /interrupt to interrupt Cookie");
  console.log("------------------------------------");

  send({
    type: "setup",
    sessionId: "VX" + randomUUID().replaceAll("-", ""),
    callSid: "CA" + randomUUID().replaceAll("-", ""),
    from: "+12025550101",
    to: "+12025550102",
    direction: "inbound",
    customParameters: {},
    simulationTime
  });
});

socket.on("message", data => {
  const message = JSON.parse(data.toString());

  switch (message.type) {
    case "text":
      console.log("\n🍪 Cookie:", message.token);

      if (startTime !== null) {
        const latency = Math.round(
          performance.now() - startTime
        );

        console.log("⏱️ Response:", latency + "ms");

        startTime = null;
      }

      break;

    case "end":
      console.log("📞 Cookie ended the call");

      socket.close(1000, "Call ended");
      break;

    default:
      console.log("Event:", message);
  }
});

rl.on("line", input => {
  const message = input.trim();

  if (!message) {
    return;
  }

  if (message === "/end") {
    socket.close(1000, "Caller hung up");
    return;
  }

  if (message === "/interrupt") {
    send({
      type: "interrupt",
      utteranceUntilInterrupt: "",
      durationUntilInterruptMs: 500
    });

    console.log("🛑 Interrupted Cookie");

    startTime = null;
    return;
  }

  startTime = performance.now();

  send({
    type: "prompt",
    voicePrompt: message,
    lang: "en-US",
    last: true
  });
});

rl.on("SIGINT", () => {
  socket.close(1000, "Caller hung up");
});

socket.on("error", error => {
  console.error("Connection error:", error.message);
  process.exitCode = 1;
});

socket.on("close", code => {
  console.log("\n📞 Call disconnected:", code);
  rl.close();
});