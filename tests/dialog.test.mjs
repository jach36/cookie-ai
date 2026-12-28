import {turn} from '../worker/dialog.mjs'
import assert from 'node:assert/strict'
function chat(...phrases){return phrases.reduce((s,t)=>turn(t,s,true),{})}
for(let [phrases,n] of [[['snickerdoodles','what time do you close','just two'],2],[['how about chocolate chip','just checking'],1],[['oatmeal raisin','a couple'],2],[['three snickerdoodles actually make that four'],4],[['half a dozen peanut butter'],6]]){
 const r=chat(...phrases);assert.equal(r.question?.qty,n,JSON.stringify(r))
}
assert.match(chat('what flavors are there','yes').reply,/fudge/)
assert.match(chat('what are your hours','what about Sunday').reply,/noon/)
assert.match(chat('can I pay').reply,/cannot/)
assert.equal(turn('actually make it three',{last:{flavor:'Snickerdoodles',qty:2,dollars:0}},true).question.qty,3)
console.log('dialog tests passed')

assert.deepEqual(chat('snickerdoodles and chocolate chip','how are you doing','seven of each').question.items.map(i=>i.qty),[7,7])
assert.deepEqual(chat('seven snickerdoodles and fourteen chocolate chip').question.items.map(i=>i.qty),[7,14])
assert.equal(chat('choco','two').question.flavor,'Chocolate chip cookies')
