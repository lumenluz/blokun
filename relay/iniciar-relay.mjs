import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 7777);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválida.');
const origin = `http://127.0.0.1:${port}`;
const env = {
  ...process.env, HOST: '127.0.0.1', PORT: String(port), POOL: '1', POW_VERIFY: '1',
  DB: process.env.DB || join(root, 'dados', 'relay.db'),
};

async function lerSaude() {
  try {
    const res = await fetch(`${origin}/saude`, { signal: AbortSignal.timeout(700) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

if (await lerSaude()) throw new Error(`Já existe um serviço em ${origin}/saude. Verifique a janela do relay em execução.`);

const relay = spawn(process.execPath, ['--no-warnings', 'server.mjs'], { cwd: root, env, stdio: 'inherit' });
const relayExit = new Promise((resolve) => relay.once('close', (code, signal) => resolve({ code, signal })));
let erroDoRelay;
relay.once('error', (error) => { erroDoRelay = error; });
let tunnel, tempDir;
const finalizar = () => { tunnel?.kill(); relay.kill(); };
process.once('SIGINT', finalizar);
process.once('SIGTERM', finalizar);

try {
  let saude;
  const limite = Date.now() + 45_000;
  while (Date.now() < limite && !erroDoRelay && relay.exitCode === null && relay.signalCode === null) {
    saude = await lerSaude();
    if (saude?.ok) break;
    await setTimeout(250);
  }
  if (!saude?.pool?.ativa || !saude.pool.verificaPoW) {
    throw erroDoRelay || new Error(`O relay da pool não ficou pronto em ${origin}/saude. Confira o primeiro erro acima e a instalação do Argon2id.`);
  }
  console.log(`Relay pronto · ${saude.rede} · ${saude.pool.partes} partes e ${saude.pool.listas} listas no banco`);

  let config = join(root, 'tunel.yml');
  if (existsSync(config)) {
    // Corrige a rota em uma cópia temporária, preservando as credenciais e o YAML do operador.
    const yaml = readFileSync(config, 'utf8');
    const local = new RegExp(`^(\\s*service:\\s*['"]?)http://(?:localhost|\\[::1\\]):${port}(?=['"]?\\s*(?:#|$))`, 'gm');
    const efetivo = yaml.replace(local, `$1${origin}`);
    if (efetivo !== yaml) {
      tempDir = mkdtempSync(join(tmpdir(), 'blokun-tunel-'));
      config = join(tempDir, 'tunel.yml');
      writeFileSync(config, efetivo, { mode: 0o600 });
      console.log(`Rota local do túnel ajustada para ${origin} nesta execução.`);
    }
    tunnel = spawn('cloudflared', ['tunnel', '--protocol', 'http2', '--config', config, 'run', 'blokun-relay2'], { cwd: root, stdio: 'inherit' });
    tunnel.on('error', (error) => console.error('Falha ao abrir o Cloudflare Tunnel:', error.message));
    tunnel.on('exit', (code) => {
      if (code) console.error(`O túnel saiu com código ${code}. Confira a janela acima e o /saude público.`);
    });
  } else {
    console.log('tunel.yml ausente. O relay está disponível neste computador.');
  }
  const { code, signal } = await relayExit;
  process.exitCode = code ?? (signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : 1);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  finalizar();
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}
