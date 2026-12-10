// Blokun — Transporte Bluetooth Low Energy (BLE) via Web Bluetooth API.
// Compatível com módulos LoRa/Meshtastic/ESP32/nRF52 (Nordic UART Service) e pontes Blokun BLE.
// Funciona em Chrome/Edge no Android, Windows e macOS. No iOS Safari requer app nativo ou Bluefy.

import { u32be, readU32be } from '../core/bytes.js';

export const BLE_NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const BLE_NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // escrever para o dispositivo
export const BLE_NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // notificações do dispositivo
export const BLE_Blokun_SERVICE = '4c554d45-4e00-1000-8000-00805f9b34fb';

const MAX_BLE_PACKET = 131_072; // 128 KB
const CHUNK_BYTES = 20; // MTU seguro para qualquer adaptador BLE 4.0+

export function bleSupported() {
  return typeof navigator !== 'undefined' && !!navigator.bluetooth?.requestDevice;
}

export class BluetoothRadio {
  constructor({ onPacket, onStatus } = {}) {
    this.onPacket = onPacket;
    this.onStatus = onStatus;
    this.device = null;
    this.rxChar = null;
    this.txChar = null;
    this._buf = new Uint8Array(0);
    this._onNotify = (e) => this._handleChunk(new Uint8Array(e.target.value.buffer));
    this._onDisconnect = () => {
      this.rxChar = null;
      this.txChar = null;
      this.onStatus?.('disconnected', 'Bluetooth desconectado');
    };
  }

  get connected() {
    return !!(this.device?.gatt?.connected && this.rxChar);
  }

  get deviceName() {
    return this.device?.name || 'Dispositivo BLE';
  }

  async connect() {
    if (!bleSupported()) {
      throw new Error('Bluetooth Web indisponível neste navegador (use Chrome/Edge no Android ou PC).');
    }
    this.onStatus?.('connecting', 'Procurando dispositivo Bluetooth…');
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [BLE_NUS_SERVICE] }, { services: [BLE_Blokun_SERVICE] }],
      optionalServices: [BLE_NUS_SERVICE, BLE_Blokun_SERVICE],
    });
    this.device = device;
    device.addEventListener('gattserverdisconnected', this._onDisconnect);
    const server = await device.gatt.connect();
    let service;
    try { service = await server.getPrimaryService(BLE_NUS_SERVICE); }
    catch { service = await server.getPrimaryService(BLE_Blokun_SERVICE); }
    this.rxChar = await service.getCharacteristic(BLE_NUS_RX);
    this.txChar = await service.getCharacteristic(BLE_NUS_TX);
    await this.txChar.startNotifications();
    this.txChar.addEventListener('characteristicvaluechanged', this._onNotify);
    this._buf = new Uint8Array(0);
    this.onStatus?.('connected', `Conectado a ${this.deviceName}`);
    return this.deviceName;
  }

  async send(packet) {
    if (!this.connected) throw new Error('Conecte um dispositivo Bluetooth primeiro.');
    if (!(packet instanceof Uint8Array) || !packet.length) throw new Error('Pacote vazio.');
    if (packet.length > MAX_BLE_PACKET) throw new Error('Pacote excede o limite Bluetooth (128 KB).');
    const frame = new Uint8Array(4 + packet.length);
    frame.set(u32be(packet.length), 0);
    frame.set(packet, 4);
    for (let off = 0; off < frame.length; off += CHUNK_BYTES) {
      const slice = frame.subarray(off, Math.min(frame.length, off + CHUNK_BYTES));
      if (this.rxChar.writeValueWithoutResponse) await this.rxChar.writeValueWithoutResponse(slice);
      else await this.rxChar.writeValue(slice);
    }
  }

  _handleChunk(chunk) {
    const next = new Uint8Array(this._buf.length + chunk.length);
    next.set(this._buf, 0);
    next.set(chunk, this._buf.length);
    this._buf = next;
    while (this._buf.length >= 4) {
      const len = readU32be(this._buf, 0);
      if (len === 0 || len > MAX_BLE_PACKET) {
        this._buf = new Uint8Array(0);
        return;
      }
      if (this._buf.length < 4 + len) return;
      const packet = this._buf.slice(4, 4 + len);
      this._buf = this._buf.slice(4 + len);
      void this.onPacket?.(packet, 'bluetooth');
    }
  }

  disconnect() {
    try { this.txChar?.removeEventListener('characteristicvaluechanged', this._onNotify); } catch {}
    try { this.device?.removeEventListener('gattserverdisconnected', this._onDisconnect); } catch {}
    try { if (this.device?.gatt?.connected) this.device.gatt.disconnect(); } catch {}
    this.device = null;
    this.rxChar = null;
    this.txChar = null;
    this._buf = new Uint8Array(0);
    this.onStatus?.('disconnected', 'Bluetooth desligado');
  }
}
