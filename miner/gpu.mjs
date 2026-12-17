// Blokun Official Miner · motor de placa de vídeo NVIDIA.
//
// O motor (gpu/blokun-gpu[.exe], montado pelo CI a partir de miner/gpu/, licença Apache-2.0, baseado no
// BlunMiner de gacanga) só calcula hashes: recebe o cabeçalho e o alvo, devolve o cabeçalho com o nonce que
// achou. Ele não sabe quem recebe a recompensa, não lê arquivos e não acessa a internet. Todo resultado é
// conferido de novo aqui, com o Argon2id oficial da rede, antes de ir para a pool.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const HEX = /^[0-9a-f]+$/;

/**
 * Confere um resultado do motor antes de usar: só os 8 bytes do nonce (73 a 80) podem mudar e o hash,
 * calculado de novo com o Argon2id oficial (hashFn), tem de atingir o alvo. Devolve { ok, hash, motivo }.
 */
export async function conferirResultado(enviado, recebido, alvo, hashFn, atinge) {
  if (!(recebido instanceof Uint8Array) || recebido.length !== enviado.length) return { ok: false, motivo: 'tamanho do cabeçalho' };
  for (let i = 0; i < 73; i++) if (recebido[i] !== enviado[i]) return { ok: false, motivo: 'cabeçalho alterado' };
  const hash = new Uint8Array(await hashFn(recebido));
  if (!atinge(hash, alvo)) return { ok: false, motivo: 'não atinge o alvo no Argon2id oficial' };
  return { ok: true, hash };
}

export function caminhoDoMotor(dir) {
  const nome = process.platform === 'win32' ? 'blokun-gpu.exe' : 'blokun-gpu';
  return join(dir, 'gpu', nome);
}

function ambiente(gpus) {
  const env = { ...process.env, CUDA_DEVICE_ORDER: 'PCI_BUS_ID' };
  if (gpus && gpus !== 'all') env.CUDA_VISIBLE_DEVICES = gpus;
  return env;
}

export function validarGpus(texto) {
  const g = String(texto ?? 'all').replace(/\s+/g, '').toLowerCase();
  if (g === 'all' || g === '') return 'all';
  if (!/^\d{1,2}(,\d{1,2}){0,31}$/.test(g)) throw new Error('--gpus aceita all ou números separados por vírgula, como 0,1,3.');
  return g;
}

/** Confere logo no início se há placa NVIDIA utilizável (lista as placas ou explica o problema). */
export function conferirPlacas(motor, gpus) {
  if (!existsSync(motor)) throw new Error('Motor de placa de vídeo não encontrado: ' + motor);
  if (process.platform !== 'win32') { try { chmodSync(motor, 0o755); } catch { /* somente leitura */ } }
  const r = spawnSync(motor, ['--list'], { env: ambiente(gpus), encoding: 'utf8', timeout: 60_000 });
  const linhas = `${r.stdout || ''}${r.stderr || ''}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const placas = linhas.filter((l) => l.startsWith('GPU '));
  if (r.status !== 0 || !placas.length) {
    const motivo = linhas.find((l) => l.startsWith('ERR'))?.replace(/^ERR\s*/, '') || 'nenhuma placa encontrada';
    throw new Error('Nenhuma placa NVIDIA utilizável (' + motivo + '). Instale o driver da NVIDIA ou use minerar-pool para minerar com o processador.');
  }
  return placas;
}

/** Comandos de uma vez só do motor: --list, --test, --bench N. Mostra a saída na tela. */
export function rodarComando(motor, args, gpus) {
  if (!existsSync(motor)) throw new Error('Motor de placa de vídeo não encontrado: ' + motor);
  if (process.platform !== 'win32') { try { chmodSync(motor, 0o755); } catch { /* somente leitura */ } }
  return spawnSync(motor, args, { env: ambiente(gpus), stdio: 'inherit' }).status ?? 1;
}

/**
 * Motor em funcionamento. trabalho(id, cabecalho81, alvo32) envia um trabalho; ocioso() pausa.
 * onAchou(id, cabecalho) recebe cada candidato (sempre conferir antes de usar).
 */
export class MotorGpu {
  constructor(motor, { gpus = 'all', lanes = 0, log = () => {}, onAchou }) {
    if (!existsSync(motor)) throw new Error('Motor de placa de vídeo não encontrado: ' + motor);
    if (process.platform !== 'win32') { try { chmodSync(motor, 0o755); } catch { /* somente leitura */ } }
    this.motor = motor; this.gpus = gpus; this.lanes = lanes; this.log = log; this.onAchou = onAchou;
    this.placas = new Map(); this.total = 0; this.ultimo = null; this.parando = false; this.reinicios = 0;
    this._abrir();
  }

  _abrir() {
    const args = this.lanes > 0 ? ['--lanes', String(this.lanes)] : [];
    const proc = spawn(this.motor, args, { env: ambiente(this.gpus), stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc; this.total = 0;
    proc.stdin.on('error', () => {});
    const linhas = (stream) => createInterface({ input: stream }).on('line', (l) => this._linha(l.trim()));
    linhas(proc.stdout); linhas(proc.stderr);
    proc.on('exit', (code) => {
      if (this.proc !== proc) return;
      this.proc = null; this.total = 0;
      if (this.parando) return;
      this.reinicios++;
      const espera = Math.min(60_000, 2000 * this.reinicios);
      this.log(`Motor da placa parou (código ${code}). Reiniciando em ${Math.round(espera / 1000)} s…`);
      setTimeout(() => { if (!this.parando) { this._abrir(); if (this.ultimo) this._enviar(this.ultimo); } }, espera);
    });
  }

  _enviar(linha) { try { this.proc?.stdin.write(linha + '\n'); } catch { /* motor reiniciando */ } }

  _linha(l) {
    const [tipo, ...resto] = l.split(' ');
    if (tipo === 'TOTAL') { this.total = Number(resto[0]) || 0; return; }
    if (tipo === 'RATE') { const p = this.placas.get(resto[0]); if (p) p.hs = Number(resto[1]) || 0; return; }
    if (tipo === 'READY') {
      const m = /^(\d+) (.+?) lanes=(\d+) bus=(\S+)/.exec(resto.join(' '));
      if (m) { this.placas.set(m[1], { id: m[1], nome: m[2], lanes: Number(m[3]), bus: m[4], hs: 0 }); this.log(`Placa ${m[1]}: ${m[2]} · ${m[3]} hashes em paralelo`); }
      this.reinicios = 0;
      return;
    }
    if (tipo === 'FOUND') {
      const [id, cab] = resto;
      if (id && cab && cab.length === 162 && HEX.test(cab)) this.onAchou?.(id, Uint8Array.from(Buffer.from(cab, 'hex')));
      return;
    }
    if (tipo === 'ERR') { this.log('Motor da placa: ' + resto.join(' ')); return; }
    if (tipo === 'LOG') { this.log('Motor da placa: ' + resto.join(' ')); }
  }

  trabalho(id, cabecalho, alvo) {
    if (cabecalho.length !== 81 || alvo.length !== 32) throw new Error('trabalho inválido para o motor');
    this.ultimo = `JOB ${id} ${Buffer.from(cabecalho).toString('hex')} ${Buffer.from(alvo).toString('hex')}`;
    this._enviar(this.ultimo);
  }

  ocioso() { this.ultimo = null; this._enviar('IDLE'); }

  parar() {
    this.parando = true;
    this._enviar('QUIT');
    const p = this.proc;
    setTimeout(() => { try { p?.kill(); } catch { /* já saiu */ } }, 3000).unref?.();
  }
}
