import { customOrderHandoff } from "../worker/ai/intent/signals.mjs";
import { buildConversationRelayTwiml } from "../worker/voice/twiml.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  handleVoiceEvent, scheduleDelayedText, applyTransferCopy, CONNECTING,
  TURN_ACK, INTERRUPT_ACK,
} from "../worker/voice/handlers.mjs";
import { createVoiceSession, SESSION_STATES } from "../worker/voice/session.mjs";
import {
  waitForInventoryResponse, scheduleInventoryWaitFillers, INVENTORY_WAIT_FILLERS,
} from "../worker/voice/inventory-listener.mjs";
import { handleGather } from "../worker/voice/gather.mjs";
import { INVENTORY_POLICY } from "../worker/inventory/policies.mjs";
import { interpretTasks, CLASSIFIER_TIMEOUT_MS } from "../worker/ai/intent/tasks.mjs";
import { repairTurn } from "../worker/ai/conversation/repair.mjs";
import { runStructuredAgent } from "../worker/ai/structured-agent.mjs";
import { createConversation } from "../worker/ai/conversation/memory.mjs";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Manual timers: capture callbacks instead of waiting real seconds.
function fakeTimers() {
  const scheduled = [];
  return {
    scheduled,
    setTimeoutFn: (fn, delayMs) => {
      const timer = { fn, delayMs, cleared: false };
      scheduled.push(timer);
      return timer;
    },
    clearTimeoutFn: timer => { timer.cleared = true; },
    fireAll: () => scheduled.filter(t => !t.cleared).forEach(t => t.fn()),
  };
}

function fakeSocket() {
  const sent = [];
  return { readyState: 1, sent, send: m => sent.push(JSON.parse(m)) };
}

test("inventory wait is capped at 45s with fillers at 12s and 30s", () => {
  assert.equal(INVENTORY_POLICY.requestTimeout, 45000);
  assert.deepEqual(
    INVENTORY_WAIT_FILLERS.map(f => f.delayMs), [12000, 30000]);
  assert.equal(INVENTORY_WAIT_FILLERS[0].text,
    "Still checking with the team — hang tight.");
  assert.equal(INVENTORY_WAIT_FILLERS[1].text,
    "Almost there — thanks for your patience.");
});

test("wait fillers speak only while that request is still pending", () => {
  const timers = fakeTimers();
  const session = createVoiceSession();
  session.state = SESSION_STATES.WAITING_EMPLOYEE;
  session.pendingRequestId = "req-1";
  const socket = fakeSocket();
  scheduleInventoryWaitFillers({
    session, socket, requestId: "req-1", ...timers,
  });
  assert.deepEqual(timers.scheduled.map(t => t.delayMs), [12000, 30000]);
  timers.scheduled[0].fn();
  assert.deepEqual(socket.sent.map(m => m.token),
    ["Still checking with the team — hang tight."]);

  // Caller starts a new turn / request resolves / call ends: no more filler.
  session.state = SESSION_STATES.PROCESSING;
  timers.scheduled[1].fn();
  session.state = SESSION_STATES.WAITING_EMPLOYEE;
  session.pendingRequestId = null;
  timers.scheduled[1].fn();
  session.pendingRequestId = "req-1";
  session.state = SESSION_STATES.ENDED;
  timers.scheduled[1].fn();
  assert.equal(socket.sent.length, 1);
});

test("cancelling wait fillers clears both timers", () => {
  const timers = fakeTimers();
  const session = createVoiceSession();
  session.state = SESSION_STATES.WAITING_EMPLOYEE;
  session.pendingRequestId = "req-1";
  const socket = fakeSocket();
  const cancel = scheduleInventoryWaitFillers({
    session, socket, requestId: "req-1", ...timers,
  });
  cancel();
  timers.fireAll();
  assert.equal(socket.sent.length, 0);
});

test("inventory wait sends a filler, then stops once resolved", async () => {
  const session = createVoiceSession();
  session.callSid = "CA1";
  session.state = SESSION_STATES.WAITING_EMPLOYEE;
  session.pendingRequestId = "req-1";
  const socket = fakeSocket();
  let polls = 0;
  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => ({
          id: "req-1", callId: "CA1",
          status: ++polls < 3 ? "PENDING" : "CANCELLED",
          items: "[]", response: "{}",
          expiresAt: Date.now() + 45000,
        }),
      }),
    }),
  };
  await waitForInventoryResponse({
    db, session, socket, requestId: "req-1",
    pollIntervalMs: 10,
    fillers: [
      { delayMs: 10, text: "Still checking with the team — hang tight." },
      { delayMs: 200, text: "Almost there — thanks for your patience." },
    ],
  });
  assert.deepEqual(socket.sent.map(m => m.token),
    ["Still checking with the team — hang tight."]);
  await sleep(250); // second filler was cleared on resolve
  assert.equal(socket.sent.length, 1);
});

