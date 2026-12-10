import {h,svgIcon,downloadBlob} from './dom.js';
import {diagnosticSnapshot,clearDiagnostic} from '../transport/diagnostics.js';
import {materialIcon} from './material-icon.js';
import {chime} from './visual.js';
import {fmtLMN} from '../core/params.js';
import {blockGalaxyURL} from './block-field.js';
import {blockHeroURL} from './brand.js';
import {confirmationLabel,describePaymentRecord,describeOfflineBond} from './payment-record.js';

export function installProductArt(){
  document.documentElement.style.setProperty('--product-nebula','url("'+blockGalaxyURL()+'")');
  document.documentElement.style.setProperty('--product-accretion','url("'+blockHeroURL()+'")');
}
const go=id=>dispatchEvent(new CustomEvent('blokun:go',{detail:id}));
export function productNav(active){
  const route=(id,label,icon)=>h('button',{class:'dock-btn material-command'+(active===id?' on':''),'aria-label':label,title:label,'aria-current':active===id?'page':null,onclick:()=>go(id)},materialIcon(icon,27));
  const details=productCommands();
  const nav=h('nav',{class:'dock product-dock','aria-label':'Navegação principal'},route('luz','Carteira','wallet'),route('universo','Universo','universe'),details);
  return nav;
}
export function productCommands(compact=false, extra){
  const commands=[['cadeia','Transparência · blocos públicos','audit'],['guia','Como funciona · Mapa visual','star'],['trancar','Trancar','shield']];
  const summary=h('summary',{class:'dock-btn product-trigger material-command','aria-label':'Operações',title:'Operações'},materialIcon('menu',compact?24:27));
  const panel=h('div',{class:'product-command-panel'},...commands.map(([id,label,icon])=>h('button',{class:'product-command',onclick:()=>{details.open=false;go(id);}},svgIcon(icon,22),h('span',{},label))));
  if(extra)panel.children[0].after(extra);
  panel.append(h('button',{class:'product-command',onclick:()=>{details.open=false;const data=diagnosticSnapshot();downloadBlob(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),'blokun-historico-diagnostico.json');}},svgIcon('download',22),h('span',{},'Exportar histórico de diagnóstico')),h('button',{class:'product-command',onclick:()=>{if(window.confirm('Apagar apenas os registros locais de diagnóstico? A carteira não será alterada.'))clearDiagnostic();details.open=false;}},svgIcon('close',22),h('span',{},'Limpar diagnóstico')));
  const details=h('details',{class:'product-command-menu',onkeydown:e=>{if(e.key==='Escape'){e.stopPropagation();details.open=false;summary.focus();}}},summary,panel);
  return details;
}
export function productActions(){
  return h('section',{class:'product-actions','aria-label':'Operações da carteira'},...[
    ['enviar','Transferir','send'],['receber','Receber','receive']
  ].map(([id,label,icon])=>h('button',{class:'product-tile material-command','aria-label':label,title:label,onclick:()=>go(id)},materialIcon(icon,38))));
}
export function connectTab(){
  // Illustration only. Neither animation nor a symbol implies a successful handshake.
  const action=(id,label,glyph)=>h('button',{class:'material-command connection-action','aria-label':label,title:label,onclick:()=>go(id)},materialIcon(glyph,48));
  return h('section',{class:'screen product-connect'},h('h2',{class:'product-heading'},'Conectar'),
    h('div',{class:'product-sonic-art','aria-hidden':'true'},materialIcon('wallet',64),materialIcon('sound',36),materialIcon('wallet',64)),
    h('div',{class:'connection-actions'},action('enviar','Quero enviar','send'),action('receber','Quero receber','receive')));
}
export function confirmationsTab(ctx,refresh,cleanup){
  const list=h('div',{class:'product-history'});
  let sig=null;
  const update=()=>{
    const rows=ctx.wallet.history(ctx.chain,40,{includeUnverified:true}).filter(x=>x.kind!=='minerado');
    const next=JSON.stringify(rows.map(x=>[x.txid,x.height,x.value,x.kind,x.validation,x.confirmations]));if(sig===next)return;sig=next;
    list.replaceChildren(...(rows.length?rows.map(it=>{
      const included=it.height!=null;
      const status=it.validation==='waiting'?'Aguardando validação':it.validation==='rejected'?'Fora da cadeia atual':confirmationLabel(ctx.chain,it.txid);
      const title=it.kind==='enviado'?'Pagamento enviado':it.validation?'Pagamento guardado':'Pagamento recebido';
      return h('details',{class:'product-confirmation'},h('summary',{},materialIcon(included?'check':'mine',28),h('span',{},h('b',{},title),h('small',{},status)),h('strong',{},(it.kind==='enviado'?'−':'+')+fmtLMN(it.value,4)+' LMN')),h('div',{class:'product-proof'},included?'Bloco #'+it.height:status,h('code',{},it.txid)));
    }):[h('p',{class:'product-empty'},'Ainda não há transferências nesta carteira.')]));
  };
  update();cleanup.add(ctx.chain.onChange(update));
  return h('section',{class:'screen product-confirmations'},h('h2',{class:'product-heading'},'Confirmações'),list);
}


