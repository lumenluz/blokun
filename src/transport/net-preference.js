// Blokun é uma rede ONLINE: a internet vem ligada. A pessoa pode desligar (fica só consultando a
// carteira e o histórico, sem enviar); a escolha explícita '0' é respeitada.
export function networkOptIn(store) {
  try { return store.get('blokun.net.on') !== '0'; } catch { return true; }
}
