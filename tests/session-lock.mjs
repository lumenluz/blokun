import assert from 'node:assert/strict';
import {shouldLock,transferDeadline,IDLE_LIMIT,HIDDEN_LIMIT,TRANSFER_LIMIT} from '../src/ui/session-lock.js';
const start=1000,deadline=transferDeadline('receber',start,true);
assert.equal(deadline,start+TRANSFER_LIMIT);
assert.equal(transferDeadline('receber',start,false),0);
assert.equal(transferDeadline('universo',start,true),0);
for(const route of ['enviar','receber']){
  assert.equal(shouldLock({now:start+IDLE_LIMIT+1,lastTouch:start,deadline,route}),false);
  assert.equal(shouldLock({now:deadline,lastTouch:deadline-1,deadline,route}),true);
  assert.equal(shouldLock({now:start+HIDDEN_LIMIT+1,lastTouch:start,hiddenAt:start,deadline,route,visible:false}),true);
  assert.equal(shouldLock({now:start+IDLE_LIMIT,lastTouch:start,deadline:0,route}),true);
}
assert.equal(shouldLock({now:start+IDLE_LIMIT,lastTouch:start,deadline,route:'universo'}),true);
console.log('PASS: bounded local foreground transfer, no renewal by remote activity, hidden and idle lock.');