test("delayed text honours cancel and its guard", () => {
  const timers = fakeTimers();
  const session = createVoiceSession();
  const socket = fakeSocket();
  const cancel = scheduleDelayedText({
    session, socket, text: TURN_ACK, delayMs: 800, ...timers,
  });
  cancel();
  timers.fireAll();
  assert.equal(socket.sent.length, 0);

  let allowed = false;
  scheduleDelayedText({
    session, socket, text: TURN_ACK, delayMs: 800,
    shouldSend: () => allowed, ...timers,
  });
  timers.scheduled.at(-1).fn();
  assert.equal(socket.sent.length, 0);
  allowed = true;
  timers.scheduled.at(-1).fn();
  assert.deepEqual(socket.sent.map(m => m.token), [TURN_ACK]);
});

async function relaySession(env = {}) {
  const session = createVoiceSession();
  session.env = env;
  const socket = fakeSocket();
  await handleVoiceEvent(
    { type: "setup", sessionId: "s1", callSid: "CA1", from: "+13015550123" },
    session, socket, null);
  socket.sent.length = 0; // drop greeting
  return { session, socket };
}

test("slow turn gets an ack before the answer; fast turn does not", async () => {
  const env = { AI: { run: async () => {
    await sleep(950);
    return { response: { labels: ["FAQ_shipping"] } };
  } } };
  const { session, socket } = await relaySession(env);
  await handleVoiceEvent(
    { type: "prompt", last: true,
      voicePrompt: "Could my kid across the country get a box from you?" },
    session, socket, null);
  assert.equal(socket.sent[0].token, TURN_ACK);
  assert.equal(socket.sent.length, 2);
  assert.notEqual(socket.sent[1].token, TURN_ACK);
});

test("interrupt invites the caller to continue, unless they already do", async () => {
  const quiet = await relaySession();
  const speaking = await relaySession();
  await handleVoiceEvent({ type: "interrupt" }, quiet.session, quiet.socket, null);
  await handleVoiceEvent({ type: "interrupt" }, speaking.session, speaking.socket, null);
  // Partial transcript = caller is talking; the ack must be dropped.
  await handleVoiceEvent(
    { type: "prompt", last: false, voicePrompt: "wait" },
    speaking.session, speaking.socket, null);
  await sleep(1700);
  assert.deepEqual(quiet.socket.sent.map(m => m.token), [INTERRUPT_ACK]);
  assert.equal(speaking.socket.sent.length, 0);
});

test("classifier call is capped at 2500ms", async () => {
  assert.equal(CLASSIFIER_TIMEOUT_MS, 2500);
  let seen;
  const ai = { name: "test", generate: async options => {
    seen = options;
    return '["FAQ_shipping"]';
  } };
  await interpretTasks(
    "Could my kid across the country get a box from you?",
    "offline", "test", {}, undefined, ai);
  assert.equal(seen.timeoutMs, 2500);
});

test("classifier failure skips the repair model call", async () => {
  const calls = [];
  const env = { AI: { run: async () => {
    calls.push(1);
    return { response: { labels: ["FAKE"] } };
  } } };
  const result = await runStructuredAgent(
    "Could my kid across the country get a box from you?",
    { env, now: new Date("2026-12-22T14:00:00-05:00") });
  assert.equal(result.source, "UNAVAILABLE");
  assert.equal(calls.length, 1); // classifier only, no repair pass
  assert.ok(result.response);

  const conversation = createConversation();
  const reply = await repairTurn("um", conversation, {
    classifierFailed: true,
    ai: { generate: async () => { throw new Error("must not be called"); } },
  });
  assert.match(reply, /say it another way/);
  assert.equal(conversation.repair, undefined); // not counted as an attempt
});

test("transfer copy normalization handles old and new phrasings", () => {
  assert.equal(applyTransferCopy("I'll try connecting you now.", CONNECTING),
    CONNECTING);
  assert.equal(applyTransferCopy(CONNECTING, CONNECTING), CONNECTING);
  assert.equal(
    applyTransferCopy("I can't transfer this call right now.", CONNECTING),
    CONNECTING);
  assert.equal(
    applyTransferCopy("I'll try connecting you now.", "closed line"),
    "closed line");
  assert.equal(applyTransferCopy("Something else.", CONNECTING), CONNECTING);
  assert.equal(
    applyTransferCopy("Something else.", "can't", { fallbackToTarget: false }),
    "Something else.");
});

// Gather (TwiML) path, driven through a saved job result.
function gatherDb(turn) {
  const state = {
    conversation: { ...createConversation(), callId: "CA1" },
    hops: 0, job: "job-1", polls: 0,
  };
  const rows = {
    gather: { payload: JSON.stringify(state) },
    "gather-result": { payload: JSON.stringify(turn) },
  };
  return {
    prepare: () => ({
      bind: (...args) => ({
        first: async () => rows[args[1]] ?? null,
        run: async () => {},
      }),
    }),
  };
}

