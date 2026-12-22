import { isIP } from 'node:net';

const ownRelay = 'wss://relay.blokun.org';
const ownPoolRelays = new Set([ownRelay, 'wss://relay2.blokun.org']);
export const defaultUpstreams = [ownRelay, 'wss://relay.primal.net', 'wss://nos.lol'];

const normalizeIp = value => String(value ?? '').trim().replace(/^::ffff:(?=\d)/i, '');

export function peerIp(remoteAddress, forwardedFor, trustedProxies) {
  const remote = normalizeIp(remoteAddress);
  if (!trustedProxies.has(remote) || typeof forwardedFor !== 'string') return remote || '?';
  const forwarded = normalizeIp(forwardedFor.split(',').at(-1));
  return isIP(forwarded) ? forwarded : remote;
}

export function trustedProxyIps(value = '') {
  const entries = value.split(',').map(normalizeIp).filter(Boolean);
  if (entries.some(ip => !isIP(ip))) throw new Error('TRUSTED_PROXY_IPS exige endereços IP exatos');
  return new Set(entries);
}

export function isPoolUpstream(url) {
  if (ownPoolRelays.has(url.replace(/\/$/, ''))) return true;
  const { protocol, hostname } = new URL(url);
  return (protocol === 'ws:' || protocol === 'wss:') && ['127.0.0.1', '[::1]', 'localhost'].includes(hostname);
}
