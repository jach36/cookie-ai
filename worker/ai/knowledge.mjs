import handbook from "../business/knowledge.json" with { type: "json" };

const normalize = text => text.toLowerCase().replace(/\bm\s*&\s*m\b/g,"m and m").replaceAll("\u2019", "'").replace(/[^a-z0-9']+/g, " ").trim();
const facts = handbook.facts.map(fact => ({ ...fact, label: "FAQ_" + fact.id }));
export const knowledgeLabels = facts.map(fact => fact.label);
export const knowledgePrompt = facts.map(fact => fact.label + ": " + fact.answer).join("\n");

export function lookupKnowledge(label) {
  return facts.find(fact => fact.label === label)?.answer;
}

const safety = /\b(allerg\w*|ingredients?|cross contact|cross contamination|gluten|vegan|dairy|nut free|peanut free|kosher|halal|safe to eat)\b/;
const unknown = /\b(parking|park my car|refrigerat\w*|freez\w*|shelf life|stay fresh|delivery fee|wheelchair|restrooms?)\b/;
const operations = /\b(hours?|close[sd]?|closing|open|stock|left|available|hold|reserve|balance|transfer|speak to|flavors?|menu)\b/;

export function matchKnowledge(message) {
  const text = " " + normalize(message) + " ";
  if (safety.test(text)) return "SAFETY";
  if (unknown.test(text)) return "UNCONFIRMED";
  if (/\bplatters?\b/.test(text)) {
    // Existence gets the short answer; price/notice/size detail is
    // only spoken when the caller actually asks for it.
    if (/\b(notice|how far ahead|lead time|when should i order)\b/.test(text)) {
      return "FAQ_parties_notice";
    }
    if (/\b(ship|shipping|shipped|delivered)\b/.test(text) &&
        /\b(how much|price|cost)\b/.test(text)) return "FAQ_parties_shipping_price";
    if (/\b(how much|price|prices|cost)\b/.test(text)) return "FAQ_parties_price";
    if (/\b(sizes?|how many|how big)\b/.test(text)) return "FAQ_parties_sizes";
    return "FAQ_parties";
  }
  const matches = facts.flatMap(fact => fact.topics
    .filter(term => text.includes(" " + normalize(term) + " "))
    .map(term => ({ label: fact.label, length: term.length })));
  const best = matches.sort((a, b) => b.length - a.length)[0];
  if (!best) return null;
  if (operations.test(text) && !["history","holiday"].includes(best.label.slice(4))) return null;
  return best.label;
}

export function followupFact(label) {
  const fact=facts.find(item=>item.label===label);
  if (!fact) return null;
  const next=fact.followup ? "FAQ_"+fact.followup.id : label+"_detail";
  return knowledgeLabels.includes(next) ? {...fact.followup,label:next} : null;
}

export function knowledgeReply(labels,message="") {
  const unique = [...new Set(labels)];
  // A detail answer already covers its short base answer; speaking
  // both would list the same ground twice.
  const detailFamilies = new Set(unique
    .filter(label => /_(?:detail|price|notice|sizes|shipping_price)$/.test(label))
    .map(label => label.replace(/_(?:detail|price|notice|sizes|shipping_price)$/, "")));
  return unique
    .filter(label => detailFamilies.has(label) === false ||
      /_(?:detail|price|notice|sizes|shipping_price)$/.test(label))
    .map(label => {
    if (label === "SAFETY") return "Several cookies contain nuts. I can't verify ingredients or cross-contact. Please check with the bakery staff before eating any cookies.";
    const products=facts.find(f=>f.label===label)?.products;
    if(products){
      const mentioned=Object.entries(products).filter(([key])=>normalize(message).includes(key));
      if(mentioned.length===1) return mentioned[0][1]+" are listed on the website. I can't confirm today's stock.";
    }
    return lookupKnowledge(label) ?? "I don't have confirmed information on that. I'd check with the bakery team.";
  }).join(" ");
}
