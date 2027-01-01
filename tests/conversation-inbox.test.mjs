import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { listConversations } from "../worker/training/capture.mjs";

test("inbox searches all calls by masked number or transcript and paginates",async()=>{
  const sql=new DatabaseSync(":memory:");
  try {
    sql.exec(readFileSync("drizzle/0005_call_training_loop.sql","utf8"));
    const insert=sql.prepare("INSERT INTO conversations(id,channel,caller,started_at,ended_at,turn_count,transcript_json,outcome,sentiment,topics_json,flags_json) VALUES (?,'voice',?,?,?,1,?,'answered','neutral','[]','{}')");
    for(let i=0;i<35;i++) insert.run("call"+i,"+1202555"+String(1000+i),i,i,JSON.stringify([{role:"caller",text:i===0?"Graduation cake":"Hello"}]));
    const db={prepare:q=>({bind:(...args)=>({all:()=>({results:sql.prepare(q).all(...args)})})})};
    assert.equal((await listConversations(db,{search:"1000"}))[0].caller,"***1000");
    assert.equal((await listConversations(db,{search:"graduation"}))[0].id,"call0");
    assert.equal((await listConversations(db,{limit:30,offset:30})).length,5);
    assert.equal((await listConversations(db,{search:"%' OR 1=1 --"})).length,0);
  } finally {sql.close();}
});