// A terminal local record: no media endpoints or automatic retransmission are mounted.
export function transactionRecordTab(ctx,refresh,cleanup){
  const r=ctx.transferRecord;
  const root=h('section',{class:'screen transaction-record'});
  if(!r){root.append(h('p',{},'Nenhuma transferência selecionada.'));return root;}
  root.dataset.txid=r.txid;root.dataset.kind=r.kind;
  if (r.receipt !== 'history') {
    root.classList.add('record-fresh');
    chime(r.kind === 'enviado' ? 'enviado' : 'recebido');
  }
  const heading = h('h2', {'aria-live':'polite'});
  const mark = h('div', {class:'record-mark', 'aria-hidden':'true'});
  const amount = h('strong', {class:'record-value'});
  const confirmations = h('small', {class:'record-confirmations', hidden:true});
  const bondBadge = h('div', {class:'record-bond-badge', hidden:true, role:'status'});
  const evidence = h('p');
  const ledger = h('p');
  const details = h('details', {class:'record-proof'}, h('summary',{}, 'Detalhes da transação'),
    h('div', {class:'transaction-record-state'}, evidence, ledger, h('code',{}, r.txid)));
  root.append(mark, heading, amount, confirmations, bondBadge, details,
    h('button',{class:'material-command confirmation-action','aria-label':'Voltar ao saldo',title:'Voltar ao saldo',onclick:()=>go('universo')},materialIcon('wallet',32)));

  const update = () => {
    const next = describePaymentRecord(r, ctx.chain, ctx.net?.published.has(r.txid));
    if (root.dataset.receiptStatus !== next.status) {
      root.dataset.receiptStatus = next.status;
      mark.replaceChildren(materialIcon(next.icon, 48));
    }
    if (heading.textContent !== next.title) heading.textContent = next.title;
    if (amount.textContent !== next.amount) amount.textContent = next.amount;
    confirmations.hidden = !next.confirmation;
    if (!confirmations.hidden && confirmations.textContent !== next.confirmation) confirmations.textContent = next.confirmation;
    const bondInfo = describeOfflineBond(r, ctx.chain);
    bondBadge.hidden = !bondInfo;
    if (bondInfo) {
      bondBadge.dataset.level = bondInfo.level;
      if (bondBadge.textContent !== bondInfo.label) bondBadge.textContent = bondInfo.label;
    }
    if (evidence.textContent !== next.evidence) evidence.textContent = next.evidence;
    if (ledger.textContent !== next.ledger) ledger.textContent = next.ledger;
  };
  update();cleanup.add(ctx.chain.onChange(update));
  if(r.receipt==='internet'||r.channel==='internet'){
    addEventListener('blokun:net',update);
    cleanup.add(()=>removeEventListener('blokun:net',update));
  }
  return root;
}
