import {detectIntent} from "./intent/intent.mjs";
import {normalizeFlavor} from "../business/normalize.mjs";

// Ordered labels, including repeats. Optional fields check extraction too.
const cases = [
  ["Could you put me through to somebody?", "TRANSFER"],
  ["What is left on my gift card?", "REWARDS_BALANCE"],
  ["Are there any peanut butter cookies remaining?", "CHECK_INVENTORY", {flavor:"Peanut Butter"}],
  ["Can you set a box aside until lunch?", "RESERVATION"],
  ["How late can I come by tonight?", "BUSINESS_HOURS"],
  ["What varieties can I choose from?", "MENU"],
  ["How many do I get for fifteen dollars?", "PRICING", {dollarAmount:15}],
  ["Can you make me laugh?", "GENERAL"],
  ["That's everything, bye now", "GOODBYE"],
  ["um the uh", "UNKNOWN"],
  ["Do you have sugar cookies and chocolate chip?", "CHECK_INVENTORY CHECK_INVENTORY"],
  ["Is this a recording?", "GENERAL"],
  ["Could you connect me to the bakery staff?", "TRANSFER"],
  ["What's the price for a dozen?", "PRICING", {quantity:12}],
  ["Any snickerdoodles left in the case?", "CHECK_INVENTORY", {flavor:"Snickerdoodles"}],
  ["What are your Saturday hours?", "BUSINESS_HOURS", {day:"Saturday"}],
  ["Tell me something funny about baking", "GENERAL"],
  ["Could you list the flavors for me?", "MENU"],
  ["Please don't transfer me", "GENERAL"],
  ["Do you have 3 butter crunch cookies left?", "CHECK_INVENTORY", {quantity:3,flavor:"Butter Crunch"}],
  ["How many reward points do I have?", "REWARDS_BALANCE"],
  ["When do you open and what flavors do you sell?", "BUSINESS_HOURS MENU"],
  ["Let me talk to a human please", "TRANSFER"],
  ["What is the cost of a small box?", "PRICING"],
  ["Please hold seven for me", "RESERVATION"],
  ["I'm all set thanks bye", "GOODBYE"],
  ["Are you still serving customers?", "BUSINESS_HOURS"],
  ["Is there enough for 12 oatmeal raisin cookies?", "CHECK_INVENTORY",{quantity:12,flavor:"Oatmeal Raisin"}],
  ["You're really helpful", "GENERAL"],
  ["How many chocolate chip cookies are left and how late are you open?", "CHECK_INVENTORY BUSINESS_HOURS"],
  ["Is the manager's favorite cookie chocolate chip?", "GENERAL"],
  ["What time do you shut on Friday?", "BUSINESS_HOURS",{day:"Friday"}],
  ["Read me your menu please", "MENU"],
  ["Is there money left on my gift certificate?", "REWARDS_BALANCE"],
  ["Can I get someone on the line?", "TRANSFER"],
  ["What would 21 cookies cost?", "PRICING",{quantity:21}],
  ["Got any double fudge today?", "CHECK_INVENTORY",{flavor:"Double Fudge"}],
  ["Can you reserve a bag till I get there?", "RESERVATION"],
  ["Have a nice evening goodbye", "GOODBYE"],
  ["When do you close and can I speak to someone?", "BUSINESS_HOURS TRANSFER"],
  ["What's the weather like outside?", "GENERAL"],
  ["What time can I pick up cookies tomorrow?", "BUSINESS_HOURS"],
  ["I need 4 sugar cookies", "CHECK_INVENTORY",{quantity:4,flavor:"Snickerdoodles"}],
  ["How much is a bag of regular cookies?", "PRICING"],
  ["Which kinds of cookies do you make?", "MENU"],
  ["Is there a person I can speak with?", "TRANSFER"],
  ["the um that the", "UNKNOWN"],
  ["I don't need a person, just tell me when you close", "BUSINESS_HOURS"],
  ["What do you charge and do you have any peanut butter left?", "PRICING CHECK_INVENTORY"],
  ["What team do you root for?", "GENERAL"],
];

const times = [];
const checked = cases.filter(c => c[2]).length;
let correct = 0, fields = 0, falseTransfers = 0, errors = 0;
for (const [message, expected, slots] of cases) {
  const start = performance.now();
  try {
    const {intents} = await detectIntent(message);
    times.push(performance.now()-start);
    const labels = intents.map(i => i.intent).join(" ");
    if (labels === expected) correct++;
    if (labels.includes("TRANSFER") && !expected.includes("TRANSFER")) falseTransfers++;
    const matched = !slots || (labels === expected && Object.entries(slots).every(([k,v]) =>
      (k === "flavor" ? normalizeFlavor(intents[0][k]) : intents[0][k]) === v));
    if (slots && matched) fields++;
    if (labels !== expected || !matched) console.log("Miss:",message,expected,"=>",labels,slots ? JSON.stringify(intents) : "");
  } catch (e) {errors++;console.log("Error:",message,e.message)}
}
times.sort((a,b)=>a-b);
console.log({cases:cases.length,correct,fields,checked,falseTransfers,errors,medianMs:Number(times[Math.floor(times.length/2)]?.toFixed(2)), p95Ms:Math.round(times[Math.ceil(times.length*.95)-1])});
if(errors)process.exitCode=1;
