import { language, t } from './i18n.js';
import {blockTexture as texture} from './block-material.js';
import { h, svgIcon, toast, downloadBlob, copyText } from './dom.js';
import { addressToText } from '../core/address.js';
import { avisoDaPool, avisoDasRaizes, notasDoSaldo } from './raizes.js';
import { projectAddressesPanel, projectRecipients } from './project-addresses.js';
import { toHex } from '../core/bytes.js';
import {productCommands} from './product-shell.js';
import {materialIcon} from './material-icon.js';
import { blokitasPanel } from './blokitas.js';
import { ligaBluncard } from './bluncard-moldura.js';
import { ligaValendo } from './arena-valendo.js';
import { BlockNetwork } from './block-network.js';
import { logoSVG } from './brand.js';
import { desenharMarca } from './brand-hero.js';
import { sceneBlocks, sceneSignature, wrap } from './universe-model.js';
import { freshTipMatches } from '../transport/sync-evidence.js';
import { receiveAddressCard } from './online-payment.js';
import { confirmationLabel } from './payment-record.js';
import { BAIXANDO_CADEIA } from '../core/keys.js';
import { parseLMN, fmtLMN, launchWait } from '../core/params.js';
import { HISTORICO_INCOMPLETO, PoolSessao, POOL_LIGADA } from '../pool/sessao.js';
import { insistir } from '../pool/insistir.js';
import { limiteAviso, PAUSA_ENDERECOS, RENOVAR_ENDERECOS, reservaDaRede } from '../pool/enderecos.js';
import { officialLinks, AVISO_LISTAGEM } from './official.js';
import { downloadPoolBase, linuxMinerChecksum, MINING_ADDRESS_COUNT, poolZipChecksum, poolZipWithAddresses, SERVER_BATCH_COUNT, SERVER_MINING_ADDRESS_COUNT, serverMinerCommand } from './native-pool-download.js';
import { ALTURA_REGRA_3, REGRA_POOL } from '../pool/regra.js';
import { derivarListaDaPool, exportarEnderecosDeMineracao, lerEnderecosExportados, LIMITE_RESTAURACAO } from './mining-addresses.js';

