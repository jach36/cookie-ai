// Descriptive agreement on reviewed calls only. Never include transcripts or caller IDs.
export async function reviewerMetrics(db) {
  const {results}=await db.prepare(`SELECT label,json_extract(flags_json,'$.aiReview.verdict') AS verdict,
    json_extract(flags_json,'$.aiReview.provider') AS provider,json_extract(flags_json,'$.aiReview.model') AS model,
    count(*) AS n FROM conversations WHERE channel='voice' AND label IN ('good','bad')
    AND json_extract(flags_json,'$.aiReview') IS NOT NULL GROUP BY label,verdict,provider,model`).all();
  const groups=new Map();
  for(const {label,verdict,provider,model,n} of results) {
    const key=JSON.stringify([provider,model]);
    if(!groups.has(key)) groups.set(key,{provider,model,correctBad:0,missedBad:0,correctGood:0,falseAlarm:0,abstained:0});
    const group=groups.get(key);
    if(!["bad","good"].includes(verdict)) group.abstained+=n;
    else if(label==="bad") group[verdict==="bad"?"correctBad":"missedBad"]+=n;
    else group[verdict==="good"?"correctGood":"falseAlarm"]+=n;
  }
  const rate=(pass,miss)=>pass+miss ? pass/(pass+miss) : null;
  return [...groups.values()].map(g=>({...g,badCallRecall:rate(g.correctBad,g.missedBad),goodCallRecall:rate(g.correctGood,g.falseAlarm)}));
}
