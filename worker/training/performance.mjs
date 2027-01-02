const unsuccessful = new Set(["unanswered","abandoned","transfer_no_answer","error"]);
const DAY=86400000;

export async function callPerformance(db,now=Date.now()) {
  const today=Math.floor(now/DAY)*DAY;
  const first=today-29*DAY;
  const {results}=await db.prepare(`SELECT date(started_at/1000,'unixepoch') AS day, outcome, count(*) AS n
    FROM conversations WHERE channel='voice' AND id NOT LIKE 'sample-%' AND started_at>=? AND started_at<?
    GROUP BY day,outcome`).bind(first,today+DAY).all();
  const days=Array.from({length:30},(_,i)=>({day:new Date(first+i*DAY).toISOString().slice(0,10),other:0,unsuccessful:0}));
  const index=new Map(days.map(d=>[d.day,d]));
  for(const row of results) {
    const day=index.get(row.day);
    if(day) day[unsuccessful.has(row.outcome)?"unsuccessful":"other"]+=Number(row.n);
  }
  return days;
}

export function performanceGraph(days) {
  if(!days.length) return "";
  const bad=days.reduce((n,d)=>n+d.unsuccessful,0), other=days.reduce((n,d)=>n+d.other,0);
  const max=Math.max(1,...days.map(d=>d.other+d.unsuccessful));
  const bars=days.map((d,i)=>{
    const x=42+i*22, h=140*(d.other+d.unsuccessful)/max, bh=140*d.unsuccessful/max;
    return `<g><title>${d.day}: ${d.other+d.unsuccessful} calls, ${d.unsuccessful} unsuccessful</title><rect x="${x}" y="${160-h}" width="15" height="${h-bh}" fill="#34765f"/><rect x="${x}" y="${160-bh}" width="15" height="${bh}" fill="#b15136"/></g>`;
  }).join("");
  return `<section class="performance"><h2>Call performance</h2><p>Last 30 days · UTC</p>
    <div class="line"><b>${other+bad} total calls</b><span>${bad} unsuccessful</span></div>
    <svg viewBox="0 0 720 192" role="img" aria-label="Daily calls: ${other} other and ${bad} unsuccessful" style="width:100%;height:auto">
    <text x="4" y="24" font-size="12" fill="currentColor">${max}</text><path d="M38 20 V160 H708" fill="none" stroke="#897369"/>
    ${bars}<text x="42" y="182" font-size="12" fill="currentColor">${days[0].day}</text><text x="628" y="182" font-size="12" fill="currentColor">${days.at(-1).day}</text></svg>
    <p><span style="color:#34765f">■ Other calls (${other})</span> · <span style="color:#b15136">■ Unsuccessful (${bad})</span></p>
    <small>Unsuccessful includes unanswered, abandoned, transfer no-answer, and error. All other outcomes count as other calls.</small>
    <details><summary>Daily counts</summary>${days.map(d=>`<p>${d.day} · ${d.other+d.unsuccessful} total · ${d.unsuccessful} unsuccessful</p>`).join("")}</details>
    </section>`;
}

