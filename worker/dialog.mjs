import { ASSIST, emptySpeech } from "./ai/conversation/recovery.mjs";
export function turn(raw,previous={},demo=false){
const fields={},$=name=>fields[name]??={},state={},connected=true
let pending=previous.pending||[],countAsked=previous.countAsked||false
let fl='',amount=0,reply='',asking=false,question=null
function respond(t){reply=t}
function stopCall(){}
function read(){reply=previous.reply||'What can I check?'}
function sync(){question={flavor:fields.flavor.value,qty:requested,dollars:lastWorth}}
const menu=['Snickerdoodles','Chocolate chip cookies','Oatmeal raisin cookies','Butter crunch cookies','Peanut butter cookies','Chocolate chip cookies with pecan','Double fudge cookies','Chocolate chip cookies with walnut','Snickerdoodles with pecan','Macadamia white chocolate cookies','Almond butter crunch cookies with pecan']
let lastFlavor='',lastAmount=0,ambiguous=false
function resetContext(){pending=[];countAsked=false;offered=confirmTransfer=false;worth=lastWorth=0;fl='';amount=0;lastFlavor='';lastAmount=0;ambiguous=false}
let offered=false,confirmTransfer=false,requested=0,worth=0,lastWorth=0
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const regular='Regular hours are 10 AM to 8 PM Monday through Saturday, and noon to 6 PM Sunday, Eastern time.'
function eastern(now=new Date()){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,Number(p.value)]))
 return {date:new Date(Date.UTC(parts.year,parts.month-1,parts.day)),minutes:parts.hour*60+parts.minute}
}
function schedule(date,minutes){
 const sun=date.getUTCDay()===0,start=sun?720:600,end=sun?1080:1200
 const holiday={'2026-12-24':'Christmas Eve','2026-12-25':'Christmas Day'}[date.toISOString().slice(0,10)]
 const opens=sun?'noon':'10 AM',closes=sun?'6 PM':'8 PM'
 const blocked=holiday?holiday+' hours haven’t been confirmed. Please check with the bakery before traveling.':minutes<start?'We’re not open yet. We open at '+opens+' Eastern today.':minutes>=end?'We’re closed for today.':''
 return {holiday,opens,closes,blocked,left:end-minutes,when:'at '+closes+' Eastern'}
}
function clockInfo(){
 const {date,minutes}=eastern()
 if($('preview').checked)return {...schedule(new Date('2026-12-22T12:00Z'),1185),when:'in 15 minutes'}
 if($('daytest').checked)return schedule(new Date('2026-12-22T12:00Z'),780)
 return schedule(date,minutes)
}
function hoursAnswer(t){
 const {date}=eastern()
 const day=weekdays.findIndex(d=>t.includes(d.toLowerCase()))
 let label=''
 if(/christmas|dec(?:ember)? (?:24|25)/.test(t)){
 const eve=/eve|24/.test(t)
 return (eve?'Christmas Eve':'Christmas Day')+' hours haven’t been confirmed. Please check with the bakery before traveling.'
 }
 if(/tomorrow/.test(t)){date.setUTCDate(date.getUTCDate()+1);label='Tomorrow'}
 else if(day>=0){date.setUTCDate(date.getUTCDate()+(day-date.getUTCDay()+7)%7);label=weekdays[day]}
 if(label){
 const c=schedule(date,780)
 return c.holiday?c.blocked:label+' we’re scheduled to open at '+c.opens+' and close at '+c.closes+' Eastern.'
 }
 const c=clockInfo()
 if(/hours|schedule/.test(t)&&!/today|now/.test(t))return regular+(c.holiday?' '+c.blocked:'')
 if(c.holiday)return c.blocked
 if(/what time.*clos|when.*clos|how late|closing time/.test(t)&&!/open/.test(t))return c.left<=0?'We’re closed for today.':'We close '+c.when+'.'+(c.left<=30?' Please arrive soon.':'')
 if(/what time.*open|when.*open/.test(t))return 'We open at '+c.opens+' Eastern today.'
 if(/what time|when|hours|how late/.test(t))return (c.blocked?c.blocked+' ':'')+'Today’s hours are '+c.opens+' to '+c.closes+' Eastern.'+(!c.blocked&&c.left<=30?' Please arrive soon.':'')
 return c.blocked||(c.left<=30?'We’re open, but we close '+c.when+'. Please arrive soon.':'We’re open now. Today’s hours are '+c.opens+' to '+c.closes+' Eastern.')
}
$('preview').onchange=()=>{$('daytest').checked=false}
$('daytest').onchange=()=>{$('preview').checked=false}
function timing(status){
 const c=clockInfo()
 if(c.blocked)return ' '+c.blocked
 if(c&&c.left<=30&&['yes','some','batch','wait'].includes(status))return ' We close '+c.when+'.'+(status==='yes'||status==='some'?' Please arrive soon.':'')
 return ''
}
let hoursTopic=false,more=false
function intent(t){
 if(/allerg|ingredient/.test(t))return false
 if(/\b(transfer|connect me|speak to|owner|manager|set aside)\b/.test(t)){respond('I can’t transfer calls on this practice line. Please don’t share payment details.');return true}
 if(/\b(hours|open|opening|opens|closing|close|closed|schedule|christmas|shut|closes)\b/.test(t)||previous.hoursTopic&&/tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday|today/.test(t)){
 hoursTopic=true;respond(hoursAnswer(t)+(fl&&!amount?' And about how many '+fl+' should I check?':''));return true
 }
 return false
}

