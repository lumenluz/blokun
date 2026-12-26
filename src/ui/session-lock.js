// Testnet policy. Production must isolate the key vault from long-running public transport.
// No incoming packet, acoustic signal, mining event or remote peer may renew this deadline.
export const IDLE_LIMIT=Number(globalThis.BLOKUN_TEST_IDLE)||5*60_000;
export const HIDDEN_LIMIT=60_000;
export const TRANSFER_LIMIT=15*60_000;
/** Tarefa longa que o dono começou com um toque e está olhando (criar os endereços fixos da taxa). Fora da tela, vale o limite de sempre. */
export const TASK_LIMIT=60*60_000;
const isTransfer = route => ['enviar', 'receber', 'radio'].includes(route);
export function transferDeadline(route,now,localGesture){
  return localGesture&&isTransfer(route)?now+TRANSFER_LIMIT:0;
}
export function shouldLock({now,lastTouch,hiddenAt=0,deadline=0,taskUntil=0,route,visible=true}){
  if(hiddenAt&&now-hiddenAt>=HIDDEN_LIMIT)return true;
  const transfer=isTransfer(route);
  if(transfer&&deadline&&now>=deadline)return true;
  if(transfer&&visible&&deadline>now)return false;
  if(visible&&taskUntil>now&&taskUntil-now<=TASK_LIMIT)return false;
  return now-lastTouch>=IDLE_LIMIT;
}
