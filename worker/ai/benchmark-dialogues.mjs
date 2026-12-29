import { cases,parse } from "./benchmark-cases.mjs";

// Convert the 20 seeded tasks into real opening requests. For the other
// 80 prompts, append a scripted second turn shared by both engines.
const openings=[
  "Do you have any oatmeal raisin?", "Do you have ten cookies left?", "What time do you close?",
  "Can you check for seven peanut butter cookies?", "Do you have double fudge?",
  "Any chocolate chip or sugar cookies left?", "Can you check for nine cookies?",
  "Do you have six butter crunch cookies?", "How many cookies do I get for ten dollars?", "Are you open?",
  "Do you have five chocolate chip cookies?", "Do you have twelve oatmeal raisin?",
  "Do you have six peanut butter cookies?", "Can you check for nine double fudge cookies?",
  "I need four chocolate chip and two sugar cookies.", "Any three butter crunch left?",
  "I need seven sugar cookies.", "Can you check for twelve sugar cookies?",
  "How many cookies for five dollars?", "Do you have ten snickerdoodles and seven oatmeal raisin cookies?"
];
const next=`H:Sunday|What about Sunday?
P:$20|And for twenty dollars?
S:s:7|Actually make that seven.
S:c|Are there any chocolate chip left?
P:$25|What about $25?
S:c:14|Fourteen please.
H:Friday|And on Friday?
S:p:12|Double it.
H|Before that, when do you close?
P:14|How much would fourteen cookies cost?`.split("\n");
const stock=`S:o:18|Double it.
S:f:7|Seven please.
S:b:8|Double that.
S:p:14|Fourteen please.
S:s:6|Half that.
S:c:7|Actually make it seven.
S:o:14,S:p:14|Actually fourteen of each.
S:s:7|I'd like seven.
S:f:6|Make that six instead.
S:c:8,S:s:7|Change the second one to seven.`.split("\n");
function followup({id,category}) {
  if(category==="Slang")return next[id-1];
  if(category==="Hours")return id===12?"H:Monday|And Monday?":"H:Sunday|And on Sunday?";
  if(category==="Pricing")return id===26?"P:s:14|And what would fourteen of those cost?":
    id===29?"P:c:21|What about twenty one of those?":"P:$20|And for twenty bucks?";
  if(category==="Inventory")return stock[id-31];
  if(category==="Ambiguous")return ["S:c:7|I mean are seven chocolate chip cookies available?",
    "S:s:7|Sugar please.","S:p:14|Fourteen please.","P:$10|How many cookies can I get for ten dollars?",
    "S:c:7|Seven chocolate chip please.","H|What time are you open?",
    "S:f:14|Check for fourteen please.","M|Which flavors do you sell?",
    "S:o:12|The oatmeal raisin ones.","H:Saturday|Are you open Saturday?"][id-71];
  return ["P:$20|How many cookies for twenty dollars?", "H:Sunday|Are you open Sunday?",
    "S:c:7|Do you have seven chocolate chip cookies?", "M|What flavors do you have?",
    "H|When do you close today?"][id%5];
}
export const dialogues=cases.map(c=>{
  const original={message:c.message,expected:c.expected};
  if(c.activeTasks.length) return [{message:openings[c.id-41],expected:c.activeTasks},original];
  const [code,message]=followup(c).split("|");
  return [original,{message,expected:parse(code)}];
});
