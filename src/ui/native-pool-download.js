const ZIP_NAME = 'blokun-minerador-pool-windows-x64.zip';
export const MINING_ADDRESS_COUNT = 2000; // 20 listas de 100: a pool troca de lista guardando endereços para a cauda da janela
export const SERVER_MINING_ADDRESS_COUNT = 100;
export const SERVER_BATCH_COUNT = 300; // chaves geradas para o comando da nuvem, que usa 100: não faz esperar pelas 2.000 do download

export function poolZipChecksum() {
  const hash = document.querySelector('meta[name="blokun-pool-zip-sha256"]')?.content;
  return location.protocol !== 'file:' && /^[a-f0-9]{64}$/.test(hash ?? '') ? hash : null;
}

export async function downloadPoolBase(checksum) {
  const response = await fetch(new URL(ZIP_NAME, document.baseURI), { cache: 'no-store' });
  if (!response.ok) throw new Error('Download do minerador indisponível. Tente novamente.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const actual = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== checksum) throw new Error('A versão do minerador mudou. Recarregue a página e tente novamente.');
  return bytes;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Appends the one local address file to the standard ZIP produced by the release builder. */
export function poolZipWithAddresses(base, lines) {
  const view = new DataView(base.buffer, base.byteOffset, base.byteLength);
  const end = base.length - 22;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50 || view.getUint32(end + 4, true) !== 0
    || view.getUint16(end + 20, true) !== 0) throw new Error('Pacote do minerador inválido.');
  const count = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  const directoryOffset = view.getUint32(end + 16, true);
  if (count >= 65534 || count !== view.getUint16(end + 8, true) || directoryOffset + directorySize !== end) {
    throw new Error('Índice do pacote do minerador inválido.');
  }

  const encoder = new TextEncoder();
  const name = encoder.encode('miner/enderecos.txt');
  const data = encoder.encode(lines.join('\r\n') + '\r\n');
  const crc = crc32(data);

  const local = new Uint8Array(30 + name.length);
  const localView = new DataView(local.buffer);
  localView.setUint32(0, 0x04034b50, true);
  localView.setUint16(4, 20, true);
  localView.setUint16(12, 33, true);
  localView.setUint32(14, crc, true);
  localView.setUint32(18, data.length, true);
  localView.setUint32(22, data.length, true);
  localView.setUint16(26, name.length, true);
  local.set(name, 30);

  const central = new Uint8Array(46 + name.length);
  const centralView = new DataView(central.buffer);
  centralView.setUint32(0, 0x02014b50, true);
  centralView.setUint16(4, 20, true);
  central.set(local.subarray(4, 30), 6);
  centralView.setUint32(42, directoryOffset, true);
  central.set(name, 46);

  const footer = base.slice(end);
  const footerView = new DataView(footer.buffer);
  footerView.setUint16(8, count + 1, true);
  footerView.setUint16(10, count + 1, true);
  footerView.setUint32(12, directorySize + central.length, true);
  footerView.setUint32(16, directoryOffset + local.length + data.length, true);
  return new Blob([base.subarray(0, directoryOffset), local, data, base.subarray(directoryOffset, end), central, footer],
    { type: 'application/zip' });
}

export const LINUX_PACKAGE = 'blokun-official-miner-linux-x64.tar.gz';

export function linuxMinerChecksum() {
  const hash = document.querySelector('meta[name="blokun-linux-miner-sha256"]')?.content;
  return location.protocol !== 'file:' && /^[a-f0-9]{64}$/.test(hash ?? '') ? hash : null;
}

/**
 * Comando de uma linha para servidor Linux (vast.ai e afins): baixa o pacote oficial, confere o SHA-256
 * publicado no site, grava só os endereços PÚBLICOS desta carteira e começa a minerar com a placa.
 * Nenhuma chave ou palavra vai junto. Pode ser colado de novo: mantém o estado salvo do minerador.
 */
export function serverMinerCommand(lines, checksum, origin = 'https://blokun.org', raizes = []) {
  if (!/^[a-f0-9]{64}$/.test(checksum ?? '')) throw new Error('Pacote do minerador indisponível.');
  const addresses = lines.filter((line) => line.startsWith('blk1') || line.startsWith('tblk1'));
  if (addresses.length < SERVER_MINING_ADDRESS_COUNT || addresses.length > MINING_ADDRESS_COUNT || new Set(addresses).size !== addresses.length
    || addresses.some((a) => !/^t?blk1[a-z0-9]+$/.test(a))) {
    throw new Error('Endereços de mineração inválidos.');
  }
  if (raizes.some((l) => !/^# raiz t?blk1[a-z0-9]+$/.test(l))) throw new Error('Endereços de mineração inválidos.');
  if (!/^https?:\/\/[a-z0-9.:-]+$/i.test(origin)) throw new Error('Endereço do site inválido.');
  const url = `${origin}/${LINUX_PACKAGE}`;
  const install = [
    `T="$(mktemp)"`,
    `{ curl -fsSL ${url} -o "$T" || wget -qO "$T" ${url}; }`,
    `{ echo "${checksum}  $T" | sha256sum -c --status || { rm -f "$T"; printf '%s\\n' 'Blokun: o pacote nao confere com este comando. Reabra blokun.org e copie um novo comando.' >&2; false; }; }`,
    `tar xzf "$T" -C "$HOME"`,
    `rm -f "$T"`,
    `cd "$HOME/blokun-official-miner"`,
    `A="$(mktemp miner/.enderecos.XXXXXXXX)"`,
    `printf '%s\\n' '# Blokun - enderecos publicos de mineracao' ${raizes.map((l) => `'${l}' `).join('')}${addresses.slice(0, SERVER_MINING_ADDRESS_COUNT).join(' ')} > "$A"`,
    // colar de novo não troca um enderecos.txt maior (ex.: os 2.000 do arquivo baixado) pelos 100 do comando
    `if [ -f miner/enderecos.txt ] && [ "$(grep -cE '^t?blk1' miner/enderecos.txt || true)" -gt ${SERVER_MINING_ADDRESS_COUNT} ]; then rm -f "$A"; else mv -f "$A" miner/enderecos.txt; fi`,
    `./minerar-gpu.sh`,
  ].join(' && ');
  // Alguns terminais Jupyter entregam os delimitadores de colagem ao Bash.
  // O primeiro fica no comando inofensivo e o último fica no comentário.
  return `true 2>/dev/null || true; ${install} # Blokun`;
}
