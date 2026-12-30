const HISTORY_CHARS = 16000;

export function createConversation() {
  return {
    history: [],
    activeTasks: [],
    completedTasks: [],
    referenceTasks: [],
    pendingQuestion: null,
    state: "GREETING",
    pendingClarifications: [],
    inventoryRequests: [],
    lastResponse: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pickup: {
        awaitingArrivalTime: false,
        arrivalMinutes: null,
        arrivalStatus: null,
        reservationPolicyExplained: false,
        closingWarningGiven: false
    },
    focus: null,
  };
}

export function updateConversation(conversation, result) {
  conversation.history.push({
    customer: result.message,
    assistant: result.response,
    timestamp: Date.now(),
  });

  trimHistory(conversation);

  const { clarifications, inventoryRequests } =
    result.routed;

  const hasInventoryIntent = result.detected.intents.some(
    item => item.intent === "CHECK_INVENTORY"
  );

  if (hasInventoryIntent) {
    conversation.pendingClarifications = clarifications;
    conversation.inventoryRequests = inventoryRequests;
  }

  conversation.lastResponse = result.response;
  conversation.updatedAt = Date.now();

  return conversation;
}

export function formatConversationHistory(conversation) {
  if (!conversation.history.length) {
    return "";
  }

  return conversation.history
    .map(entry => {
      return [
        `Customer: ${entry.customer}`,
        `Cookie: ${entry.assistant ?? ""}`,
      ].join("\n");
    })
    .join("\n\n");
}
// Bound the session by text size instead of dropping ordinary calls after six turns.
// The task ledger preserves resolved details when older verbatim turns age out.
function windowStart(history, budget) {
  let i=history.length;
  while (i>0) {
    const turn=history[i-1];
    budget-=(turn.customer?.length ?? 0)+(turn.assistant?.length ?? 0)+32;
    if (budget<0 && i<history.length) break;
    i--;
  }
  return i;
}

export function trimHistory(c) {
  const start=windowStart(c.history,HISTORY_CHARS);
  if (start) {
    c.omittedTurns=(c.omittedTurns ?? 0)+start;
    c.history.splice(0,start);
  }
}

export function memoryContext(c,budget=HISTORY_CHARS) {
  const history=c.history ?? [];
  const start=windowStart(history,budget);
  return {
    state:c.state ?? "GREETING",
    opening:c.opening,
    subject:c.subject,
    orderChannel:c.orderChannel,
    arrivalStatus:c.pickup?.arrivalStatus,
    offerKind:c.offer?.kind,
    active:c.activeTasks ?? [],
    completed:c.completedTasks ?? [],
    pendingQuestion:c.pendingQuestion ?? null,
    arrivalMinutes:c.pickup?.arrivalMinutes ?? null,
    omittedTurns:(c.omittedTurns ?? 0)+start,
    recent:history.slice(start).map(({customer,assistant})=>({customer,assistant}))
  };
}

function complete(c,items) {
  c.completedTasks=[...(c.completedTasks ?? []),...items].slice(-32);
}

function updateState(c,question,waiting=false) {
  const type = c.offer ? "OFFER" : c.pickup?.awaitingArrivalTime ? "ARRIVAL_TIME" :
    c.flavorSuggestion ? "CONFIRM_FLAVOR" : c.pendingCheckout ? "CHECKOUT" : c.awaitingOrderChannel ? "ORDER_CHANNEL" :
    question?.type ?? (c.awaitingFullMenu ? "FULL_MENU" : null);
  const text = question?.type === type && question?.text ? question.text : c.lastResponse;
  c.pendingQuestion = type ? {type,flavor:question?.flavor,text} : null;
  c.state=waiting ? "AWAITING_STAFF" : type ? "AWAITING_REPLY" :
    c.activeTasks.length ? "PROCESSING" : "RESOLVED";
}