async function gatherTurn(turn, { options = {}, businessNow }) {
  const data = new FormData();
  data.set("CallSid", "CA1");
  const response = await handleGather({
    options, db: gatherDb(turn), data, key: "step-1",
    businessNow, endpoint: "https://example.com/voice",
  });
  return response.text();
}

const OPEN = new Date("2026-12-28T14:00:00-05:00");
const CLOSED = new Date("2026-12-28T20:00:00-05:00");
const baseTurn = { conversation: createConversation(), text: "", end: false };

test("gather speaks with Matthew-Neural and the new connecting line", async () => {
  const twiml = await gatherTurn(
    { ...baseTurn, directTransfer: true, text: "I'll try connecting you now." },
    { options: { transfer: "+13015550100" }, businessNow: OPEN });
  assert.match(twiml, /voice="Polly\.Matthew-Neural"/);
  assert.doesNotMatch(twiml, /Joanna/);
  assert.match(twiml, /Sure thing — connecting you to the shop now, one moment\./);
  assert.match(twiml, /<Dial /);
});

test("gather closed-hours transfer line drops Eastern", async () => {
  const twiml = await gatherTurn(
    { ...baseTurn, transfer: true, text: CONNECTING },
    { options: { transfer: "+13015550100" }, businessNow: CLOSED });
  assert.match(twiml, /closed right now/);
  assert.match(twiml, /10 AM to 8 PM/);
  assert.doesNotMatch(twiml, /Eastern/);
  assert.doesNotMatch(twiml, /<Dial /);
});

test("gather rewrites old connecting copy when transfer is unavailable", async () => {
  const twiml = await gatherTurn(
    { ...baseTurn, transfer: true, text: "I'll try connecting you now." },
    { options: {}, businessNow: OPEN });
  assert.match(twiml, /can't transfer this call right now/);
  assert.doesNotMatch(twiml, /connecting you now/);
});

test("overlapping speech keeps the interrupted caller turn without an undelivered reply",async()=>{
  const started=Promise.withResolvers();
  const gate=Promise.withResolvers();
  const {session,socket}=await relaySession({AI:{run:async()=>{
    started.resolve();
    return gate.promise;
  }}});
  const say=voicePrompt=>handleVoiceEvent({type:"prompt",last:true,voicePrompt},session,socket,null);
  const first=say("Could my kid across the country get a box from you?");
  await started.promise;
  await say("What time do you close today?");
  gate.resolve({response:{labels:["FAQ_shipping"]}});
  await first;
  const history=session.conversation.history;
  assert.equal(history.length,2);
  assert.match(history[0].customer,/across the country/);
  assert.equal(history[0].assistant,null);
  assert.equal(history[1].assistant,socket.sent.at(-1).token);
});

test("hybrid relay reads corrected quantities twice after an hours detour",async()=>{
  const plans=[[14,7],[14,21]];
  const {session,socket}=await relaySession({RELAY_AGENT:"hybrid",AI_PROVIDER:"cloudflare",AI:{
    async run(){
      const counts=plans.shift();
      return {response:{labels:counts.map((quantity,i)=>({intent:"CHECK_INVENTORY",
        flavor:i?"Peanut Butter":"Chocolate Chip",quantity,day:"",dollarAmount:0}))}};
    }
  }});
  session.simulationTime=new Date("2026-12-22T14:00:00-05:00");
  async function say(voicePrompt){
    await handleVoiceEvent({type:"prompt",last:true,voicePrompt},session,socket,null);
    return socket.sent.at(-1).token;
  }
  await say("Check 14 chocolate chip and seven peanut butter");
  await say("Actually make the second one 21");
  await say("What time do you close?");
  for(const prompt of ["Read my order back","Can you repeat that?"]){
    assert.match(await say(prompt),/14 Chocolate Chip and 21 Peanut Butter/);
  }
  assert.equal(plans.length,0);
  assert.equal(session.conversation.history.length,5);
});

test("Dec 29 Relay call retains both amounts when Workers AI is out of quota",async()=>{
  let calls=0;
  const {session,socket}=await relaySession({RELAY_AGENT:"hybrid",AI_PROVIDER:"cloudflare",AI:{
    async run(){calls++;throw Error("4006: daily free allocation of 10,000 neurons");}
  }});
  session.simulationTime=new Date("2026-12-29T08:56:22-05:00");
  const utterances=["Hey.","I want for 14 sanded noodles.","7","14 snuggie doodles, 7 pecan,","14 snickerdoodles.","14 snickerdoodles."];
  const replies=[];
  for(const voicePrompt of utterances){
    await handleVoiceEvent({type:"prompt",last:true,voicePrompt},session,socket,null);
    replies.push(socket.sent.at(-1).token);
  }
  assert.match(replies[1],/14/);
  assert.match(replies[2],/14.*7/);
  assert.match(replies[3],/14/);
  for(const reply of replies.slice(4)){
    assert.match(reply,/14 Snickerdoodles/i);
    assert.match(reply,/7.*pecan/i);
    assert.doesNotMatch(reply,/reserved|in stock|available/i);
  }
  assert.equal(calls,1);
  assert.equal(session.pendingRequestId??null,null);
  await handleVoiceEvent({type:"prompt",last:true,voicePrompt:"Chocolate chip with pecan"},session,socket,null);
  assert.deepEqual(session.conversation.draft.map(t=>[t.quantity,t.flavor]),[[14,"Snickerdoodles"],[7,"Chocolate Chip with Pecan"]]);
});

test("Relay passes menu hints to speech recognition",()=>{
  const xml=buildConversationRelayTwiml({PUBLIC_BASE_URL:"https://example.com"});
  const hints=xml.match(/<ConversationRelay [^>]*hints="([^"]+)"/)[1].split(",");
  for(const name of ["Iverson Cookies","Snickerdoodles","Chocolate Chip with Pecan","Peanut Butter"]){
    assert.ok(hints.includes(name));
  }
});