function hear(raw){
 if(state.status==='wait'||!connected)return
 if(emptySpeech(raw))return respond(ASSIST)
 if(/(?:\d[ -]*){4,}|(?:\b(?:one|two|three|four|five|six|seven|eight|nine|zero|oh)\b[ ,.-]*){4,}|card number|security code|cvv/i.test(raw)){stopCall('Microphone off');$('heard').textContent='';return respond('Please don’t share payment details here. This demo cannot take payments.')}
 let t=raw.toLowerCase().replace(/(\d+)\.00\b/g,'$1').replace(/-/g,' ').replace(/’/g,"'")
 if(/\b(cancel|start over|never ?mind|forget it)\b/.test(t)){resetContext();return respond('Okay. What would you like to check?')}
 if(/\b(repeat|say that again)\b/.test(t))return read()
 if(/pay|reserve|hold|card|transfer|order/.test(t)&&!/allerg|ingredient/.test(t))return respond('Holds require prepayment with the owner. This demo cannot transfer calls or take payments. Please do not share card information.')
 t=t.trim().replace(/\b(?:choco|choc|chocolate)\b(?!\s*(?:chips?|macadamia))/g,(word,i,text)=>/white\s+$/.test(text.slice(0,i))?word:'chocolate chip')
 const greeting=/^(?:(?:hi|hey|hello|good morning|good afternoon|good evening|cookie|there)[ ,.!]+)*(?:how (?:are|r) (?:you|u|ya)(?: doing| feeling)?|how're you(?: doing)?|how(?:'s| is) it going|how you doing)(?: today| this morning| tonight)?[ ,.?!]*$/
 if(greeting.test(t))return respond("I'm doing great, thanks for asking! "+(pending.length?'About how many of each were you looking for?':fl?'About how many should I check?':'How can I help you today?'))
 if(intent(t))return
 if(!previous.more&&/^(?:hi|hey|hello|good morning|good afternoon|yes|yeah|sure)[,!. ]*$/.test(t))return respond(fl?'How many should I check for you?':'What can I check for you?')
 if(fl&&/not sure|don.t know|doesn.t matter|just checking|just curious|any at all/.test(t))t='just checking'
 if(previous.more&&/other|else|more|yes|yeah|sure|rest/.test(t)&&!/(cookie|snicker|chocolate|fudge|butter|pecan|oatmeal|macadamia)/.test(t))return respond('We also have double fudge, chocolate chip with walnut, white chocolate macadamia, and pecan varieties of chocolate chip, Snickerdoodles and almond butter crunch. Which sounds good?')
 t=t.replace(/snicker[ s]*dood(?:le|el)s?|snicker doodles?/g,'snickerdoodles').replace(/chocolate chips/g,'chocolate chip').replace(/half (?:a )?dozen/g,'6').replace(/a few/g,'just checking')

 if(!/card|payment|pay/i.test(raw))$('heard').textContent='You said “'+raw+'”'
 if(/allerg|ingredients?|nut free|gluten|safe to eat|dairy/.test(t)){resetContext();return respond('I can’t verify ingredients or cross contact. Please ask the bakery directly before ordering.')}
 if(/\b(hours|open|closing|close|address|located|directions|delivery|refund|speak to|human|manager)\b/.test(t)){resetContext();return respond('I can only check cookie availability in this demo. Please contact the bakery for that.')}
 if(/(?:what|which|list|tell me).*(flavou?rs|kinds|types|menu|cookies do you)/.test(t)){more=true;return respond('We have Snickerdoodles, chocolate chip, oatmeal raisin, peanut butter and butter crunch. Want to hear the rest, or should I check one of those?')}
 const correction=/actually|make (it|that)|i meant|i mean|instead|change (it|that)/.test(t)
 if((correction||/same|another|those again/.test(t))&&previous.last){lastFlavor=previous.last.flavor;lastAmount=previous.last.qty;lastWorth=previous.last.dollars}
 if(correction&&/actually|i meant|i mean|make (?:it|that)/.test(t)&&!fl){const first=t.split(/actually|i meant|i mean|make (?:it|that)/)[0];if(first.trim()&&first.length<200){const earlier=turn(first,{},demo);fl=earlier.fl||earlier.question?.flavor||''}}
 if(correction)t=t.split(/actually|i meant|i mean|make (?:it|that)|change (?:it|that) to/).pop()
 if(/\b(no|not|without|except|don.t|mixed|mix|half)\b/.test(t)){resetContext();return respond('Let’s check one flavor at a time. What would you like?')}
 const pec=/pecan|peecan/.test(t),wal=/walnut/.test(t),alm=/almond/.test(t)
 const f=[]
 if(/snicker\s*doodle|sugar cookie/.test(t))f.push(pec?8:0)
 if(/choc(?:olate)?\s*chip/.test(t))f.push(pec?5:wal?7:1)
 if(/oat\s*meal|raisin/.test(t))f.push(2)
 if(/butter crunch/.test(t)||alm)f.push(alm?10:3)
 if(/peanut butter/.test(t))f.push(4)
 if(/fudge/.test(t))f.push(6)
 if(/macadamia|white chocolate/.test(t))f.push(9)
 if(f.length>1 || (pending.length && !f.length)){
  if(f.length>1){
   const parts=t.split(/\s*(?:,|\band(?: also)?\b|&)\s*/).filter(Boolean)
   const parsed=parts.length>1?parts.map(part=>turn(part,{},demo)):[]
   const entries=parsed.map(r=>r.question || (r.fl?{flavor:r.fl}:null)).filter(Boolean)
   if(entries.length===f.length && new Set(entries.map(e=>e.flavor)).size===f.length){
    pending=entries
   }else if(pec||wal){
    return respond('Which flavors should I check, and which ones have nuts?')
   }else{
    pending=f.map(i=>({flavor:menu[i]}))
   }
   fl='';amount=0
   countAsked=/\bhow many\b/.test(t)
   if(/\beach\b/.test(t) && pending.filter(i=>i.qty).length===1){
    const source=pending.find(i=>i.qty)
    pending=pending.map(i=>({...source,flavor:i.flavor}))
   }
  }else{
   const any=/just checking|whatever|just curious|not sure|any amount|how many.*left|don't know/.test(t)
   const unresolved=pending.filter(i=>!i.qty)
   const sample=turn(any?'just checking':t,{fl:unresolved[0]?.flavor},demo).question
   if(sample && (any || unresolved.length===1 || /\b(?:each|apiece|of both)\b/.test(t))){
    pending=pending.map(i=>i.qty?i:{...sample,flavor:i.flavor})
    countAsked ||= any
   }
  }
  const missing=pending.filter(i=>!i.qty)
  if(missing.length)return respond(missing.length===1?'About how many '+missing[0].flavor+' were you looking for?':'About how many of each were you looking for? You can also say just checking.')
  if(clockInfo().blocked&&!demo)return respond(clockInfo().blocked)
  question={items:pending,exact:countAsked}
  pending=[]
  return
 }
 if(f.length){pending=[];countAsked=/\bhow many\b/.test(t)}
 if(fl&&/just checking|just curious|whatever/.test(t))countAsked=true
 if(pec&&![5,8,10].includes(f[0])||wal&&f[0]!==7||/\b(or|and also)\b/.test(t)){resetContext();return respond('Which one flavor should I check? For pecan, choose chocolate chip, Snickerdoodles or almond butter crunch.')}
 if(!fl&&!amount&&(correction||/same|another|those again/.test(t))){fl=lastFlavor;amount=lastAmount;worth=lastWorth}
 if(f.length)fl=menu[f[0]]
 if(ambiguous&&/^(cookies?|dollars?|bucks?)[!. ]*$/.test(t))t='35 '+t
 ambiguous=false
 t=t.replace(/\b(one|a) (bag|box) of /g,'').replace(/\b(smallest|small) (bag|size)/g,'5 dollars').replace(/\b(biggest|largest) (box|size)/g,'50 dollars')
 const nums='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
 const tens=['','','twenty','thirty','forty','fifty','sixty','seventy']
 t=t.replace(/\b(twenty|thirty|forty|fifty|sixty|seventy)(?: (one|two|three|four|five|six|seven|eight|nine))?\b/g,(_,a,b)=>String(tens.indexOf(a)*10+(b?nums.indexOf(b):0))).replace(/\b[a-z]+\b/g,w=>nums.includes(w)?String(nums.indexOf(w)):w)

 t=t.replace(/(?:a )?couple(?: of)?/g,'2').replace(/(?:a |1 )?dozen/g,'12')
 const hits=t.match(/\d+/g)||[]
 if(/how much|how many (?:cookies )?(?:come|are in|do i get)|price of|cost of/.test(t)){
 const n=Number(hits[0])
 if(/pecan/.test(fl))return respond('Please confirm specialty prices with the bakery.')
 if(hits.length===1&&n>=5&&n<=50&&n%5===0&&!/\d+ cookies/.test(t))return respond('A standard '+n+' dollar size has '+n*7/5+' cookies. Would you like to check a flavor?')
 return respond('Standard sizes start at seven cookies for five dollars and go up to seventy for fifty. Special prices may vary.')
 }
 if(hits.length>1||/\d\.\d|dozen|hundred|couple|bags|boxes/.test(t)){amount=0;return respond('Please give one package price or cookie count. An estimate is fine.')}
 if(hits.length){
 const n=Number(hits[0])
 const dollars=/\$|dollar|buck/.test(t),count=/\d+\s*(cookies?|snicker|chocolate|oatmeal|peanut|butter|almond|sugar|double|macadamia|white)/.test(t)
 if(!dollars&&!count&&n===35){ambiguous=true;amount=0;return respond('Do you mean 35 cookies or 35 dollars?')}
 worth=dollars?n:0
 amount=dollars?Math.ceil(n*7/5):n
 if(n<1||amount>999){amount=worth=0;return respond('About how many cookies would you like me to check?')}
 }
 if(!hits.length&&(/just (any|checking)|not sure|any amount|whatever|don.t know|just curious/.test(t)||fl&&!f.length&&/any|at least one/.test(t))){amount=1;worth=0;t='same'}
 if(!hits.length&&!f.length&&!/same|those again/.test(t))return respond(ASSIST)
 if(!fl)return respond(/\bcookies?\b/.test(t) ? 'Which cookies should I check?' : ASSIST)
 if(clockInfo().blocked&&!demo){resetContext();return respond(clockInfo().blocked)}
 if(!amount)return respond('About how many '+fl+' would you like me to check for?')
 if(clockInfo().blocked&&!demo){resetContext();return respond(clockInfo().blocked)||true}
 requested=amount;lastWorth=worth;worth=0
 $('flavor').value=fl
 lastFlavor=fl;lastAmount=amount
 reply='';fl='';amount=0;asking=false;sync('wait');if(countAsked)question.exact=true
}

fl=previous.fl||'';amount=previous.amount||0;worth=previous.worth||0;ambiguous=previous.ambiguous||false
hear(raw)
return {reply,question,pending,countAsked,fl,amount,worth,ambiguous,more,hoursTopic,warning:timing('yes')}
}