export function rememberTurn(c,message,response,result,timestamp,priorTasks=[]) {
  c.history.push({customer:message,assistant:response,timestamp});
  trimHistory(c);
  c.updatedAt=timestamp;
  c.lastResponse=response;
  const results=result.executed?.results ?? [];
  const detected=result.detected?.intents ?? [];
  const tasks=detected.filter(i=>["CHECK_INVENTORY","PRICING","BUSINESS_HOURS"].includes(i.intent));
  if (results.some(r=>r.endCall)) {
    c.state="ENDED";
    c.pendingQuestion=null;
    c.activeTasks=[];
    c.referenceTasks=[];
    return;
  }
  const interruptedQuestion=c.pendingQuestion;
  const preserveStock = ["ASK_QUANTITY","ASK_FLAVOR"].includes(interruptedQuestion?.type) &&
    !tasks.some(t=>t.intent==="CHECK_INVENTORY") && !result.detected?.clarification;
  if (tasks.length) c.referenceTasks=tasks;
  if (result.detected?.clarification) c.referenceTasks=[];
  if (result.responseSource==="HOURS") {
    c.referenceTasks=[{intent:"BUSINESS_HOURS",day:result.hoursDay}];
    complete(c,c.referenceTasks);
  }
  if (result.responseSource==="MENU" || results.some(r=>r.type==="GET_MENU" && r.success)) {
    complete(c,[{intent:"MENU"}]);
  }
  if (result.detected?.knowledge?.length) {
    complete(c,result.detected.knowledge.filter(intent=>intent!=="UNCONFIRMED").map(intent=>({intent})));
  }
  const cancelled=/^(cancel|start over|never ?mind|forget it)[.! ]*$/i.test(message);
  if (cancelled || detected.some(t=>t.intent==="MENU")) c.referenceTasks=[];
  const stock=results.find(r=>r.type==="CHECK_STOCK");
  const prices=results.filter(r=>r.type==="GET_PRICING");
  const hours=results.filter(r=>r.type==="GET_HOURS");
  const done=[], active=[];
  for(const task of tasks) {
    const r=task.intent==="PRICING" ? prices.shift() : task.intent==="BUSINESS_HOURS" ? hours.shift() : stock;
    if (r?.success && !r.data?.requiresEmployee && !r.requestId) {
      if(task.intent==="PRICING") done.push({...task,quantity:r.data.quantity,dollarAmount:r.data.price});
      else if(task.intent==="BUSINESS_HOURS") done.push({...task,day:r.data.day,date:r.data.date});
      else done.push(task);
    } else active.push(task);
  }
  complete(c,done);
  if (tasks.length) c.activeTasks=active;
  if (preserveStock) {
    c.activeTasks=[...priorTasks.filter(t=>t.intent==="CHECK_INVENTORY"),...(c.activeTasks ?? []).filter(t=>t.intent!=="CHECK_INVENTORY")];
  }
  if (cancelled) c.activeTasks=[];
  c.activeTasks ??= [];
  const clarification=result.executed?.clarifications?.[0];
  const question=result.responseSource==="REPAIR" ? {type:"CLARIFY_REQUEST"} :
    clarification ?? (c.activeTasks.length && (preserveStock || !tasks.length) ? interruptedQuestion : null);
  updateState(c,question,Boolean(stock?.requestId));
}

// Delivery can rewrite a transfer or suppress a repeated phrase after generation.
export function rememberSpoken(c,text) {
  const original=c.history?.at(-1)?.assistant;
  c.lastResponse=text;
  const turn=c.history?.at(-1);
  if (turn) turn.assistant=text;
  if (c.pendingQuestion && c.pendingQuestion.text===original) c.pendingQuestion.text=text;
}

export function recordStaffReply(c,text,confirmed) {
  c.subject=null;
  const items=(c.activeTasks ?? []).filter(t=>t.intent==="CHECK_INVENTORY");
  if (confirmed) complete(c,items);
  c.activeTasks=(c.activeTasks ?? []).filter(t=>t.intent!=="CHECK_INVENTORY");
  c.updatedAt=Date.now();
  c.history.push({customer:null,assistant:text,timestamp:c.updatedAt});
  trimHistory(c);
  c.lastResponse=text;
  updateState(c,null);
}