test("stock recovery uses menu names without a model and keeps unrelated numbers out",async()=>{
  let calls=0;
  const env={AI_PROVIDER:"cloudflare",AI:{async run(){calls++;throw Error("temporary outage");}}};
  const now=new Date("2026-12-29T14:00:00-05:00");
  const ask=(message,conversation=createConversation())=>runStructuredAgent(message,{conversation,env,now});
  const exact=await ask("21 butter crunch.");
  assert.equal(exact.detected.intents[0].flavor,"Butter Crunch");
  assert.equal(exact.detected.intents[0].quantity,21);
  assert.equal(calls,0);
  const c=createConversation();
  for(const text of ["15 minutes","7","8 pm","12 Main Street"]){
    const result=await ask(text,c);
    assert.equal(c.pendingSpeech,undefined);
    assert.ok(!result.executed.results.some(r=>r.type==="CHECK_STOCK"));
  }
  await ask("I need 9 unknowns",c);
  assert.equal(c.pendingSpeech[0].quantity,9);
  await ask("start over",c);
  assert.equal(c.pendingSpeech,undefined);
  assert.ok(!c.aiQuotaExceeded);
});

test("tool-mode relay checks a named product, preserves the next request and asks before texting",async()=>{
  const plans=[[{tool:"searchMenu",query:"cookie cakes"}],[{tool:"offerMenu"}]];
  const {session,socket}=await relaySession({RELAY_AGENT:"tools",LIVE_AI_PROVIDER:"cloudflare",PICKUP_MODE:"website",LOCAL_DEMO:"true",
    AI:{async run(){return {response:{labels:plans.shift()}};}}});
  async function say(voicePrompt){
    await handleVoiceEvent({type:"prompt",last:true,voicePrompt},session,socket,null);
    return socket.sent.at(-1).token;
  }
  assert.match(await say("Do you carry cookie cakes?"),/can't confirm.*cookie cakes/i);
  assert.match(await say("Can I see a menu?"),/text.*menu/i);
  assert.match(await say("No"),/won't text/i);
  assert.equal(plans.length,0);
});

test("custom order replies hand off immediately without model inference",async()=>{
  for(const voicePrompt of ["Yes, I do.","Yeah","I'm calling about a custom order","Can I place a custom cookie order?"]){
    let calls=0;
    const {session,socket}=await relaySession({AGENT_PHONE_NUMBER:"+12025550199",RELAY_AGENT:"tools",AI:{run:async()=>{calls++;throw Error("unexpected")}}});
    session.simulationTime=new Date("2026-12-22T14:00:00-05:00");
    await handleVoiceEvent({type:"prompt",last:true,voicePrompt},session,socket,null);
    assert.equal(calls,0);
    assert.equal(socket.sent.at(-1).type,"end");
    assert.match(socket.sent.at(-1).handoffData,/live_agent/);
  }
});

test("custom order greeting does not hijack unrelated answers",()=>{
  const c={opening:"Do you have a custom order?",history:[]};
  for(const text of ["No, I don't have a custom order","Yes, are you open?","Can I pick up my order?","No thanks"]) {
    assert.equal(customOrderHandoff(text,c),false);
  }
  assert.equal(customOrderHandoff("Yes",{...c,history:[{}]}),false);
  assert.equal(customOrderHandoff("Yes",{...c,offer:{kind:"website"}}),false);
});
