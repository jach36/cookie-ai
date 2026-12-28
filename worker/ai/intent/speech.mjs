import { MENU } from "../../business/menu.mjs";

export const speechHints = [...MENU, ...MENU.map(name => name + " cookies")].join(",");
const compact = value => value.toLowerCase().replace(/\s/g, "").replace(/s$/, "");
const sounds = value => value.replace(/ck|qu|c/g,"k").replace(/ph/g,"f").replace(/[aeiou]+/g,"a").replace(/(.)\1+/g,"$1");
const entries = MENU.map(name => ({name, key:compact(name)})).sort((a,b)=>b.key.length-a.key.length);

// Exact matches tolerate speech recognition splitting or merging words.
const patterns = entries.map(({name,key}) => [name, new RegExp("\\b" + [...key].join("\\s*") + "s?\\b","gi")]);
export function normalizeSpeech(text) {
  for (const [name,pattern] of patterns) text = text.replace(pattern,name);
  return text;
}

function near(a,b) {
  if (a.length >= 10 && sounds(a).replace(/a/g,"") === sounds(b).replace(/a/g,"")) return true;
  if (a === b || sounds(a) === sounds(b)) return true;
  if (Math.abs(a.length-b.length)>1) return false;
  if (a.length < b.length) return near(b,a);
  let i=0;
  while (i<b.length && a[i]===b[i]) i++;
  return a.slice(i+1) === b.slice(i+Number(a.length===b.length));
}

export function stockSpeech(text) {
  const plain = text.toLowerCase().replace(/[.!?,]/g,"").trim();
  if (!/\b(?:want|need|have|got|any|available|left|stock|looking for|i'd like|are there)\b/.test(plain)) return null;
  // Leave unrecognized qualifiers and additional clauses to the full interpreter.
  const filler = /^(?:no|sorry|i|i'd|like|to|want|need|have|got|do|you|are|there|any|some|check|please|see|if|still|left|looking|for|just|about|the|of|can|could|get|me|\d+)$/;
  const words = plain.replace(/(?:\s+(?:cookies?|left|available|please|in stock|today|right now))+$/,"").split(/\s+/);
  for (let size=Math.min(6,words.length);size>0;size--) {
    const part = compact(words.slice(-size).join(""));
    if (part.length<6 || !/^[a-z]+$/.test(part)) continue;
    if (!words.slice(0,-size).every(word=>filler.test(word))) continue;
    const exact = entries.find(e=>e.key===part);
    if (exact) return {name:exact.name, exact:true};
    // Only propose a partial sound match when it uniquely identifies a base flavor.
    const matches = entries.filter(({name,key}) => near(part,key) ||
      (!name.includes(" with ") && part.length>=7 && near(part,key.slice(0,part.length))));
    if (matches.length===1) return {name:matches[0].name, exact:false};
  }
  return null;
}