const number=v=>Number(v).toLocaleString('pt-BR');
function surface(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
/** Quantos núcleos minerar: no computador, todos menos um (até 8); no celular, até 3 para não esquentar. */
function miningThreads() {
  const cores = navigator.hardwareConcurrency || 2;
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return Math.max(1, Math.min(mobile ? 3 : 8, cores - 1));
}

function balanceControls(ctx) {
  const updatingLabel = t('Atualizando saldo…');
  const indicator = h('span', { class: 'balance-sync', role: 'status', title: updatingLabel, hidden: true },
    h('i', { 'aria-hidden': 'true' }), h('span', { class: 'balance-sync-label' }, updatingLabel));
  const toggle = h('button', { class: 'balance-visibility', type: 'button', onclick: () => ctx.toggleBalanceVisibility() });
  const element = h('span', { class: 'balance-controls' }, indicator, toggle);
  return {
    element,
    refresh() {
      const net = ctx.net;
      const downloading = navigator.onLine && net.running && net.connected > 0 &&
        !ctx.walletChainCaughtUp();
      indicator.hidden = !(ctx.balanceSync?.updating || ctx.wallet.rescanning || downloading);
      const label = ctx.balanceHidden ? t('Mostrar saldo') : t('Ocultar saldo');
      if (toggle.title !== label) {
        toggle.title = label;
        toggle.setAttribute('aria-label', label);
        toggle.replaceChildren(svgIcon(ctx.balanceHidden ? 'eye-off' : 'eye', 18));
      }
    },
  };
}

function balanceText(ctx, value, formatted) {
  if (ctx.balanceHidden) return '••••';
  return ctx.wallet.state.needsRescan && value === 0 ? '—' : formatted;
}

export function universeView(ctx, miner, onNavigate, cleanup, buildSecurity){
  const {chain,wallet}=ctx;
  // The previous tab owns its callbacks. Avoid drawing detached home/mining canvases.
  miner.h={};
  const root=h('section',{class:'universe-live','aria-label':t('Universo da cadeia Blokun')});
  const canvas=h('canvas',{class:'universe-canvas',tabindex:'0','aria-label':t('Universo interativo. Arraste para mover. Use a pinça, a roda do mouse ou as teclas mais e menos para mudar o zoom.')});
  const g=canvas.getContext('2d');
  const back=h('button',{class:'universe-back material-command','aria-label':t('Carteira'),'aria-expanded':'false',title:t('Carteira'),onclick:()=>toggleWallet()},materialIcon('wallet',30));
  const network=h('div',{class:'universe-network',hidden:true});
  const internet = h('button', { class: 'universe-internet material-command', type: 'button', role: 'switch', 'aria-label': t('Internet do Blokun'),
    onclick: () => ctx.setInternet(!ctx.net.running) }, materialIcon('internet', 27));
  const verification = h('span', { class: 'universe-verification', role: 'status' });
  const balance=h('strong',{class:'universe-balance-value'},'—');
  const homeBalanceControls = balanceControls(ctx);
  const pending=h('small',{class:'universe-pending'});
    const details=h('div',{class:'universe-detail',role:'status','aria-live':'polite'});
  const list=h('div',{class:'universe-list'});
  const localBlocks=h('details',{class:'universe-local-blocks'},
    h('summary',{class:'product-command'},svgIcon('chain',22),h('span',{},t('Blocos locais'))),list);
  const commands=productCommands(true,localBlocks);
  let disposed=false,raf=0,dirty=true,last=0,w=1,hh=1,dpr=1,quality=1,slow=0,fast=0,zoom=0,target=0,px=0,py=0,gx=0,gy=0;
  let blocks=[],signature='',selected=null,topoDoRodape=1e9,fundoDoMenu=0;
  const reduced=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const primary=(route,name,glyph)=>h('button',{class:'material-command analog-key main-'+glyph,'aria-label':name,title:name,onclick:()=>onNavigate(route)},materialIcon(glyph,48));
  let miningBusy=false, miningError='', miningIntent=0, miningBlend=0, foundAt=0, foundHeight=null;
  const mine=h('button',{class:'material-command main-mine','aria-label':t('Mineração'),'aria-pressed':'false',title:t('Iniciar mineração'),onclick:()=>void minerar()},materialIcon('pickaxe',29));
  // ---------- Pool (beta) ----------
  const poolBtn=h('button',{class:'material-command main-pool','aria-label':t('Pool de mineração'),'aria-expanded':'false',title:t('Pool de mineração'),onclick:()=>togglePool()},materialIcon('pool',27));
  const poolEl={status:h('span',{class:'pool-status'}),eu:h('b',{},'—'),pool:h('b',{},'—'),partes:h('b',{},'—'),fatia:h('b',{},'—'),estim:h('strong',{class:'pool-estimate-value'},'—'),achados:h('small',{class:'pool-found'},''),barra:h('i',{}),meta:h('small',{},'')};
  const poolGo=h('button',{type:'button',class:'pool-go',onclick:()=>void (miner.running&&!miner.pool?togglePoolMining():minerar())},t('Minerar na pool'));
  const poolSolo=h('button',{type:'button',class:'link pool-solo',onclick:()=>void minerarSozinho()},t('Minerar sozinho'));
  const poolCard=h('section',{class:'universe-pool',hidden:true,'aria-label':t('Pool de mineração')},
    h('header',{},materialIcon('pool',24),h('b',{},'Pool Blokun'),h('span',{class:'pool-beta'},'beta'),h('button',{class:'material-command pool-close','aria-label':t('Fechar pool'),onclick:()=>togglePool(false)},'×')),
    h('div',{class:'pool-estimate'},h('small',{},t('se a pool achar o próximo bloco, você recebe ≈')),h('div',{},poolEl.estim,h('small',{},'BLUN')),poolEl.achados),
    h('div',{class:'pool-grid'},
      h('div',{},h('small',{},t('sua força')),poolEl.eu),h('div',{},h('small',{},t('força da pool')),poolEl.pool),
      h('div',{},h('small',{},t('suas partes (6 h)')),poolEl.partes),h('div',{},h('small',{},t('sua fatia agora')),poolEl.fatia)),
    h('div',{class:'pool-janela'},h('div',{class:'pool-barra'},poolEl.barra),poolEl.meta),
    poolGo,poolEl.status,poolSolo,
    h('p',{class:'pool-note'},t('Pagamento direto na carteira · taxa 2%')));
  let poolOpen=false,poolBusy=false,poolTimer=0,vezPool=0,esperaPool=false,motivoPool='';
  function togglePool(open=!poolOpen){
    poolOpen=open;poolCard.hidden=!open;poolBtn.setAttribute('aria-expanded',String(open));
    if(open){closeWallet();refreshPool();if(!poolTimer)poolTimer=setInterval(refreshPool,2000);}
    else if(poolTimer){clearInterval(poolTimer);poolTimer=0;}
  }
  cleanup.add(()=>{if(poolTimer)clearInterval(poolTimer);});
  const fmtRate=v=>v>=1e6?(v/1e6).toLocaleString('pt-BR',{maximumFractionDigits:2})+' MH/s':v>=1e3?(v/1e3).toLocaleString('pt-BR',{maximumFractionDigits:1})+' kH/s':Math.round(v).toLocaleString('pt-BR')+' H/s';
  async function esperarCadeia(cancelado, esperarPonta = false){
    if(ctx.net?.running&&ctx.net.connected>0&&!ctx.net.synced){
      for(let i=0;i<40&&!ctx.net.synced;i++){await new Promise(r=>setTimeout(r,500));if(cancelado())return false;}
      if(!ctx.net.synced)throw Error(t('Sincronize a cadeia antes de minerar'));
    }
    // Cadeia incompleta (ponta local com mais de 1 h e relays anunciando altura maior): minerar
    // agora seria trabalhar em cima de um bloco velho. Espera chegar.
    const behind=()=>{const ts=chain.tip?.header?.time||0;const rep=ctx.net?.reportedHeight||0;return Math.floor(Date.now()/1000)-ts>3600&&chain.height<rep-1||!chain.trabalhoSuficiente;};
    for(let i=0;i<120&&behind();i++){miningError=`Baixando a cadeia: #${chain.height}${chain.height<ctx.net.reportedHeight?` de #${ctx.net.reportedHeight}`:''}…`;refresh();await new Promise(r=>setTimeout(r,1000));if(cancelado())return false;}
    if(!chain.trabalhoSuficiente)throw Error(t(BAIXANDO_CADEIA));
    if(behind())throw Error(`A cadeia ainda está chegando (#${chain.height} de #${ctx.net.reportedHeight}). Tente de novo em alguns minutos.`);
    // Para a pool, aguarda também os últimos blocos recentes (menos de 1 h) chegarem antes de validar as partes.
    if(esperarPonta){
      const faltam=()=>{const rep=ctx.net?.reportedHeight||0;return ctx.net?.connected>0&&rep>0&&chain.height<rep-1;};
      for(let i=0;i<20&&faltam();i++){miningError=`Baixando a cadeia: #${chain.height} de #${ctx.net.reportedHeight}…`;refresh();await new Promise(r=>setTimeout(r,1000));if(cancelado())return false;}
    }
    miningError='';
    return true;
  }
  async function abrirSessao(reiniciar=false){
    if(ctx.pool&&(reiniciar||(ctx.pool.pronta&&ctx.pool.historicoIncompleto))){ctx.pool.parar();ctx.pool=null;}
    if(ctx.pool)return ctx.pool;
    const guarda={get:k=>wallet.state['pool.'+k]??null,set:(k,v)=>{wallet.state['pool.'+k]=v;wallet.save();}};
    const s=new PoolSessao({chain,sk:ctx.net.sk,guarda,aoMudar:()=>{if(poolOpen)refreshPool();},raizesDaCarteira:()=>wallet.raizesDaPool(),
      novosEnderecos:n=>derivarListaDaPool(wallet,chain,n)});
    await s.iniciar();
    ctx.pool=s;return s;
  }
  async function togglePoolMining(silencioso=false,desistiu=()=>false){
    if(poolBusy)return false;
    if(miner.pool&&(miner.running||miningBusy)){miner.usarPool(null);miner.stop();refresh();refreshPool();return false;}
    if(wallet.locked){toast(t('Destrave a carteira primeiro'),'err');return false;}
    if(!POOL_LIGADA()){if(!silencioso)toast(t('A pool abre em instantes · atualize a página daqui a pouco'),'err');return false;}
    const cancelado=()=>disposed||wallet.locked||desistiu();
    poolBusy=true;problemaEnderecos='';motivoPool='';miningError=t('Conectando à pool…');refresh();refreshPool();
    let s=null;
    try{
      const prontaCadeia=await esperarCadeia(cancelado,true);
      if(!prontaCadeia)return false;
      miningError=t('Conectando à pool…');refresh();refreshPool();
      s=await abrirSessao();
      // enquanto chegar parte nova, a espera continua: num celular fraco conferir o histórico leva tempo
      const partes=()=>s.cadeia.partes.size+(s.cadeia.nOrfas??0);let parado=0,completando=0,vistas=partes();
      while(!s.pronta?parado<90:s.historicoIncompleto&&parado<30&&completando++<240){miningError=s.relay.conectado?t('Baixando o histórico da pool…'):t('Conectando à pool…');refresh();refreshPool();await new Promise(r=>setTimeout(r,1000));if(cancelado())return false;const n=partes();parado=n>vistas?0:parado+1;vistas=n;}
      if(cancelado())return false;
      if(!s.pronta){s.parar();if(ctx.pool===s)ctx.pool=null;throw Error(t('A pool não respondeu a tempo'));}
      if(s.historicoIncompleto)throw Error(HISTORICO_INCOMPLETO);
      if(miner.running)miner.stop();
      miner.usarPool(s);
      miningError='';
      await toggleMining(true);
      if(cancelado()){if(miner.pool&&miner.running)miner.stop();return false;}
      return !!(miner.running||miningBusy);
    }catch(e){
      if(e.message===PAUSA_ENDERECOS||e.message===LIMITE_RESTAURACAO)problemaEnderecos=e.message;
      motivoPool=t(e.message);if(!silencioso)toast(motivoPool,'err');if(!miner.running)miner.usarPool(null);return false;
    }
    finally{poolBusy=false;if(miningError===t('Conectando à pool…')||miningError===t('Baixando o histórico da pool…')||miningError.startsWith('Baixando a cadeia:'))miningError='';refresh();refreshPool();}
  }
  // A picareta minera na pool (padrão: o pequeno soma partes em vez de esperar meses por um bloco).
  // Se a pool não responder, insiste nela. Minerar sozinho é escolha da pessoa, no painel da pool; outro toque na picareta desiste.
  async function minerar(){
    if(poolBusy||esperaPool){desistirDaPool();return;}
    if(miner.running||miningBusy){miner.usarPool(null);return toggleMining();}
    if(wallet.locked||document.hidden||!POOL_LIGADA())return toggleMining();
    return insistirNaPool();
  }
  function desistirDaPool(){vezPool++;esperaPool=false;miningError='';refresh();refreshPool();}
  async function insistirNaPool(){
    const vez=++vezPool,segue=()=>vez===vezPool&&!disposed&&!wallet.locked&&!problemaEnderecos;let avisou=false;problemaEnderecos='';
    const entrou=await insistir({segue,tenta:()=>poolBusy||document.hidden?false:togglePoolMining(true,()=>vez!==vezPool),aoEsperar:()=>{
      esperaPool=true;miningError=motivoPool===t(HISTORICO_INCOMPLETO)?t('Baixando o histórico da pool…'):t('Entrando na pool…');refresh();refreshPool();
      if(!avisou){avisou=true;toast(t('A pool ainda não está pronta. O app entra sozinho quando ela responder.'));}}});
    if(vez!==vezPool)return entrou;
    esperaPool=false;if(!entrou&&!problemaEnderecos)miningError='';if(entrou)miningError='';refresh();refreshPool();return entrou;
  }
  /** Só por escolha: sem a pool, a pessoa só recebe se achar um bloco inteiro. */
  async function minerarSozinho(){
    vezPool++;esperaPool=false;for(let i=0;i<20&&poolBusy;i++)await new Promise(r=>setTimeout(r,200));
    if(disposed||(miner.running&&!miner.pool)){if(miner.running)await toggleMining();refreshPool();return;}
    if(miner.running)miner.stop();
    miner.usarPool(null);problemaEnderecos='';miningError='';await toggleMining();refreshPool();
  }
  function refreshPool(){
    if(!poolOpen)return;
    const s=ctx.pool,ativo=!!(miner.pool&&miner.running);
    poolGo.textContent=poolBusy||esperaPool?t('Parar de tentar'):ativo?t('Parar'):t('Minerar na pool');poolSolo.textContent=miner.running&&!miner.pool?t('Parar de minerar sozinho'):t('Minerar sozinho');poolSolo.hidden=ativo;poolGo.dataset.active=String(ativo);
    poolBtn.dataset.active=String(ativo);
    if(!s){poolEl.status.textContent=POOL_LIGADA()?t('Mineração em grupo, à prova de quem pula de pool (janela de 6 h).'):t('Abrindo em instantes.');return;}
    const r=s.resumo();
    poolEl.eu.textContent=ativo?fmtRate(miner.hashrate||0):'—';
    poolEl.pool.textContent=r.forcaPool?fmtRate(r.forcaPool):'—';
    poolEl.partes.textContent=number(r.minhasNaJanela);
    poolEl.fatia.textContent=(r.fracao*100).toLocaleString('pt-BR',{maximumFractionDigits:r.fracao<0.01?3:1})+'%';
    // para onde a fatia vai: a sua força ÷ a força da pool (se continuar minerando por 6 h)
    const alvo=ativo&&r.forcaPool>0?Math.min(0.99,(miner.hashrate||0)/Math.max(r.forcaPool,miner.hashrate||0)):0;
    const pct=v=>(v*100).toLocaleString('pt-BR',{maximumFractionDigits:v<0.1?1:0})+'%';
    poolEl.barra.style.width=alvo?Math.min(100,Math.round(100*r.fracao/alvo))+'%':'0%';
    poolEl.meta.textContent=alvo?(r.fracao>=alvo*0.9?`fatia cheia · ~${pct(alvo)}`:`fatia cheia em ~6 h · ~${pct(alvo)}`):t('fatia cheia em ~6 h');
    poolEl.achados.textContent=s.blocosPool?`a pool já achou ${number(s.blocosPool)} bloco${s.blocosPool>1?'s':''} · pagamentos em maturação`:'estimativa';
    poolEl.estim.textContent=(r.estimativaKostab/1e8).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:4});
    poolEl.status.textContent=miner.running&&!miner.pool?t('Minerando sozinho'):!s.relay.conectado?t('Conectando à pool…'):!s.pronta||s.historicoIncompleto?t('Baixando o histórico da pool…'):ativo?`Minerando na pool${s.relay.recusadas?` · ${number(s.relay.recusadas)} recusadas`:''}`:'Pronta.';
  }
  // ---------- Exposição: página própria do site, aberta por cima do app. Num quadro isolado (sandbox sem mesma origem):
  // ela não enxerga a carteira, e a mineração continua por baixo.
  const expoLigada=chain.net.id==='blokun-1'&&/^https?:$/.test(location.protocol);
  let expo=null;
  const fechaExpo=()=>{if(!expo)return;const {janela,botao,solta,volta}=expo;expo=null;solta?.();janela.remove();botao.setAttribute('aria-expanded','false');if(volta)volta();else botao.focus({preventScroll:true});};
  function abreExpo(botao,nome,textoFechar,pt,en,liga,volta=null){
    if(expo)return;
    closeWallet();togglePool(false);
    const quadro=h('iframe',{class:'expo-quadro',title:nome,src:language().startsWith('pt')?pt:en,sandbox:'allow-scripts',referrerpolicy:'no-referrer'});
    const fechar=h('button',{type:'button',class:'material-command expo-fechar','aria-label':t(textoFechar),onclick:fechaExpo},materialIcon('close',22));
    const janela=h('section',{class:'universe-expo'+(liga?' expo-jogo':''),role:'dialog','aria-modal':'true','aria-label':nome,onkeydown:e=>{if(e.key==='Escape'){e.stopPropagation();fechaExpo();}}},quadro,fechar);
    expo={janela,botao,volta,solta:liga?.(quadro)};
    root.append(janela);botao.setAttribute('aria-expanded','true');fechar.focus({preventScroll:true});
  }
  const botaoExpo=(nome,classe,icone,abre)=>{const b=h('button',{type:'button',class:'material-command '+classe,'aria-label':nome,'aria-expanded':'false',title:nome,hidden:!expoLigada,onclick:()=>abre(b)},materialIcon(icone,27));return b;};
  const abreArte=()=>abreExpo(expoBtn,'Blokun Art','Fechar Blokun Art','pt/exposicao/','en/exhibition/',ligaArte);
  const expoBtn=botaoExpo('Blokun Art','main-expo','gem',abreArte);
  // O Bluncard mora dentro do Blokun Art: o botão DUELOS de lá pede, e o app abre a arena. Ao fechar, volta para o Blokun Art.
  // O saldo de treino do jogo fica com o app: a moldura não tem armazenamento próprio.
  // No duelo valendo, a arena só pede: a senha e as assinaturas ficam com o app (arena-valendo.js).
  const abreArena=volta=>abreExpo(expoBtn,'Bluncard','Fechar Bluncard','pt/bluncard/jogo.html#app','en/bluncard/jogo.html#app',quadro=>{const a=ligaBluncard(quadro),b=ctx.mercado?ligaValendo(quadro,ctx):null;return()=>{a();b?.();};},volta);
  const pedeArena=()=>{if(expo){expo.volta=null;fechaExpo();}abreArena(null);};addEventListener('blokun:arena',pedeArena);cleanup.add(()=>removeEventListener('blokun:arena',pedeArena));
  function ligaArte(quadro){const ouve=e=>{if(e.source!==quadro.contentWindow||e.data?.blokunArt!=='duelos')return;if(expo)expo.volta=null;fechaExpo();abreArena(abreArte);};addEventListener('message',ouve);return()=>removeEventListener('message',ouve);}
  cleanup.add(()=>{if(expo)expo.volta=null;fechaExpo();});
  const tools=h('nav',{class:'universe-tools','aria-label':t('Controles do Universo')},back,commands,mine,poolBtn,expoBtn);
  const top=h('header',{class:'universe-top'},h('div',{class:'universe-brand-area'},h('div',{class:'universe-balance'},balance,h('small',{},'BLUN'),homeBalanceControls.element),pending,network),tools,verification);
  const mineState=h('div',{class:'universe-mine-state',role:'status','aria-live':'polite'});
  const rewardState=h('div',{class:'universe-reward-state',role:'status','aria-live':'polite'});
  const poolDownloadHash = poolZipChecksum();
  const linuxMinerDownloadHash = linuxMinerChecksum();
  // Dois caminhos separados na tela inicial: baixar para o próprio PC ou minerar num servidor na nuvem.
  const poolDownloadShortcut = poolDownloadHash || linuxMinerDownloadHash ? h('div', { class: 'universe-miner-shortcuts', role: 'group', 'aria-label': t('Minerador') },
    poolDownloadHash ? createPoolDownloadButton(true) : '',
    poolDownloadHash && linuxMinerDownloadHash ? h('span', { class: 'universe-miner-shortcuts-divider', 'aria-hidden': 'true' }) : '',
    linuxMinerDownloadHash ? createCloudShortcut() : '') : null;
  const mainAddressStatus = h('div', { class: 'mining-address-status', hidden: true, role: 'status' });
  const walletAddressStatus = h('div', { class: 'mining-address-status', hidden: true, role: 'status' });
  const minerUpdate = createMinerUpdate();
  const miningActions = h('div', { class: 'universe-mining-actions' }, mineState, rewardState, mainAddressStatus, minerUpdate.element, poolDownloadShortcut);
  let ultimoArquivo, problemaEnderecos = '';

  function paintAddressStatus() {
    const owner = wallet.state;
    minerUpdate.paint();
    const lines = owner.pcMiningAddresses;
    const tamanho = owner.pcMiningExportSize ?? MINING_ADDRESS_COUNT;
    if (Array.isArray(lines) && !wallet.locked && (ultimoArquivo?.lines !== lines || ultimoArquivo.tamanho !== tamanho || ultimoArquivo.tip !== chain.tip)) {
      const pedido = { lines, tamanho, tip: chain.tip };
      ultimoArquivo = pedido;
      void lerEnderecosExportados(owner, chain, lines.slice(0, tamanho)).then(result => {
        if (ultimoArquivo !== pedido || wallet.state !== owner || disposed) return;
        pedido.restantes = result?.semPagamento.size;
        paintAddressStatus();
      });
    }
    const s = ctx.pool;
    const livres = s?.listaBytes ? s.livres() : null;
    const reserva = reservaDaRede(chain);
    const noArquivo = !wallet.locked && ultimoArquivo?.lines === lines ? ultimoArquivo?.restantes : undefined;
    const avisoPC = noArquivo !== undefined && noArquivo < limiteAviso(reserva);
    const trocar = livres !== null && livres <= reserva;
    const poolText = livres === null ? '' : t('Endereços restantes: {n}', { n: number(livres) });
    const pcText = noArquivo === undefined ? '' : t('Endereços sem pagamento no último arquivo: {n}', { n: number(noArquivo) });
    const estadoPool = problemaEnderecos ? t(problemaEnderecos) : trocar ? t('A carteira troca a lista automaticamente.') : '';
    const paint = (el, frases, alerta) => {
      const conteudo = frases.filter(Boolean).join(' · ');
      if (el.textContent !== conteudo) el.textContent = conteudo;
      el.hidden = !conteudo;
      el.classList.toggle('warning', !!alerta);
    };
    const modoPool = !!(miner.pool || problemaEnderecos), fixos = avisoDaPool(ctx);
    paint(mainAddressStatus, [modoPool && poolText, modoPool && estadoPool, fixos.pronto && fixos.texto, avisoPC && t(RENOVAR_ENDERECOS)], avisoPC || problemaEnderecos);
    paint(walletAddressStatus, [poolText, estadoPool, pcText, fixos.texto, avisoPC && t(RENOVAR_ENDERECOS)], avisoPC || problemaEnderecos);
  }

  // Tentativas passando: soma real da força medida (H/s × tempo), não números sorteados.
  const msNums=h('code',{class:'ms-nums'},'0'),msLabel=h('span',{class:'ms-label'});
  const msChip=h('span',{class:'ms-chip'},h('i',{class:'ms-cube','aria-hidden':'true'}),msNums,msLabel);
  let msTentativas=0,msUltimo=0,msPintado=0;
  const dock=h('nav',{class:'universe-dock unified-keys','aria-label':t('Comandos do Blokun')},h('div',{class:'analog-pair'},primary('enviar',t('Transferir'),'send'),primary('receber',t('Receber'),'receive')));
  const walletContent=h('div',{class:'universe-wallet-content'});
  const walletFooter = h('footer', { class: 'wallet-menu-footer' });
  const walletPanel=h('section',{class:'universe-wallet',hidden:true,'aria-label':t('Minha carteira')},h('header',{},materialIcon('wallet',30),h('b',{},t('Minha carteira')),h('button',{class:'material-command wallet-close','aria-label':t('Fechar carteira'),onclick:()=>toggleWallet(false)},'×')),walletContent,walletFooter);
  const walletCleanup=new Set();
  function closeWallet(){
    for(const fn of walletCleanup){try{fn();}catch{}}walletCleanup.clear();
    walletContent.replaceChildren();walletFooter.replaceChildren();walletPanel.hidden=true;back.setAttribute('aria-expanded','false');root.classList.remove('wallet-open');
  }
  function toggleWallet(force){
    if(force===false||(!walletPanel.hidden&&force!==true)){closeWallet();return;}
    if(!walletPanel.hidden)return;
    commands.open=false;if(poolOpen)togglePool(false);
    walletPanel.hidden=false;root.classList.add('wallet-open');back.setAttribute('aria-expanded','true');
    const total=h('strong',{class:'wallet-balance'}),sub=h('small',{class:'wallet-held'}),activity=h('div',{class:'wallet-activity'});
    const controls = balanceControls(ctx);
    let historyTab='transferencias', historyPage=25, previous='';
    const tabTransfers=h('button',{type:'button',class:'wallet-tab on',onclick:()=>{historyTab='transferencias';historyPage=25;previous='';paintWallet();}},t('Transferências'));
    const tabMining=h('button',{type:'button',class:'wallet-tab',onclick:()=>{historyTab='mineracao';historyPage=25;previous='';paintWallet();}},t('Mineração'));
    const historyTabs=h('div',{class:'wallet-history-tabs',role:'tablist'},tabTransfers,tabMining);
    let balanceAmounts = [];
    function paintWalletStatus() {
      controls.refresh();
      const status = ctx.walletChainCaughtUp() ? '' : t('Saldo local até o bloco #{height}', { height: number(chain.height) });
      const note = [status, ...balanceAmounts].filter(Boolean).join(' · ');
      if (sub.textContent !== note) sub.textContent = note;
    }
    function paintWalletBalance(b=wallet.balance(chain)) {
      total.textContent = balanceText(ctx, b.spendable, number(b.spendable / 100000000)) + ' BLUN';
      balanceAmounts = ctx.balanceHidden ? [] : [b.immature?number(b.immature/100000000)+' em maturação':'',b.incoming?number(b.incoming/100000000)+' pendentes':'',...notasDoSaldo(b)];
      paintWalletStatus();
    }
    function paintWallet(){
      const b=wallet.balance(chain),allRows=wallet.history(chain,Infinity,{includeUnverified:true});
      paintWalletBalance(b);
      const transferRows=allRows.filter(x=>x.kind!=='minerado');
      const miningRows=allRows.filter(x=>x.kind==='minerado');
      const filtered=historyTab==='transferencias'?transferRows:miningRows;
      const visible=filtered.slice(0,historyPage);
      const sig=JSON.stringify([b.spendable,b.incoming,b.immature,b.travado,b.aguardando,b.bonded||0,chain.height,historyTab,historyPage,transferRows.length,miningRows.length,visible.map(x=>[x.txid,x.kind,x.height,x.value,x.confirmations])]);
      if(sig===previous)return;previous=sig;
      tabTransfers.classList.toggle('on',historyTab==='transferencias');
      tabMining.classList.toggle('on',historyTab==='mineracao');
      tabTransfers.textContent=`Transferências (${number(transferRows.length)})`;
      tabMining.textContent=`Mineração (${number(miningRows.length)})`;
      const nodes=visible.map(it=>h('button',{class:'wallet-entry',onclick:()=>{if(it.kind==='minerado'){ctx.scanBlock=chain.entryAt(it.height)?.hex;onNavigate('cadeia');}else{const channel=wallet.state.sent.find(s=>s.txidHex===it.txid)?.channel;ctx.transferRecord={txid:it.txid,value:it.value,kind:it.kind,receipt:'history',channel};onNavigate('transacao');}}},materialIcon(it.kind==='minerado'?'mine':it.kind==='enviado'?'send':it.kind==='destravado'?'retry':'receive',23),h('span',{},it.kind==='minerado'?'Bloco #'+number(it.height):confirmationLabel(chain,it.txid)),h('b',{},(it.kind==='enviado'?'−':'+')+number(it.value/100000000))));
      if(filtered.length>visible.length){
        nodes.push(h('button',{type:'button',class:'wallet-load-more',onclick:()=>{historyPage+=40;previous='';paintWallet();}},`Mostrar mais (${number(filtered.length-visible.length)} restantes)`));
      }
      if(!nodes.length)activity.replaceChildren(h('small',{class:'wallet-history-empty'},historyTab==='transferencias'?t('Nenhuma transferência ainda'):t('Nenhum bloco minerado ainda')));
      else activity.replaceChildren(...nodes);
    }
    const vault = buildSecurity(walletCleanup);
    const overview = h('div', { class: 'wallet-overview' },
      h('div', { class:'wallet-summary' }, h('div', { class:'wallet-balance-line' }, total, controls.element), sub, avisoDasRaizes(ctx, walletCleanup)),
      receiveAddressCard(ctx, walletCleanup), vault.overview);
    const history = h('div', { class: 'wallet-history' }, historyTabs, activity);
    const syncStatus = h('p', { class: 'wallet-miner-note', role: 'status' });
    const releaseStatus = h('p', { class: 'wallet-miner-note', role: 'status' });
    const reconnect = h('button', { class: 'wallet-menu-action', type: 'button', onclick: () => ctx.retryWalletSync() },
      materialIcon('retry', 20), t('Sincronizar agora'));
    const version = h('button', { class: 'wallet-menu-action', type: 'button', onclick: async () => {
      version.disabled = true;
      releaseStatus.textContent = t('Verificando a versão…');
      const result = await ctx.checkForRelease();
      if (!version.isConnected) return;
      const messages = {
        current: 'Você já está na versão mais recente.',
        available: 'Nova versão disponível. Tranque a carteira para atualizar.',
        offline: 'Conecte-se à internet para verificar a versão.',
      };
      releaseStatus.textContent = t(messages[result] ?? 'Não foi possível verificar a versão agora.');
      version.disabled = false;
    } }, svgIcon('download', 18), t('Verificar atualização'));
    const sync = h('div', { class:'wallet-menu-stack' }, syncStatus, reconnect, ctx.checkForRelease && [version, releaseStatus]);
    function paintSync() {
      reconnect.disabled = !navigator.onLine;
      if (!navigator.onLine || !ctx.net.connected) {
        syncStatus.textContent = t('Sem conexão com os relays · saldo local até o bloco #{height}', { height: number(chain.height) });
      } else if (ctx.walletChainCaughtUp() && !ctx.balanceSync?.updating && !wallet.rescanning && !wallet.state.needsRescan) {
        syncStatus.textContent = t('Carteira sincronizada até o bloco #{height}', { height: number(chain.height) });
      } else {
        syncStatus.textContent = t('Saldo local até o bloco #{height}', { height: number(chain.height) });
      }
    }

    const grid = h('nav', { class: 'wallet-menu-grid', 'aria-label': t('Menu da carteira') });
    const tools = h('div', { id: 'wallet-tools', class: 'wallet-tools', hidden: true });
    const project = h('div', { class: 'wallet-project-link', hidden: true });
    const temAbas = () => expoLigada || !!ctx.mercado?.nasceu;
    const menu = h('button', { class: 'wallet-menu-toggle', type: 'button', 'aria-controls': 'wallet-tools',
      'aria-expanded': 'false', onclick: () => tools.hidden ? showMenu() : showOverview() },
    materialIcon('menu', 19), t('Menu'));
    let currentItem = null;
    let projectEntry = null;
    let projectPanel = null;
    let recipients = new Map();
    let checkingProject = false;

    function showOverview() {
      vault.hidePhrase?.();
      tools.hidden = true;
      abasCarteira.hidden = !temAbas();
      trocaAba(false);
      menu.setAttribute('aria-expanded', 'false');
      menu.focus({ preventScroll: true });
      walletContent.scrollTop = 0;
    }
    function showMenu(focusItem = null) {
      overview.hidden = blokitas.hidden = abasCarteira.hidden = true;
      tools.hidden = false;
      vault.hidePhrase?.();
      currentItem = null;
      tools.replaceChildren(grid, project);
      menu.setAttribute('aria-expanded', 'true');
      walletContent.scrollTop = 0;
      (focusItem || grid.firstElementChild)?.focus({ preventScroll: true });
      void refreshProject();
    }
    function openSection(item, label, content) {
      currentItem = item;
      const backToMenu = h('button', { class: 'wallet-menu-back', type: 'button', onclick: () => showMenu(item) },
        materialIcon('receive', 16), t('Voltar ao menu'));
      tools.replaceChildren(backToMenu, h('h3', {}, label), content);
      walletContent.scrollTop = 0;
      backToMenu.focus({ preventScroll: true });
      paintSync();
    }
    function entry(label, icon, content) {
      const item = h('button', { class: 'wallet-menu-action wallet-menu-item', type: 'button',
        onclick: () => openSection(item, label, typeof content === 'function' ? content() : content) },
      materialIcon(icon, 24), h('span', {}, label));
      return item;
    }
    async function refreshProject() {
      if (checkingProject || tools.hidden || currentItem || !vault.security || wallet.locked) return;
      checkingProject = true;
      try {
        const owned = await projectRecipients(wallet);
        if (!tools.isConnected || wallet.locked) return;
        recipients = owned;
        if (!projectEntry && owned.size) {
          projectEntry = entry(t('Lotes de endereços do projeto'), 'pool', () => {
            projectPanel ??= projectAddressesPanel(ctx, walletCleanup, recipients);
            return projectPanel;
          });
          project.replaceChildren(projectEntry);
        }
        project.hidden = !owned.size;
      } catch { /* Mantém os atalhos comuns disponíveis se a lista não puder ser conferida. */ }
      finally { checkingProject = false; }
    }
    grid.append(
      entry(t('Movimentações'), 'clock', history),
      entry(t('Minerador do computador'), 'pickaxe', pcMinerPanel()),
      entry(t('Lista de endereços para receber'), 'file', receiveListPanel()),
      entry(t('Sincronizar carteira'), 'retry', sync));
    if (vault.rescan) grid.append(entry(t('Procurar moedas na cadeia'), 'stats', h('div', { class: 'wallet-menu-stack' },
      h('p', { class: 'wallet-miner-note' }, t('Faça uma busca adicional se faltar um pagamento depois da sincronização.')), vault.rescan)));
    if (vault.security) grid.append(entry(t('Segurança e backup'), 'shield', vault.security));

    // Aba Blokitas: enquanto nenhuma nasceu, mostra só lugares vagos. O desenho vem da página da exposição, num quadro isolado
    // (sandbox): ele não enxerga a carteira.
    const blokitas = h('div', { class: 'wallet-blokitas', hidden: true, role: 'tabpanel', 'aria-label': 'Blokitas' });
    const abaMoedas = h('button', { type: 'button', role: 'tab', class: 'wallet-tab on', 'aria-selected': 'true', onclick: () => trocaAba(false) }, 'BLUN');
    const abaBlokitas = h('button', { type: 'button', role: 'tab', class: 'wallet-tab', 'aria-selected': 'false', onclick: () => trocaAba(true) }, language().startsWith('pt') ? 'Blokitas' : 'Blokites');
    // A primeira pode nascer com a carteira aberta: as abas e a espera mudam sozinhas.
    const mudouArte = () => { if (tools.hidden) abasCarteira.hidden = !temAbas(); if (!blokitas.hidden && !!ctx.mercado?.nasceu !== !!painelBlokitas) trocaAba(true); };
    addEventListener('blokun:blokitas', mudouArte); walletCleanup.add(() => removeEventListener('blokun:blokitas', mudouArte));
    const abasCarteira = h('div', { class: 'wallet-main-tabs', role: 'tablist', hidden: !temAbas() }, abaMoedas, abaBlokitas);
    let painelBlokitas = null;
    function trocaAba(pecas) {
      vault.hidePhrase?.();
      overview.hidden = pecas;
      blokitas.hidden = !pecas;
      for (const [aba, ligada] of [[abaMoedas, !pecas], [abaBlokitas, pecas]]) { aba.classList.toggle('on', ligada); aba.setAttribute('aria-selected', String(ligada)); }
      walletContent.scrollTop = 0;
      // A espera sai quando a primeira nasce, e volta se um ramo da cadeia a levar embora.
      const nasceu = !!ctx.mercado?.nasceu;
      if (pecas && blokitas.children.length && nasceu !== !!painelBlokitas) { painelBlokitas = null; blokitas.replaceChildren(); }
      if (pecas && nasceu && !painelBlokitas) { painelBlokitas = blokitasPanel(ctx, walletCleanup, { autoriza: (titulo) => ctx.pedirSenha(titulo, walletCleanup) }); blokitas.replaceChildren(painelBlokitas.element); }
      else if (pecas && !blokitas.children.length) blokitas.append(
        // Prévias já desenhadas: sem quadro à parte e sem placa de vídeo, iguais em qualquer celular.
        h('div', { class: 'wallet-blokitas-vagas', 'aria-hidden': 'true' }, [10, 7, 9, 3, 6, 2].map((f) => h('span', {}, h('img', { src: `previas/${f}.webp`, width: 320, height: 320, alt: '', decoding: 'async' })))),
        h('b', {}, t('A primeira Blokita ainda não nasceu')),
        h('p', {}, t('Quando você achar um bloco depois da estreia, a sua Blokita aparece aqui.')),
        h('button', { type: 'button', class: 'wallet-menu-action', onclick: () => expoBtn.click() }, materialIcon('gem', 22), t('Ver a contagem')));
    }

    walletContent.replaceChildren(abasCarteira, overview, blokitas, tools);
    walletFooter.replaceChildren(menu);
    walletPanel.addEventListener('keydown', handleEscape);
    function handleEscape(event) {
      if (event.key !== 'Escape' || tools.hidden) return;
      event.stopPropagation();
      event.preventDefault();
      if (currentItem) showMenu(currentItem);
      else showOverview();
    }
    walletCleanup.add(() => walletPanel.removeEventListener('keydown', handleEscape));
    const paint = () => { paintWallet(); paintSync(); void refreshProject(); };
    paint();
    paintAddressStatus();
    walletCleanup.add(chain.onChange(paint));
    addEventListener('blokun:balance', paint);
    walletCleanup.add(() => removeEventListener('blokun:balance', paint));
    const paintNetwork = () => { paintWalletStatus(); paintSync(); };
    for (const event of ['online', 'offline', 'blokun:net']) {
      addEventListener(event, paintNetwork);
      walletCleanup.add(() => removeEventListener(event, paintNetwork));
    }
  }
  let pcMinerBusy = false;
  function createPoolDownloadButton(shortcut = false, note = null) {
    const label = t('Baixar minerador da pool (Windows)');
    const icon = [
      materialIcon('pickaxe', shortcut ? 14 : 27),
      h('span', { class: 'wallet-miner-arrow', 'aria-hidden': 'true' }, svgIcon('download', shortcut ? 8 : 12)),
    ];
    const button = h('button', {
      type: 'button', title: label, 'aria-label': label,
      class: shortcut ? 'universe-pool-download-shortcut' : 'wallet-menu-action',
    }, shortcut ? [
      h('span', { class: 'universe-pool-download-glyph', 'aria-hidden': 'true' }, icon),
      h('span', { class: 'universe-pool-download-caption' }, h('b', {}, t('Baixar Minerador')), h('small', {}, t('no seu PC · Windows'))),
    ] : [materialIcon('pickaxe', 20), label]);
    button.addEventListener('click', () => downloadPcMiner(button, true, note));
    return button;
  }

  async function downloadPcMiner(button, withProgram, note = null) {
    if (pcMinerBusy) return;
    if (wallet.locked) { toast(t('Destrave a carteira primeiro'), 'err'); return; }
    const owner = wallet.state;
    pcMinerBusy = true;
    button.disabled = true;
    if (withProgram) {
      button.setAttribute('aria-busy', 'true');
      if (note) note.textContent = t('Preparando download…');
    } else button.textContent = t('Gerando endereços…');
    try {
      const base = withProgram ? await downloadPoolBase(poolDownloadHash) : null;
      if (wallet.locked || owner !== wallet.state) throw new Error(t('Destrave a carteira primeiro'));
      const lines = await exportarEnderecosDeMineracao(wallet, chain, owner, { onProgress: (done, total) => { const msg = t('Gerando endereços ({done}/{total})…').replace('{done}', done.toLocaleString('pt-BR')).replace('{total}', total.toLocaleString('pt-BR')); if (note) note.textContent = msg; else if (!withProgram) button.textContent = msg; } });
      if (wallet.locked || owner !== wallet.state) throw new Error(t('Destrave a carteira primeiro'));
      const raizes = await wallet.linhasDasRaizesDaPool();
      if (wallet.locked || owner !== wallet.state) throw new Error(t('Destrave a carteira primeiro'));
      const file = ['# Blokun · endereços públicos de mineração', ...raizes, ...lines];
      if (base) {
        downloadBlob(poolZipWithAddresses(base, file), 'blokun-minerador-pool.zip');
        owner.pcMinerRegra = REGRA_POOL;
        const nextStep = t('Extraia o ZIP e abra minerar-pool.cmd.');
        if (note) note.textContent = nextStep;
        else toast(nextStep, 'ok');
      } else downloadBlob(new Blob([file.join('\r\n') + '\r\n'], { type: 'text/plain' }), 'enderecos.txt');
      owner.pcMiningExportSize = lines.length;
      owner.pcMinerRaizes = raizes.length;
      wallet.save();
      paintAddressStatus();
    } catch (error) {
      if (note) note.textContent = t('Windows · ZIP com 2.000 endereços');
      toast(t(error.message), 'err');
    } finally {
      pcMinerBusy = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (!withProgram) button.textContent = t('Baixar endereços (enderecos.txt)');
    }
  }

  // Quem já baixou o minerador ou copiou o comando antes da regra atual da pool: o programa antigo não avisa sozinho.
  function createMinerUpdate() {
    const text = h('p', {});
    const action = (icon, label, run) => {
      const button = h('button', { type: 'button' }, icon, label);
      button.addEventListener('click', () => run(button));
      return button;
    };
    const element = h('section', { class: 'miner-update', hidden: true, 'aria-label': t('Atualize seu minerador') },
      h('b', {}, t('Atualize seu minerador')), text,
      h('div', { class: 'miner-update-actions' },
        poolDownloadHash ? action(svgIcon('download', 14), t('Baixar de novo'), button => downloadPcMiner(button, true)) : '',
        linuxMinerDownloadHash ? action(svgIcon('copy', 14), t('Copiar comando da nuvem'), button => prepareServerCommand(button, null)) : '',
        action('', t('Já atualizei'), () => { if (wallet.locked) return; wallet.state.pcMinerRegra = REGRA_POOL; wallet.save(); paint(); })));
    function paint() {
      const owner = wallet.state;
      element.hidden = wallet.locked || !owner.pcMiningAddresses?.length || (owner.pcMinerRegra ?? 1) >= REGRA_POOL;
      if (element.hidden) return;
      // Quem parou antes da regra 2 já está fora; quem segue a 2 divide até o bloco da 3.
      const message = (owner.pcMinerRegra ?? 1) >= 2 && chain.height + 1 < ALTURA_REGRA_3
        ? t('Troque o programa do PC ou da nuvem antes do bloco #{height} para continuar dividindo com a pool.', { height: number(ALTURA_REGRA_3) })
        : t('Seu programa do PC ou da nuvem é antigo e já não divide com a pool. Baixe de novo ou copie o comando novo.');
      if (text.textContent !== message) text.textContent = message;
    }
    return { element, paint };
  }

  function createCloudShortcut() {
    const label = t('Minerar na nuvem: copiar comando para servidor Linux (vast.ai e similares)');
    const button = h('button', { type: 'button', title: label, 'aria-label': label, class: 'universe-pool-download-shortcut universe-cloud-shortcut' },
      h('span', { class: 'universe-pool-download-glyph', 'aria-hidden': 'true' }, materialIcon('terminal', 14),
        h('span', { class: 'wallet-miner-arrow' }, svgIcon('copy', 8))),
      h('span', { class: 'universe-pool-download-caption' }, h('b', {}, t('Minerar na Nuvem')), h('small', {}, t('servidor · vast.ai'))));
    button.addEventListener('click', () => prepareServerCommand(button, null));
    return button;
  }

  function downloadServerScript(command) {
    downloadBlob(new Blob(['#!/usr/bin/env bash\n', command, '\n'], { type: 'application/x-sh' }), 'minerar-blokun.sh');
  }

  function showServerCommand(text) {
    const title = t('Copie o comando e cole no terminal do servidor.');
    const input = h('textarea', { readonly: true, rows: 5, 'aria-label': title }, text);
    const dialog = h('dialog', { class: 'server-command-dialog', 'aria-label': title },
      h('p', {}, title), input,
      h('button', { type: 'button', class: 'link', onclick: () => downloadServerScript(text) }, t('Baixar script Linux')),
      h('button', { type: 'button', class: 'link', onclick: () => dialog.close() }, t('Fechar')));
    const remove = () => dialog.remove();
    cleanup.add(remove);
    dialog.addEventListener('close', () => { cleanup.delete(remove); remove(); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    input.select();
  }

  async function prepareServerCommand(button, note, { download = false } = {}) {
    if (pcMinerBusy) return;
    if (wallet.locked) { toast(t('Destrave a carteira primeiro'), 'err'); return; }
    const owner = wallet.state;
    pcMinerBusy = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    let raizes = [];
    try {
      const command = exportarEnderecosDeMineracao(wallet, chain, owner, { quantidade: SERVER_BATCH_COUNT, onProgress: (done, total) => { const msg = t('Gerando endereços ({done}/{total})…').replace('{done}', done.toLocaleString('pt-BR')).replace('{total}', total.toLocaleString('pt-BR')); if (note) note.textContent = msg; } }).then(async lines => {
        raizes = await wallet.linhasDasRaizesDaPool();
        if (wallet.locked || owner !== wallet.state) throw new Error(t('Destrave a carteira primeiro'));
        return serverMinerCommand(lines, linuxMinerDownloadHash, location.origin, raizes);
      });
      // WebKit requires a user gesture for clipboard.write, before address generation yields.
      let clipboard;
      if (!download && typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
        const content = command.then(text => new Blob([text], { type: 'text/plain' }));
        void content.catch(() => {});
        try {
          clipboard = navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]).then(() => true, () => false);
        } catch { /* use the text fallback */ }
      }
      const text = await command;
      const copied = !download && (await clipboard || await copyText(text, { notify: false }));
      if (wallet.locked || owner !== wallet.state) throw new Error(t('Destrave a carteira primeiro'));
      owner.pcMiningExportSize = SERVER_MINING_ADDRESS_COUNT;
      owner.pcMinerRaizes = raizes.length;
      owner.pcMinerRegra = REGRA_POOL;
      wallet.save();
      paintAddressStatus();
      if (download) {
        downloadServerScript(text);
        note.textContent = t('Envie minerar-blokun.sh para o servidor e execute bash minerar-blokun.sh.');
        return;
      }
      if (!copied) { showServerCommand(text); return; }
      const dica = t('Cole no terminal do servidor. O comando inclui 100 endereços públicos; para usar os 2.000, envie o enderecos.txt baixado ao servidor e inicie com --enderecos.');
      if (note) note.textContent = dica;
      else toast(dica, 'ok', 6000);
    } catch (error) {
      toast(t(error.message), 'err');
    } finally {
      pcMinerBusy = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }

  function serverMinerRow() {
    const note = h('p', { class: 'wallet-miner-note', role: 'status' }, t('Servidor Linux com placa NVIDIA · vast.ai e similares'));
    const label = t('Copiar comando para servidor');
    const button = h('button', { type: 'button', class: 'wallet-menu-action' }, materialIcon('terminal', 20), label);
    const script = h('button', { type: 'button', class: 'wallet-menu-action' }, svgIcon('download', 18), t('Baixar script Linux'));
    button.addEventListener('click', () => prepareServerCommand(button, note));
    script.addEventListener('click', () => prepareServerCommand(script, note, { download: true }));
    return h('div', { class: 'wallet-menu-stack' }, button, script, note);
  }

  // Lista de endereços novos desta carteira, em ordem (ex.: continuação da lista da taxa da pool).
  // Só endereços públicos; 150 por vez, abaixo da janela de 250 endereços vazios da restauração.
  let receiveListBusy = false;
  function receiveListPanel() {
    const total = 150;
    const note = h('p', { class: 'wallet-miner-note', role: 'status' }, t('Gera 150 endereços públicos desta carteira. Use em ordem: cada endereço recebe uma vez.'));
    const button = h('button', { type: 'button', class: 'wallet-menu-action' }, svgIcon('download', 18), t('Gerar lista (150 endereços)'));
    button.addEventListener('click', async () => {
      if (receiveListBusy || wallet.locked) return;
      receiveListBusy = true; button.disabled = true;
      try {
        const lines = [];
        for (let done = 0; done < total; done++) {
          lines.push(await addressToText(await wallet.newAddress('lista-exportada')));
          if (done % 10 === 9) note.textContent = t('Gerando {done} de {total}…', { done: done + 1, total });
        }
        wallet.save();
        downloadBlob(new Blob([lines.join('\n') + '\n'], { type: 'text/plain' }), 'enderecos-lista.txt');
        note.textContent = t('Lista pronta: enderecos-lista.txt');
      } catch (error) { toast(t(error.message), 'err'); }
      finally { receiveListBusy = false; button.disabled = false; }
    });
    return h('div', { class: 'wallet-menu-stack' }, note, button);
  }

  function pcMinerPanel() {
    const note = h('p', { class: 'wallet-miner-note', role: 'status' }, t('Windows · ZIP com 2.000 endereços'));
    const addresses = h('button', { type: 'button', class: 'wallet-menu-action' }, svgIcon('download', 18), t('Baixar endereços (enderecos.txt)'));
    addresses.addEventListener('click', () => downloadPcMiner(addresses, false));
    return h('div', { class: 'wallet-menu-stack wallet-miner' }, walletAddressStatus,
      poolDownloadHash ? [createPoolDownloadButton(false, note), note] : '',
      linuxMinerDownloadHash ? serverMinerRow() : '',
      addresses);
  }
  commands.addEventListener('toggle',()=>{if(commands.open)closeWallet();else localBlocks.open=false;});
  async function toggleMining(viaPool=false){
    if(disposed||wallet.locked||document.hidden)return;
    // sem viaPool = solo (só por escolha da pessoa)
    if(!viaPool&&miner.pool&&!miner.running&&!miningBusy)miner.usarPool(null);
    if(miningBusy){miningIntent++;miningBusy=false;miner.stop();refresh();return;}
    if(miner.running){miner.stop();refresh();return;}
    miningBusy=true;miningError='';const token=++miningIntent;refresh();
    try{
      const prontaCadeia=await esperarCadeia(()=>disposed||token!==miningIntent||wallet.locked,false);
      if(!prontaCadeia)return;
      if(disposed||token!==miningIntent||wallet.locked||document.hidden)return;
      await miner.start({ threads: miningThreads() });
    }catch(e){miningError=e.message;miner.stop();}
    finally{if(token===miningIntent){miningBusy=false;refresh();invalidate();}}
  }
  root.blokunOpen=id=>{if(id==='luz'||id==='cofre')toggleWallet(true);else closeWallet();};
  const heroBrand = h('div', { class: 'universe-hero-brand', 'aria-hidden': 'true' },
    h('strong', {}, h('span', { class: 'universe-hero-logo', html: logoSVG(36) }), 'Blokun'),
    h('small', {}, t('protocolo monetário pós-quântico')));
  // O bloco zero da rede oficial é fechado minutos antes da abertura (com o último bloco do Bitcoin,
  // que ninguém sabe antes): quem abriu o app mais cedo recarrega sozinho para pegar essa versão.
  async function reloadIfNewBuild(){
    try{
      const mine=document.querySelector('meta[name="blokun-build"]')?.content;if(!mine)return;
      const html=await (await fetch(location.pathname+'?v='+Date.now(),{cache:'no-store'})).text();
      const live=html.match(/<meta name="blokun-build" content="([a-f0-9]+)"/)?.[1];
      if(live&&live!==mine)location.reload();
    }catch{}
  }
  // Contagem até a abertura da rede: a mineração só libera na hora marcada, sozinha.
  const launchTime=h('strong',{}),launchAt=new Date(chain.net.genesisTime*1000);
  const launch=h('div',{class:'universe-launch',role:'timer','aria-live':'off',hidden:true},h('small',{},t('a rede abre em')),launchTime,
    h('small',{},launchAt.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})+' às '+launchAt.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})));
  const tickLaunch=()=>{const s=launchWait(chain.net);launch.hidden=!s;mine.disabled=!!s;root.classList.toggle('pre-launch',!!s);
    if(s){const p=n=>String(n).padStart(2,'0');launchTime.textContent=`${p(Math.floor(s/3600))}:${p(Math.floor(s/60)%60)}:${p(s%60)}`;}
    else if(launchTimer){clearInterval(launchTimer);launchTimer=0;refresh();void reloadIfNewBuild();}
    if(s&&s%300===0)void reloadIfNewBuild();};
  let launchTimer=launchWait(chain.net)?setInterval(tickLaunch,1000):0;tickLaunch();
  cleanup.add(()=>{if(launchTimer)clearInterval(launchTimer);});
  const foot=h('div',{class:'universe-foot'},
    h('div',{class:'universe-official'},officialLinks(),h('small',{},AVISO_LISTAGEM)));
  root.append(canvas,heroBrand,launch,top,details,miningActions,foot,dock,walletPanel,poolCard);
  cleanup.add(()=>{miningIntent++;closeWallet();});
  function refreshConnection() {
    const overInternet = navigator.onLine && !!ctx.net.verifiedTip && chain.trabalhoSuficiente;
    const message = overInternet ? t('Verificado via internet') : t('Sincronização pendente');
    if (verification.textContent !== message) verification.textContent = message;
    verification.dataset.verified = String(overInternet);
    internet.dataset.verified = verification.dataset.verified;
    const enabled = ctx.net.running;
    internet.setAttribute('aria-checked', String(enabled));
    internet.title = enabled ? t('Desligar a internet do Blokun') : t('Ligar a internet do Blokun');
    homeBalanceControls.refresh();
  }
  function paintBalance() {
    const bal = wallet.balance(chain);
    const formatted = (bal.spendable / 100000000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    const value = balanceText(ctx, bal.spendable, formatted);
    if (balance.textContent !== value) balance.textContent = value;
    const detail = ctx.balanceHidden ? '' : [bal.incoming?number(bal.incoming/100000000)+' BLUN pendentes':'',bal.immature?number(bal.immature/100000000)+' BLUN em maturação':'',...notasDoSaldo(bal)].filter(Boolean).join(' · ');
    if (pending.textContent !== detail) pending.textContent = detail;
  }
  const updateBalance = () => { paintBalance(); homeBalanceControls.refresh(); };
  addEventListener('blokun:balance', updateBalance);
  cleanup.add(() => removeEventListener('blokun:balance', updateBalance));
  updateBalance();
  refreshConnection();
  for (const event of ['online', 'offline', 'blokun:net']) {
    addEventListener(event, refreshConnection);
    cleanup.add(() => removeEventListener(event, refreshConnection));
  }
  if(!g){root.classList.add('no-canvas');details.textContent=t('Visualização indisponível. Use Carteira ou Operações.');return root;}
  const tiles=new Map();
  const fundoDeBlocos = new BlockNetwork();
  const cached=(map,key,create,max)=>{if(map.has(key))return map.get(key);const v=create(key);map.set(key,v);if(map.size>max)map.delete(map.keys().next().value);return v;};
  const show=b=>{
    selected=b.id;
    const material=surface(192,192);material.className='universe-material';material.setAttribute('aria-hidden','true');
    material.getContext('2d').drawImage(cached(tiles,b.id,k=>texture(k,b.candidate),24),0,0);
    details.replaceChildren(material,h('div',{class:'universe-detail-copy'},h('b',{},'Bloco #'+number(b.height)),h('span',{},b.candidate?t('Candidato local · ainda não minerado'):t('Validado na cadeia local')),h('small',{},b.txs+' transações'),b.hash?h('code',{title:b.hash},b.hash):null,b.hash?h('button',{class:'universe-link',onclick:()=>{ctx.scanBlock=b.hash;onNavigate('cadeia');}},t('Abrir no Scan ›')):null),h('button',{class:'universe-detail-close','aria-label':t('Fechar detalhes'),onclick:()=>{selected=null;details.replaceChildren();}},'×'));
  };
  function refresh(){
    if(disposed||document.hidden)return;
    refreshConnection();
    paintAddressStatus();
    const next=sceneBlocks(chain,miner),sig=sceneSignature(next);
    paintBalance();
    if(sig!==signature){blocks=next;signature=sig;
      if(selected){const b=blocks.find(x=>x.id===selected);if(b)show(b);else{selected=null;details.replaceChildren();}}
      list.replaceChildren(...blocks.filter(b=>!b.candidate).map(b=>h('button',{onclick:()=>{commands.open=false;show(b);}},'#'+number(b.height),h('span',{},b.height===0?t('Gênese'):t('Validado')))));
      invalidate();
    }
    const active=!!(miner.running&&miner.workers?.length);const currentRate=active?Math.round(miner.hashrate||0):0;
    const pressed=!!(miner.running||miningBusy||poolBusy||esperaPool);mine.setAttribute('aria-pressed',String(pressed));mine.title=pressed?t('Pausar mineração'):t('Iniciar mineração');root.classList.toggle('mining-active',active);
    // Minerando: chip pequeno logo abaixo do bloco (quadradinho girando + tentativas passando).
    if(active&&!miningError){
      if(!msChip.isConnected)mineState.replaceChildren(msChip);
      const lab=(miner.pool?t('pool'):t('solo'))+' · '+number(currentRate)+' H/s';if(msLabel.textContent!==lab)msLabel.textContent=lab;
      mineState.title=miner.pool?t('Minerando na pool'):t('Minerando sozinho');
    }else{
      const indication=miningError||(miningBusy?'Preparando…':miner.running?t('Preparando bloco…'):'');
      if(msChip.isConnected||mineState.textContent!==indication)mineState.textContent=indication;
    }
  }
  function resize(){
    if(disposed)return;
    // Never allocate a one-pixel canvas from a detached or transitional element.
    const rect=canvas.getBoundingClientRect();
    if(rect.width<16||rect.height<16)return;
    w=rect.width;hh=rect.height;
    topoDoRodape=foot.getBoundingClientRect().top-rect.top;
    fundoDoMenu=tools.getBoundingClientRect().bottom-rect.top;
    dpr=Math.min(window.devicePixelRatio||1,1.5*quality,Math.sqrt(1250000/(w*hh)));
    const bw=Math.max(1,Math.round(w*dpr)),bh=Math.max(1,Math.round(hh*dpr));
    if(canvas.width!==bw||canvas.height!==bh){canvas.width=bw;canvas.height=bh;}
    g.setTransform(bw/w,0,0,bh/hh,0,0);invalidate();
  }
  function change(v){if(!Number.isFinite(v))return;target=Math.max(-1e9,Math.min(1e9,target+v));invalidate();}
  function invalidate(){dirty=true;if(!raf&&!disposed&&!document.hidden)raf=requestAnimationFrame(tick);}
  function draw(){
    if(w<16||hh<16)return;
    const start=performance.now(),q=zoom/Math.log(4),index=Math.floor(q),f=q-index;
    const side=hh<=470&&w>hh?240:0,compacto=w<768||!!side;
    // Reserva espaço abaixo da marca para os controles e para o aviso de atualização.
    const aviso=minerUpdate.element.hidden?0:Math.max(0,minerUpdate.element.offsetHeight-(w<768?44:62));
    const alto=side?56:compacto?Math.min(190,hh*.225):Math.min(104,hh*.15);
    const baixo=(side?Math.min(hh-30,topoDoRodape-24):compacto?Math.min(hh-236,topoDoRodape-126):hh-(hh<620?218:244))-aviso;
    const marca=Math.max(60,baixo-alto),cx=(w-side)*.5,cy=alto+marca*.5;
    const escala=1+.12*Math.sin(f*Math.PI);
    const raio=compacto
      ? Math.max(30,Math.min(marca*(side?.3:.26),(w-side)*.175,96))*escala
      : Math.min(130,Math.max(30,Math.min(marca*.4,w*.175))*escala);
    g.clearRect(0,0,w,hh);
    const now=performance.now(),active=!!(miner.running&&miner.workers?.length);
    const parado = reduced();
    if (!compacto) {
      fundoDeBlocos.draw(g, w, hh, now, {
        px, py,
        scale: Math.exp(Math.max(-1, Math.min(1, zoom)) * .3),
        opacity: .72,
        active,
        still: parado,
      });
    }
    const ox=cx+wrap(px*.22+w/2,w)-w/2,oy=cy+wrap(py*.22+hh/2,hh)-hh/2;
    const achou=foundAt&&!parado?Math.max(0,1-(now-foundAt)/1800):0;
    desenharMarca(g,{x:ox,y:oy,R:raio,dpr,agora:now,minerando:miningBlend,achou,parado});
    {const below=Math.max(oy+raio+(compacto?raio*.1+10:14),!side&&w<768&&!minerUpdate.element.hidden?fundoDoMenu+2:0);const L=Math.round(ox)+'px',T=Math.round(below)+'px';
      if(miningActions.style.top!==T||miningActions.style.left!==L){miningActions.style.left=L;miningActions.style.top=T;}
      if(poolDownloadShortcut) {
        const meia = Math.max(36, (poolDownloadShortcut.offsetWidth || 300) / 2 + 8);
        const fits = ox > meia && ox < w - meia && below >= 0 && below + (rewardState.childElementCount ? 138 : 114) < hh - (side ? 16 : 100);
        if(poolDownloadShortcut.hidden === fits) poolDownloadShortcut.hidden = !fits;
      }
      if(active){const dt=msUltimo?Math.min(1000,now-msUltimo):0;msTentativas+=(miner.hashrate||0)*dt/1000;if(now-msPintado>120){msPintado=now;msNums.textContent=Math.floor(msTentativas).toString().padStart(7,'0');}}
      msUltimo=active?now:0;}
    canvas.dataset.visualBlocks='0';
    canvas.dataset.chainHeight=String(chain.height);
    canvas.dataset.depth=String(index);
    if(foundAt&&now-foundAt>=1800)foundAt=0;
    if(foundHeight!==null&&now-Number(rewardState.dataset.at||0)>3600){rewardState.replaceChildren();foundHeight=null;}
    const cost=performance.now()-start;if(cost>25){slow++;fast=0;}else if(cost<9){fast++;slow=0;}else{slow=fast=0;}
    if(slow>=5&&quality>.55){slow=0;quality=Math.max(.55,quality-.15);resize();}else if(fast>=120&&quality<1){fast=0;quality=Math.min(1,quality+.1);resize();}
  }
  function tick(t){raf=0;if(disposed||document.hidden)return;
    const moving=Math.abs(target-zoom)>.001||Math.abs(gx-px)>.04||Math.abs(gy-py)>.04;
    if(moving){const f=reduced()?1:1-Math.exp(-Math.min(80,Math.max(16,t-last))/65);zoom+=(target-zoom)*f;px+=(gx-px)*f;py+=(gy-py)*f;dirty=true;}
    const mining=!!(miner.running&&miner.workers?.length),goal=mining?1:0;
    miningBlend=reduced()?goal:miningBlend+(goal-miningBlend)*.12;
    if(Math.abs(goal-miningBlend)<.005)miningBlend=goal;
    const animation=!reduced()||foundHeight!==null;
    if((dirty||animation)&&t-last>=32){last=t;dirty=false;draw();}
    if(dirty||moving||animation)raf=requestAnimationFrame(tick);
  }
  const pts=new Map();let dist=0;
  const distance=()=>{const [a,b]=pts.values();return Math.hypot(a.x-b.x,a.y-b.y);};
  canvas.addEventListener('pointerdown',e=>{if(pts.size>=2)return;pts.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture?.(e.pointerId);if(pts.size===2)dist=distance();});
  canvas.addEventListener('pointermove',e=>{const p=pts.get(e.pointerId);if(!p)return;const dx=e.clientX-p.x,dy=e.clientY-p.y;pts.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pts.size===2){const d=distance();if(d>0&&dist>0)change(Math.log(d/dist));dist=d;}else{gx+=dx;gy+=dy;invalidate();}});
  for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,e=>{
    pts.delete(e.pointerId);dist=pts.size===2?distance():0;
  });
  canvas.addEventListener('wheel',e=>{e.preventDefault();change(Math.max(-1.2,Math.min(1.2,-e.deltaY*.002)));},{passive:false});
  canvas.addEventListener('keydown',e=>{if(['+','=','-'].includes(e.key)){e.preventDefault();change(e.key==='-'?-.65:.65);}else if(e.key==='Home'){e.preventDefault();target=zoom=px=py=gx=gy=0;invalidate();}else if(e.key.startsWith('Arrow')){e.preventDefault();gx+=e.key==='ArrowLeft'?45:e.key==='ArrowRight'?-45:0;gy+=e.key==='ArrowUp'?45:e.key==='ArrowDown'?-45:0;invalidate();}});
  const visibility=()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;}else{refresh();invalidate();}};
  const timer=setInterval(()=>{refresh();const r=canvas.getBoundingClientRect();if(Math.abs(r.width-w)>1||Math.abs(r.height-hh)>1)resize();},1000),off=chain.onChange(refresh);
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(resize):null;observer?.observe(canvas);
  document.addEventListener('visibilitychange',visibility);window.addEventListener('resize',resize);
  cleanup.add(()=>{disposed=true;observer?.disconnect();clearInterval(timer);off();cancelAnimationFrame(raf);window.removeEventListener('resize',resize);document.removeEventListener('visibilitychange',visibility);tiles.clear();});
  miner.h={onTemplate:()=>{problemaEnderecos='';refresh();invalidate();},onRate:()=>{invalidate();},onFound:(r,tpl)=>{if(r.status==='aceito'){foundAt=performance.now();foundHeight=tpl.height;rewardState.dataset.at=String(foundAt);rewardState.replaceChildren(materialIcon('check',18),h('span',{},'Bloco #'+number(tpl.height)+' minerado'));}refresh();invalidate();},onStop:()=>{refresh();invalidate();refreshPool();},
    onShare:(res)=>{if(res.bloco){foundAt=performance.now();rewardState.dataset.at=String(foundAt);rewardState.replaceChildren(materialIcon('check',18),h('span',{},t('A pool achou um bloco!')));toast(t('Bloco da pool! Seu pagamento entra em maturação'),'ok');}
      else if(!res.parte&&res.motivo)console.warn('[Blokun/pool] parte recusada:',res.motivo);refreshPool();refresh();},
    onError:(e)=>{if(e.message===PAUSA_ENDERECOS||e.message===LIMITE_RESTAURACAO)problemaEnderecos=e.message;const daPool=!!miner.pool&&!problemaEnderecos;if(!daPool)toast(t(e.message),'err');refreshPool();
      // a pool falhou com a mineração ligada: volta para ela sozinho, em vez de deixar o aparelho parado
      if(daPool)setTimeout(()=>{if(!disposed&&!miner.running&&!miningBusy&&!poolBusy&&!esperaPool)void insistirNaPool();},1500);}};
  cleanup.add(()=>{miner.h={};});
  refresh();requestAnimationFrame(()=>{if(!disposed)resize();});
  return root;
}
