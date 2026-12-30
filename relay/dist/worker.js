import { BlockIndex } from '../block-index.js';
import { limitHash } from '../pow-budget.js';
import { leitorRaiz } from '../raiz.js';
import { DadosPool } from '../dados-pool.js';

/*! noble-curves 2.4.0 (Schnorr secp256k1, BIP-340, e SHA-256 de @noble/hashes) — (c) Paul Miller (paulmillr.com) — licença MIT. Empacotado com esbuild a partir de @noble/curves/secp256k1.js. O SHA-256 já incluído no pacote também é exportado para verificar assinaturas W-OTS+ públicas. */
var nobleSchnorr = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod2) => __copyProps(__defProp({}, "__esModule", { value: true }), mod2);
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // entry.js
  var entry_exports = {};
  __export(entry_exports, {
    schnorr: () => schnorr,
    sha256: () => sha256
  });

  // node_modules/@noble/hashes/_u64.js
  var fromNumH = (n) => n / 2 ** 32 | 0;
  var fromNumL = (n) => n >>> 0;
  function setU64FromNum(view, byteOffset, n, isLE) {
    const h = fromNumH(n);
    const l = fromNumL(n);
    view.setUint32(byteOffset, isLE ? l : h, isLE);
    view.setUint32(byteOffset + 4, isLE ? h : l, isLE);
  }

  // node_modules/@noble/hashes/utils.js
  function isBytes(a) {
    return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array" && "BYTES_PER_ELEMENT" in a && a.BYTES_PER_ELEMENT === 1;
  }
  var atitle = (title) => title ? `"${title}" ` : "";
  function anumber(n, title = "") {
    if (typeof n !== "number")
      throw new TypeError(atitle(title) + "expected number, got " + typeof n);
    if (!Number.isSafeInteger(n) || n < 0)
      throw new RangeError(atitle(title) + "expected integer >= 0, got " + n);
    return n;
  }
  function abytes(value, length, title = "") {
    if (isBytes(value) && (length === void 0 || value.length === length))
      return value;
    if (length !== void 0)
      anumber(length, "length");
    const bytes = isBytes(value);
    const ofLen = length !== void 0 ? ` of length ${length}` : "";
    const got = bytes ? `length=${value.length}` : `type=${typeof value}`;
    const message = atitle(title) + "expected Uint8Array" + ofLen + ", got " + got;
    if (!bytes)
      throw new TypeError(message);
    throw new RangeError(message);
  }
  var aobject = (value, label) => {
    if (value === null || typeof value !== "object" || Array.isArray(value))
      throw new TypeError((label === "object" ? "" : `"${label}" `) + "expected object, got type=" + typeof value);
  };
  var aopts = (value, label) => {
    aobject(value, label);
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null)
      throw new TypeError(`"${label}" expected plain object`);
    if (Object.hasOwn(value, "__proto__"))
      throw new TypeError(`"${label}.__proto__" is not allowed`);
  };
  function aexists(instance, checkFinished = true) {
    if (instance.destroyed)
      throw new Error("hash was destroyed");
    if (checkFinished && instance.finished)
      throw new Error("digest() was already called");
  }
  function aoutput(out, instance) {
    abytes(out, void 0, "output");
    const min = instance.outputLen;
    if (!(out.length >= min)) {
      throw new RangeError('"output" expected length >= ' + min);
    }
  }
  function clean(...arrays) {
    for (let i = 0; i < arrays.length; i++) {
      arrays[i].fill(0);
    }
  }
  function createView(arr) {
    return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
  }
  function rotr(word, shift) {
    return word << 32 - shift | word >>> shift;
  }
  var hasHexBuiltin = /* @__PURE__ */ (() => (
    // @ts-ignore
    typeof Uint8Array.from([]).toHex === "function" && typeof Uint8Array.fromHex === "function"
  ))();
  var hexes = /* @__PURE__ */ Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
  function bytesToHex(bytes) {
    abytes(bytes);
    if (hasHexBuiltin)
      return bytes.toHex();
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
      hex += hexes[bytes[i]];
    }
    return hex;
  }
  function asciiToBase16(ch) {
    return ch >= 48 && ch <= 57 ? ch - 48 : ch >= 65 && ch <= 70 ? ch - (65 - 10) : ch >= 97 && ch <= 102 ? ch - (97 - 10) : void 0;
  }
  function hexToBytes(hex) {
    if (typeof hex !== "string")
      throw new TypeError("hex string expected, got " + typeof hex);
    if (hasHexBuiltin) {
      try {
        return Uint8Array.fromHex(hex);
      } catch (error) {
        if (error instanceof SyntaxError)
          throw new RangeError(error.message);
        throw error;
      }
    }
    const hl = hex.length;
    const al = hl / 2;
    if (hl % 2)
      throw new RangeError("hex string expected, got unpadded hex of length " + hl);
    const array = new Uint8Array(al);
    for (let ai = 0, hi = 0; ai < al; ai++, hi += 2) {
      const n1 = asciiToBase16(hex.charCodeAt(hi));
      const n2 = asciiToBase16(hex.charCodeAt(hi + 1));
      if (n1 === void 0 || n2 === void 0) {
        const char = hex[hi] + hex[hi + 1];
        throw new RangeError('hex string expected, got non-hex character "' + char + '" at index ' + hi);
      }
      array[ai] = n1 * 16 + n2;
    }
    return array;
  }
  function concatBytes(...arrays) {
    let sum = 0;
    for (let i = 0; i < arrays.length; i++) {
      const a = arrays[i];
      abytes(a);
      sum += a.length;
    }
    const res = new Uint8Array(sum);
    for (let i = 0, pad = 0; i < arrays.length; i++) {
      const a = arrays[i];
      res.set(a, pad);
      pad += a.length;
    }
    return res;
  }
  function checkOpts(defaults, opts, title = "opts") {
    aopts(defaults, "defaults");
    if (opts !== void 0)
      aopts(opts, title);
    const merged = Object.assign(/* @__PURE__ */ Object.create(null), defaults, opts);
    return merged;
  }
  function createHasher(hashCons, info = {}) {
    if (typeof hashCons !== "function")
      throw new TypeError('"hashCons" expected function, got type=' + typeof hashCons);
    info = checkOpts({}, info, "info");
    const hashC = (msg, opts) => hashCons(opts).update(msg).digest();
    const tmp = hashCons(void 0);
    hashC.outputLen = tmp.outputLen;
    hashC.blockLen = tmp.blockLen;
    hashC.canXOF = tmp.canXOF;
    hashC.create = (opts) => hashCons(opts);
    Object.assign(hashC, info);
    return Object.freeze(hashC);
  }
  function randomBytes(bytesLength = 32) {
    anumber(bytesLength, "bytesLength");
    const cr = typeof globalThis === "object" ? globalThis.crypto : null;
    if (typeof cr?.getRandomValues !== "function")
      throw new Error("crypto.getRandomValues must be defined");
    if (bytesLength > 65536)
      throw new RangeError(`"bytesLength" expected <= 65536, got ${bytesLength}`);
    return cr.getRandomValues(new Uint8Array(bytesLength));
  }
  var oidNist = (suffix) => ({
    // Current NIST hashAlgs suffixes used here fit in one DER subidentifier octet.
    // Larger suffix values would need base-128 OID encoding and a different length byte.
    oid: Uint8Array.from([6, 9, 96, 134, 72, 1, 101, 3, 4, 2, suffix])
  });

  // node_modules/@noble/hashes/_md.js
  function Chi(a, b, c) {
    return a & b ^ ~a & c;
  }
  function Maj(a, b, c) {
    return a & b ^ a & c ^ b & c;
  }
  var HashMD = class {
    constructor(blockLen, outputLen, padOffset, isLE) {
      __publicField(this, "blockLen");
      __publicField(this, "outputLen");
      __publicField(this, "canXOF", false);
      __publicField(this, "padOffset");
      __publicField(this, "isLE");
      // For partial updates less than block size
      __publicField(this, "buffer");
      __publicField(this, "view");
      __publicField(this, "finished", false);
      __publicField(this, "length", 0);
      __publicField(this, "pos", 0);
      __publicField(this, "destroyed", false);
      this.blockLen = blockLen;
      this.outputLen = outputLen;
      this.padOffset = padOffset;
      this.isLE = isLE;
      this.buffer = new Uint8Array(blockLen);
      this.view = createView(this.buffer);
    }
    update(data) {
      aexists(this);
      abytes(data);
      const { view, buffer, blockLen } = this;
      const len = data.length;
      let processed = false;
      for (let pos = 0; pos < len; ) {
        const take = Math.min(blockLen - this.pos, len - pos);
        if (take === blockLen) {
          const dataView = createView(data);
          for (; blockLen <= len - pos; pos += blockLen)
            this.process(dataView, pos);
          processed = true;
          continue;
        }
        buffer.set(pos === 0 && take === len ? data : data.subarray(pos, pos + take), this.pos);
        this.pos += take;
        pos += take;
        if (this.pos === blockLen) {
          this.process(view, 0);
          this.pos = 0;
          processed = true;
        }
      }
      this.length += data.length;
      if (processed)
        this.roundClean();
      return this;
    }
    digestInto(out) {
      aexists(this);
      aoutput(out, this);
      this.finished = true;
      const { buffer, view, blockLen, isLE } = this;
      let { pos } = this;
      buffer[pos++] = 128;
      buffer.fill(0, pos);
      if (this.padOffset > blockLen - pos) {
        this.process(view, 0);
        buffer.fill(0);
      }
      setU64FromNum(view, blockLen - 8, this.length * 8, isLE);
      this.process(view, 0);
      this.roundClean();
      const oview = out === buffer ? view : createView(out);
      const len = this.outputLen;
      const outLen = len / 4;
      const state = this.get();
      if (len % 4 || outLen > state.length)
        throw new Error("invalid outputLen");
      for (let i = 0; i < outLen; i++)
        oview.setUint32(4 * i, state[i], isLE);
    }
    digest() {
      const { buffer, outputLen } = this;
      this.digestInto(buffer);
      const res = buffer.slice(0, outputLen);
      this.destroy();
      return res;
    }
    _cloneIntoMeta(to) {
      const { buffer, length, finished, destroyed, pos } = this;
      to.destroyed = destroyed;
      to.finished = finished;
      to.length = length;
      to.pos = pos;
      if (pos)
        to.buffer.set(buffer);
      return to;
    }
    clone() {
      return this._cloneInto();
    }
  };
  var SHA256_IV = /* @__PURE__ */ Uint32Array.from([
    1779033703,
    3144134277,
    1013904242,
    2773480762,
    1359893119,
    2600822924,
    528734635,
    1541459225
  ]);

  // node_modules/@noble/hashes/sha2.js
  var SHA256_K = /* @__PURE__ */ Uint32Array.from([
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298
  ]);
  var SHA256_W = /* @__PURE__ */ new Uint32Array(64);
  var SHA2_32B = class extends HashMD {
    constructor(outputLen, IV) {
      super(64, outputLen, 8, false);
      // We cannot use array here since array allows indexing by variable
      // which means optimizer/compiler cannot use registers.
      // Numeric initializers matter: starting the fields as `undefined` changes
      // V8's field representation and makes sha256 3x slower (measured).
      __publicField(this, "A", 0);
      __publicField(this, "B", 0);
      __publicField(this, "C", 0);
      __publicField(this, "D", 0);
      __publicField(this, "E", 0);
      __publicField(this, "F", 0);
      __publicField(this, "G", 0);
      __publicField(this, "H", 0);
      this.A = IV[0] | 0;
      this.B = IV[1] | 0;
      this.C = IV[2] | 0;
      this.D = IV[3] | 0;
      this.E = IV[4] | 0;
      this.F = IV[5] | 0;
      this.G = IV[6] | 0;
      this.H = IV[7] | 0;
    }
    get() {
      const { A, B, C, D, E, F, G, H } = this;
      return [A, B, C, D, E, F, G, H];
    }
    // prettier-ignore
    set(A, B, C, D, E, F, G, H) {
      this.A = A | 0;
      this.B = B | 0;
      this.C = C | 0;
      this.D = D | 0;
      this.E = E | 0;
      this.F = F | 0;
      this.G = G | 0;
      this.H = H | 0;
    }
    _cloneInto(to) {
      (to || (to = new this.constructor())).set(...this.get());
      return this._cloneIntoMeta(to);
    }
    process(view, offset) {
      for (let i = 0; i < 16; i++, offset += 4)
        SHA256_W[i] = view.getUint32(offset, false);
      for (let i = 16; i < 64; i++) {
        const W15 = SHA256_W[i - 15];
        const W2 = SHA256_W[i - 2];
        const s0 = rotr(W15, 7) ^ rotr(W15, 18) ^ W15 >>> 3;
        const s1 = rotr(W2, 17) ^ rotr(W2, 19) ^ W2 >>> 10;
        SHA256_W[i] = s1 + SHA256_W[i - 7] + s0 + SHA256_W[i - 16] | 0;
      }
      let { A, B, C, D, E, F, G, H } = this;
      for (let i = 0; i < 64; i++) {
        const sigma1 = rotr(E, 6) ^ rotr(E, 11) ^ rotr(E, 25);
        const T1 = H + sigma1 + Chi(E, F, G) + SHA256_K[i] + SHA256_W[i] | 0;
        const sigma0 = rotr(A, 2) ^ rotr(A, 13) ^ rotr(A, 22);
        const T2 = sigma0 + Maj(A, B, C) | 0;
        H = G;
        G = F;
        F = E;
        E = D + T1 | 0;
        D = C;
        C = B;
        B = A;
        A = T1 + T2 | 0;
      }
      A = A + this.A | 0;
      B = B + this.B | 0;
      C = C + this.C | 0;
      D = D + this.D | 0;
      E = E + this.E | 0;
      F = F + this.F | 0;
      G = G + this.G | 0;
      H = H + this.H | 0;
      this.set(A, B, C, D, E, F, G, H);
    }
    roundClean() {
      clean(SHA256_W);
    }
    destroy() {
      this.destroyed = true;
      this.set(0, 0, 0, 0, 0, 0, 0, 0);
      clean(this.buffer);
    }
  };
  var _SHA256 = class extends SHA2_32B {
    constructor() {
      super(32, SHA256_IV);
    }
  };
  var sha256 = /* @__PURE__ */ createHasher(
    () => new _SHA256(),
    /* @__PURE__ */ oidNist(1)
  );

  // node_modules/@noble/curves/utils.js
  /*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
  function aarray(item, title, inner = () => {
  }) {
    if (!Array.isArray(item))
      throw new TypeError(`"${title}" expected array, got type=${typeof item}`);
    for (let i = 0; i < item.length; i++)
      inner(item[i], `${title}[${i}]`);
    return item;
  }
  var abytes2 = (value, length, title) => abytes(value, length, title);
  var anumber2 = anumber;
  function aobject2(value, title = "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value))
      throw new TypeError(title === "object" ? "expected valid options object" : `"${title}" expected object, got type=${typeof value}`);
    return value;
  }
  function afunction(value, title) {
    if (typeof value !== "function")
      throw new TypeError(`"${title}" is invalid: expected function, got ${typeof value}`);
    return value;
  }
  var bytesToHex2 = bytesToHex;
  var concatBytes2 = (...arrays) => concatBytes(...arrays);
  var hexToBytes2 = (hex) => hexToBytes(hex);
  var isBytes2 = isBytes;
  var randomBytes2 = (bytesLength) => randomBytes(bytesLength);
  var _0n = /* @__PURE__ */ BigInt(0);
  var _1n = /* @__PURE__ */ BigInt(1);
  var atitle2 = (title) => title ? `"${title}" ` : "";
  function abool(value, title = "") {
    if (typeof value !== "boolean")
      throw new TypeError(atitle2(title) + "expected boolean, got type=" + typeof value);
    return value;
  }
  function abignumber(n) {
    if (typeof n === "bigint") {
      if (!isPosBig(n))
        throw new RangeError("positive bigint expected, got " + n);
    } else
      anumber2(n);
    return n;
  }
  function asafenumber(value, title = "") {
    if (typeof value !== "number") {
      const prefix = title && `"${title}" `;
      throw new TypeError(prefix + "expected number, got type=" + typeof value);
    }
    if (!Number.isSafeInteger(value)) {
      const prefix = title && `"${title}" `;
      throw new RangeError(prefix + "expected safe integer, got " + value);
    }
  }
  function hexToNumber(hex) {
    if (typeof hex !== "string")
      throw new TypeError("hex string expected, got " + typeof hex);
    return hex === "" ? _0n : BigInt("0x" + hex);
  }
  function bytesToNumberBE(bytes) {
    return hexToNumber(bytesToHex(bytes));
  }
  function bytesToNumberLE(bytes) {
    return hexToNumber(bytesToHex(copyBytes(abytes(bytes)).reverse()));
  }
  function numberToBytesBE(n, len) {
    anumber(len);
    if (len === 0)
      throw new Error("zero output length is invalid");
    n = abignumber(n);
    const expectedLen = len * 2;
    const hex = n.toString(16);
    if (hex.length > expectedLen)
      throw new RangeError("number is too large");
    return hexToBytes(hex.padStart(expectedLen, "0"));
  }
  function numberToBytesLE(n, len) {
    return numberToBytesBE(n, len).reverse();
  }
  function copyBytes(bytes) {
    return Uint8Array.from(abytes2(bytes));
  }
  function asciiToBytes(ascii) {
    if (typeof ascii !== "string")
      throw new TypeError("ascii string expected, got " + typeof ascii);
    return Uint8Array.from(ascii, (c, i) => {
      const charCode = c.charCodeAt(0);
      if (c.length !== 1 || charCode > 127) {
        throw new RangeError(`string contains non-ASCII character "${ascii[i]}" with code ${charCode} at position ${i}`);
      }
      return charCode;
    });
  }
  function isPosBig(n) {
    return typeof n === "bigint" && _0n <= n;
  }
  function inRange(n, min, max) {
    return isPosBig(n) && isPosBig(min) && isPosBig(max) && min <= n && n < max;
  }
  function aInRange(title, n, min, max) {
    if (!inRange(n, min, max))
      throw new RangeError("expected valid " + title + ": " + min + " <= n < " + max + ", got " + n);
  }
  function bitLen(n) {
    if (n < _0n)
      throw new Error("expected non-negative bigint, got " + n);
    return n === _0n ? 0 : n.toString(2).length;
  }
  var bitMask = (n) => {
    asafenumber(n, "n");
    return (_1n << BigInt(n)) - _1n;
  };
  function validateObject(object, fields = {}, optFields = {}, title = "object") {
    aobject2(object, title);
    aobject2(fields, "fields");
    aobject2(optFields, "optFields");
    function checkField(fieldName, expectedType, isOpt) {
      const label = title === "object" ? `param "${String(fieldName)}"` : `"${title}.${String(fieldName)}"`;
      const val = object[fieldName];
      if (!Object.hasOwn(object, fieldName) && (isOpt ? val !== void 0 : expectedType !== "function")) {
        throw new TypeError(`${label} is invalid: expected own property`);
      }
      if (isOpt && val === void 0)
        return;
      const current = typeof val;
      if (current !== expectedType || val === null)
        throw new TypeError(`${label} is invalid: expected ${expectedType}, got ${current}`);
    }
    const iter = (f, isOpt) => Object.entries(f).forEach(([k, v]) => checkField(k, v, isOpt));
    iter(fields, false);
    iter(optFields, true);
  }

  // node_modules/@noble/curves/abstract/modular.js
  /*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
  var _0n2 = /* @__PURE__ */ BigInt(0);
  var _1n2 = /* @__PURE__ */ BigInt(1);
  var _2n = /* @__PURE__ */ BigInt(2);
  var _3n = /* @__PURE__ */ BigInt(3);
  var _4n = /* @__PURE__ */ BigInt(4);
  var _5n = /* @__PURE__ */ BigInt(5);
  var _7n = /* @__PURE__ */ BigInt(7);
  var _8n = /* @__PURE__ */ BigInt(8);
  var _9n = /* @__PURE__ */ BigInt(9);
  var _15n = /* @__PURE__ */ BigInt(15);
  var _16n = /* @__PURE__ */ BigInt(16);
  var POW_WINDOWED_MIN = /* @__PURE__ */ BigInt("0x10000000000000000");
  function mod(a, b) {
    if (b <= _0n2)
      throw new Error("mod: expected positive modulus, got " + b);
    const result = a % b;
    return result >= _0n2 ? result : b + result;
  }
  function pow(num2, power, modulo) {
    if (modulo <= _1n2)
      throw new Error("pow: expected modulus > 1, got " + modulo);
    if (typeof power !== "bigint")
      throw new TypeError("invalid exponent: expected bigint, got " + typeof power);
    if (power < _0n2)
      throw new Error("invalid exponent, negatives unsupported");
    if (power === _0n2)
      return _1n2;
    if (power === _1n2)
      return num2;
    let d = num2 % modulo;
    if (d < _0n2)
      d += modulo;
    if (power < POW_WINDOWED_MIN) {
      let p2 = _1n2;
      while (power > _0n2) {
        if (power & _1n2)
          p2 = p2 * d % modulo;
        d = d * d % modulo;
        power >>= _1n2;
      }
      return p2;
    }
    const digits = [];
    while (power > _0n2) {
      digits.push(Number(power & _15n));
      power >>= _4n;
    }
    const table = new Array(16);
    table[0] = _1n2;
    table[1] = d;
    for (let i = 2; i < 16; i++)
      table[i] = table[i - 1] * d % modulo;
    let p = table[digits[digits.length - 1]];
    for (let w = digits.length - 2; w >= 0; w--) {
      p = p * p % modulo;
      p = p * p % modulo;
      p = p * p % modulo;
      p = p * p % modulo;
      const digit = digits[w];
      if (digit !== 0)
        p = p * table[digit] % modulo;
    }
    return p;
  }
  function pow2(x, power, modulo) {
    if (modulo <= _1n2)
      throw new Error("pow2: expected modulus > 1, got " + modulo);
    if (power < _0n2)
      throw new Error("pow2: expected non-negative exponent, got " + power);
    let res = x;
    while (power-- > _0n2) {
      res *= res;
      res %= modulo;
    }
    return res;
  }
  function invert(number, modulo) {
    if (number === _0n2)
      throw new Error("invert: expected non-zero number");
    if (modulo <= _1n2)
      throw new Error("invert: expected modulus > 1, got " + modulo);
    let a = mod(number, modulo);
    let b = modulo;
    let x = _0n2, u = _1n2;
    while (a !== _0n2) {
      const q = b / a;
      const r = b - a * q;
      const m = x - u * q;
      b = a, a = r, x = u, u = m;
    }
    const gcd = b;
    if (gcd !== _1n2)
      throw new Error("invert: does not exist");
    return mod(x, modulo);
  }
  function assertIsSquare(Fp, root, n) {
    const F = Fp;
    if (!F.eql(F.sqr(root), n))
      throw new Error("Cannot find square root");
  }
  function aoddModulus(order, fnName) {
    if ((order & _1n2) === _0n2)
      throw new Error(fnName + ": expected odd modulus, got " + order);
  }
  function sqrt3mod4(Fp, n) {
    const F = Fp;
    const p1div4 = (F.ORDER + _1n2) / _4n;
    const root = F.pow(n, p1div4);
    assertIsSquare(F, root, n);
    return root;
  }
  function sqrt5mod8(Fp, n) {
    const F = Fp;
    const p5div8 = (F.ORDER - _5n) / _8n;
    const n2 = F.mul(n, _2n);
    const v = F.pow(n2, p5div8);
    const nv = F.mul(n, v);
    const i = F.mul(F.mul(nv, _2n), v);
    const root = F.mul(nv, F.sub(i, F.ONE));
    assertIsSquare(F, root, n);
    return root;
  }
  function sqrt9mod16(P) {
    const Fp_ = Field(P);
    const tn = tonelliShanks(P);
    const c1 = tn(Fp_, Fp_.neg(Fp_.ONE));
    const c2 = tn(Fp_, c1);
    const c3 = tn(Fp_, Fp_.neg(c1));
    const c4 = (P + _7n) / _16n;
    return ((Fp, n) => {
      const F = Fp;
      let tv1 = F.pow(n, c4);
      let tv2 = F.mul(tv1, c1);
      const tv3 = F.mul(tv1, c2);
      const tv4 = F.mul(tv1, c3);
      const e1 = F.eql(F.sqr(tv2), n);
      const e2 = F.eql(F.sqr(tv3), n);
      tv1 = F.cmov(tv1, tv2, e1);
      tv2 = F.cmov(tv4, tv3, e2);
      const e3 = F.eql(F.sqr(tv2), n);
      const root = F.cmov(tv1, tv2, e3);
      assertIsSquare(F, root, n);
      return root;
    });
  }
  function tonelliShanks(P) {
    if (P < _3n)
      throw new Error("sqrt is not defined for small field");
    aoddModulus(P, "tonelliShanks");
    let Q = P - _1n2;
    let S = 0;
    while (Q % _2n === _0n2) {
      Q /= _2n;
      S++;
    }
    let Z = _2n;
    const _Fp = Field(P);
    while (FpLegendre(_Fp, Z) === 1) {
      if (Z++ > 1e3)
        throw new Error("Cannot find square root: probably non-prime P");
    }
    if (S === 1)
      return sqrt3mod4;
    let cc = _Fp.pow(Z, Q);
    const Q1div2 = (Q + _1n2) / _2n;
    return function tonelliSlow(Fp, n) {
      const F = Fp;
      if (F.is0(n))
        return n;
      if (FpLegendre(F, n) !== 1)
        throw new Error("Cannot find square root");
      let M = S;
      let c = F.mul(F.ONE, cc);
      let t = F.pow(n, Q);
      let R = F.pow(n, Q1div2);
      while (!F.eql(t, F.ONE)) {
        if (F.is0(t))
          throw new Error("Cannot find square root: probably non-prime P");
        let i = 1;
        let t_tmp = F.sqr(t);
        while (!F.eql(t_tmp, F.ONE)) {
          i++;
          t_tmp = F.sqr(t_tmp);
          if (i === M)
            throw new Error("Cannot find square root");
        }
        const exponent = _1n2 << BigInt(M - i - 1);
        const b = F.pow(c, exponent);
        M = i;
        c = F.sqr(b);
        t = F.mul(t, c);
        R = F.mul(R, b);
      }
      return R;
    };
  }
  function FpSqrt(P) {
    aoddModulus(P, "Fp.sqrt");
    if (P % _4n === _3n)
      return sqrt3mod4;
    if (P % _8n === _5n)
      return sqrt5mod8;
    if (P % _16n === _9n)
      return sqrt9mod16(P);
    return tonelliShanks(P);
  }
  var FIELD_FIELDS = [
    "create",
    "isValid",
    "is0",
    "neg",
    "inv",
    "sqrt",
    "sqr",
    "eql",
    "add",
    "sub",
    "mul",
    "pow",
    "div",
    "addN",
    "subN",
    "mulN",
    "sqrN"
  ];
  function validateField(field) {
    aobject2(field, "field");
    if (typeof field.ORDER !== "bigint")
      throw new TypeError('param "ORDER" is invalid: expected bigint, got ' + typeof field.ORDER);
    asafenumber(field.BYTES, "BYTES");
    asafenumber(field.BITS, "BITS");
    for (const name of FIELD_FIELDS)
      afunction(field[name], "field." + name);
    if (field.BYTES < 1 || field.BITS < 1)
      throw new Error("invalid field: expected BYTES/BITS > 0");
    if (field.ORDER <= _1n2)
      throw new Error("invalid field: expected ORDER > 1, got " + field.ORDER);
    return field;
  }
  function FpInvertBatch(Fp, nums, passZero = false) {
    validateField(Fp);
    aarray(nums, "nums");
    abool(passZero, "passZero");
    const F = Fp;
    const inverted = new Array(nums.length).fill(passZero ? F.ZERO : void 0);
    const multipliedAcc = nums.reduce((acc, num2, i) => {
      if (F.is0(num2))
        return acc;
      inverted[i] = acc;
      return F.mul(acc, num2);
    }, F.ONE);
    const invertedAcc = F.inv(multipliedAcc);
    nums.reduceRight((acc, num2, i) => {
      if (F.is0(num2))
        return acc;
      inverted[i] = F.mul(acc, inverted[i]);
      return F.mul(acc, num2);
    }, invertedAcc);
    return inverted;
  }
  function FpLegendre(Fp, n) {
    validateField(Fp);
    const F = Fp;
    aoddModulus(F.ORDER, "FpLegendre");
    const p1mod2 = (F.ORDER - _1n2) / _2n;
    const powered = F.pow(n, p1mod2);
    const yes = F.eql(powered, F.ONE);
    const zero = F.eql(powered, F.ZERO);
    const no = F.eql(powered, F.neg(F.ONE));
    if (!yes && !zero && !no)
      throw new Error("invalid Legendre symbol result");
    return yes ? 1 : zero ? 0 : -1;
  }
  function nLength(n, nBitLength) {
    if (nBitLength !== void 0)
      anumber2(nBitLength);
    if (n <= _0n2)
      throw new Error("invalid n length: expected positive n, got " + n);
    if (nBitLength !== void 0 && nBitLength < 1)
      throw new Error("invalid n length: expected positive bit length, got " + nBitLength);
    const bits = bitLen(n);
    if (nBitLength !== void 0 && nBitLength < bits)
      throw new Error(`invalid n length: expected nBitLength (${nBitLength}) >= bitLen(n) (${bits})`);
    const _nBitLength = nBitLength !== void 0 ? nBitLength : bits;
    const nByteLength = Math.ceil(_nBitLength / 8);
    return { nBitLength: _nBitLength, nByteLength };
  }
  var FIELD_SQRT = /* @__PURE__ */ new WeakMap();
  var _Field = class {
    constructor(ORDER, opts = {}) {
      __publicField(this, "ORDER");
      __publicField(this, "BITS");
      __publicField(this, "BYTES");
      __publicField(this, "isLE");
      __publicField(this, "ZERO", _0n2);
      __publicField(this, "ONE", _1n2);
      __publicField(this, "_lengths");
      __publicField(this, "_mod");
      if (ORDER <= _1n2)
        throw new Error("invalid field: expected ORDER > 1, got " + ORDER);
      let _nbitLength = void 0;
      this.isLE = false;
      if (opts != null && typeof opts === "object") {
        if (typeof opts.BITS === "number")
          _nbitLength = opts.BITS;
        if (typeof opts.sqrt === "function")
          Object.defineProperty(this, "sqrt", { value: opts.sqrt, enumerable: true });
        if (typeof opts.isLE === "boolean")
          this.isLE = opts.isLE;
        if (opts.allowedLengths)
          this._lengths = Object.freeze(opts.allowedLengths.slice());
        if (typeof opts.modFromBytes === "boolean")
          this._mod = opts.modFromBytes;
      }
      const { nBitLength, nByteLength } = nLength(ORDER, _nbitLength);
      if (nByteLength > 2048)
        throw new Error("invalid field: expected ORDER of <= 2048 bytes");
      this.ORDER = ORDER;
      this.BITS = nBitLength;
      this.BYTES = nByteLength;
      Object.freeze(this);
    }
    create(num2) {
      return mod(num2, this.ORDER);
    }
    isValid(num2) {
      if (typeof num2 !== "bigint")
        throw new TypeError("invalid field element: expected bigint, got " + typeof num2);
      return _0n2 <= num2 && num2 < this.ORDER;
    }
    is0(num2) {
      return num2 === _0n2;
    }
    // is valid and invertible
    isValidNot0(num2) {
      return !this.is0(num2) && this.isValid(num2);
    }
    isOdd(num2) {
      return (num2 & _1n2) === _1n2;
    }
    neg(num2) {
      return mod(-num2, this.ORDER);
    }
    eql(lhs, rhs) {
      return lhs === rhs;
    }
    sqr(num2) {
      return mod(num2 * num2, this.ORDER);
    }
    add(lhs, rhs) {
      return mod(lhs + rhs, this.ORDER);
    }
    sub(lhs, rhs) {
      return mod(lhs - rhs, this.ORDER);
    }
    mul(lhs, rhs) {
      return mod(lhs * rhs, this.ORDER);
    }
    pow(num2, power) {
      return pow(num2, power, this.ORDER);
    }
    div(lhs, rhs) {
      return mod(lhs * invert(rhs, this.ORDER), this.ORDER);
    }
    // Same as above, but doesn't normalize
    sqrN(num2) {
      return num2 * num2;
    }
    addN(lhs, rhs) {
      return lhs + rhs;
    }
    subN(lhs, rhs) {
      return lhs - rhs;
    }
    mulN(lhs, rhs) {
      return lhs * rhs;
    }
    inv(num2) {
      return invert(num2, this.ORDER);
    }
    sqrt(num2) {
      let sqrt = FIELD_SQRT.get(this);
      if (!sqrt)
        FIELD_SQRT.set(this, sqrt = FpSqrt(this.ORDER));
      return sqrt(this, num2);
    }
    toBytes(num2) {
      return this.isLE ? numberToBytesLE(num2, this.BYTES) : numberToBytesBE(num2, this.BYTES);
    }
    fromBytes(bytes, skipValidation = false) {
      abytes2(bytes);
      const { _lengths: allowedLengths, BYTES, isLE, ORDER, _mod: modFromBytes } = this;
      if (allowedLengths) {
        if (bytes.length < 1 || !allowedLengths.includes(bytes.length) || bytes.length > BYTES) {
          throw new Error("Field.fromBytes: expected " + allowedLengths + " bytes, got " + bytes.length);
        }
        const padded = new Uint8Array(BYTES);
        padded.set(bytes, isLE ? 0 : padded.length - bytes.length);
        bytes = padded;
      }
      if (bytes.length !== BYTES)
        throw new Error("Field.fromBytes: expected " + BYTES + " bytes, got " + bytes.length);
      let scalar = isLE ? bytesToNumberLE(bytes) : bytesToNumberBE(bytes);
      if (modFromBytes)
        scalar = mod(scalar, ORDER);
      if (!skipValidation) {
        if (!this.isValid(scalar))
          throw new Error("invalid field element: outside of range 0..ORDER");
      }
      return scalar;
    }
    // TODO: we don't need it here, move out to separate fn
    invertBatch(lst) {
      return FpInvertBatch(this, lst, true);
    }
    // We can't move this out because Fp6, Fp12 implement it
    // and it's unclear what to return in there.
    cmov(a, b, condition) {
      abool(condition, "condition");
      return condition ? b : a;
    }
  };
  function Field(ORDER, opts = {}) {
    Object.freeze(_Field.prototype);
    return new _Field(ORDER, opts);
  }
  function getFieldBytesLength(fieldOrder) {
    if (typeof fieldOrder !== "bigint")
      throw new Error("field order must be bigint");
    if (fieldOrder <= _1n2)
      throw new Error("field order must be greater than 1");
    const bitLength = bitLen(fieldOrder - _1n2);
    return Math.ceil(bitLength / 8);
  }
  function getMinHashLength(fieldOrder) {
    const length = getFieldBytesLength(fieldOrder);
    return length + Math.ceil(length / 2);
  }
  function mapHashToField(key, fieldOrder, isLE = false) {
    abytes2(key);
    const len = key.length;
    const fieldLen = getFieldBytesLength(fieldOrder);
    const minLen = Math.max(getMinHashLength(fieldOrder), 16);
    if (len < minLen || len > 1024)
      throw new Error("expected " + minLen + "-1024 bytes of input, got " + len);
    const num2 = isLE ? bytesToNumberLE(key) : bytesToNumberBE(key);
    const reduced = mod(num2, fieldOrder - _1n2) + _1n2;
    return isLE ? numberToBytesLE(reduced, fieldLen) : numberToBytesBE(reduced, fieldLen);
  }

  // node_modules/@noble/curves/abstract/curve.js
  /*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
  var _0n3 = /* @__PURE__ */ BigInt(0);
  var _1n3 = /* @__PURE__ */ BigInt(1);
  var _4n2 = /* @__PURE__ */ BigInt(4);
  var BLIND_BYTES = 16;
  var BLIND_BITS = 128;
  var FW_WINDOW = 5;
  var TABLE_BYTES_MAX = /* @__PURE__ */ (() => 2 ** 31)();
  function validatePointCons(Point) {
    const pc = Point;
    if (typeof pc !== "function")
      throw new TypeError('"Point" expected constructor, got type=' + typeof Point);
    afunction(pc.fromAffine, "Point.fromAffine");
    afunction(pc.fromBytes, "Point.fromBytes");
    afunction(pc.fromHex, "Point.fromHex");
    aobject2(pc.BASE, "Point.BASE");
    aobject2(pc.ZERO, "Point.ZERO");
    validateField(pc.Fp);
    validateField(pc.Fn);
  }
  function normalizeZ(c, points) {
    validatePointCons(c);
    validateMSMPoints(points, c);
    const invertedZs = FpInvertBatch(c.Fp, points.map((p) => p.Z));
    return points.map((p, i) => c.fromAffine(p.toAffine(invertedZs[i])));
  }
  function validateW(W, bits, min = 1) {
    if (!Number.isSafeInteger(W) || W < min || W > bits)
      throw new Error("invalid window size, expected [" + min + ".." + bits + "], got W=" + W);
  }
  function validateTableBytes(numPoints, fpBytes) {
    const bytes = numPoints * (4 * fpBytes + 128);
    if (bytes > TABLE_BYTES_MAX)
      throw new Error("invalid window size: table would need ~" + Math.ceil(bytes / 2 ** 20) + " MiB, max " + TABLE_BYTES_MAX / 2 ** 20 + " MiB");
  }
  function probeRandomBytes(randomBytes3, length) {
    if (randomBytes3 === void 0)
      return void 0;
    afunction(randomBytes3, "randomBytes");
    try {
      const probe = randomBytes3(length);
      if (!isBytes2(probe) || probe.length !== length)
        return void 0;
    } catch {
      return void 0;
    }
    return randomBytes3;
  }
  function validateMSMPoints(points, c) {
    aarray(points, "points");
    points.forEach((p, i) => {
      if (!(p instanceof c))
        throw new Error("invalid point at index " + i);
    });
  }
  function validateMSMScalars(scalars, field, maxScalar) {
    if (!Array.isArray(scalars))
      throw new Error("array of scalars expected");
    scalars.forEach((s, i) => {
      const ok = maxScalar === void 0 ? field.isValid(s) : isPosBig(s) && s < maxScalar;
      if (!ok)
        throw new Error("invalid scalar at index " + i);
    });
  }
  var pointWindowSizes = /* @__PURE__ */ new WeakMap();
  function getWindowSize(P) {
    return pointWindowSizes.get(P) || 1;
  }
  function oddMultiples(p, size) {
    const dbl = p.double();
    const t = [p];
    for (let j = 1; j < size; j++)
      t.push(t[j - 1].add(dbl));
    return t;
  }
  function wnafDigits(n, W) {
    const size = 2 ** W;
    const half = size / 2;
    const mask = BigInt(size - 1);
    const d = [];
    while (n > _0n3) {
      let w = 0;
      if (n & _1n3) {
        w = Number(n & mask);
        if (w >= half)
          w -= size;
        n -= BigInt(w);
      }
      d.push(w);
      n >>= _1n3;
    }
    return d;
  }
  function signedWindowDigits(n, W, windows) {
    const size = 2 ** W;
    const half = size / 2;
    const mask = BigInt(size - 1);
    const shiftBy = BigInt(W);
    const d = [];
    for (let w = 0; w < windows; w++) {
      let v = Number(n & mask);
      n >>= shiftBy;
      if (v > half) {
        v -= size;
        n += _1n3;
      }
      d.push(v);
    }
    if (n !== _0n3)
      throw new Error("invalid wnaf");
    return d;
  }
  function wnafWalk(zero, tables, digits) {
    let max = 0;
    for (const d of digits)
      max = Math.max(max, d.length);
    let acc = zero;
    for (let bit = max - 1; bit >= 0; bit--) {
      if (bit !== max - 1)
        acc = acc.double();
      for (let i = 0; i < digits.length; i++) {
        const w = digits[i][bit];
        if (w) {
          const item = tables[i][Math.abs(w) - 1 >> 1];
          acc = acc.add(w < 0 ? item.negate() : item);
        }
      }
    }
    return acc;
  }
  var ScalarMultiplier = class {
    // Parametrized with a given Point class (not individual point)
    constructor(Point, randomBytes3) {
      __publicField(this, "Point");
      __publicField(this, "BASE");
      __publicField(this, "ZERO");
      __publicField(this, "randomBytes");
      __publicField(this, "wnafPrecomputes", /* @__PURE__ */ new WeakMap());
      __publicField(this, "baseCanBeBlinded");
      __publicField(this, "bits");
      validatePointCons(Point);
      this.randomBytes = probeRandomBytes(randomBytes3, BLIND_BYTES);
      this.Point = Point;
      this.BASE = Point.BASE;
      this.ZERO = Point.ZERO;
      this.bits = Point.Fn.BITS;
    }
    /**
     * Creates a signed fixed-window wNAF precomputation table: for every window w, the
     * multiples `[1..2^(W−1)]⋅2^(w⋅W)⋅P`, flattened. All doublings are baked into the table,
     * so cached multiplication is additions-only. `windows = ceil(bits/W) + 1`: the extra
     * window absorbs the final carry of signed-digit recoding.
     * For a 256-bit curve and W=6, the table is 44⋅32 = 1408 points.
     * @param point - Point instance
     * @param W - window size
     * @param bits - scalar bitlength the table must cover
     */
    buildWnafTable(point, W, bits) {
      const windows = Math.ceil(bits / W) + 1;
      const half = 2 ** (W - 1);
      const comp = [];
      let base = point;
      for (let w = 0; w < windows; w++) {
        let acc = base;
        for (let i = 0; i < half; i++) {
          comp.push(acc);
          acc = acc.add(base);
        }
        base = comp[comp.length - 1].double();
      }
      return { W, bits, windows, comp };
    }
    /**
     * Implements ec multiplication using precomputed signed fixed-window wNAF tables.
     * Constant-time: fixed window count with one table addition per window — zero digits feed
     * the fake accumulator — and no doublings; the lookup scans the whole window slice.
     * Scalar bounds are validated by the public entry points ({@link ScalarMultiplier.mulCT},
     * {@link ScalarMultiplier.mulCTBlinded}, {@link ScalarMultiplier.mulUnsafe});
     * signedWindowDigits throws if `n` exceeds the table.
     * @returns real and fake (for const-time) points
     */
    wnafCachedCT(precomputes, n) {
      const { W, windows, comp } = precomputes;
      const half = 2 ** (W - 1);
      const digits = signedWindowDigits(n, W, windows);
      let p = this.ZERO;
      let f = this.BASE;
      for (let w = 0; w < windows; w++) {
        const digit = digits[w];
        const start = w * half;
        const idx = Math.abs(digit) - 1;
        let sel = comp[start];
        for (let i = 1; i < half; i++)
          sel = i === idx ? comp[start + i] : sel;
        const neg = sel.negate();
        if (digit === 0)
          f = f.add(comp[start]);
        else
          p = p.add(digit < 0 ? neg : sel);
      }
      return { p, f };
    }
    // Cache key is point identity plus (W, bits); at most two entries exist per point (public-width
    // `Fn.BITS` and blinded `Fn.BITS + BLIND_BITS`). Callers must not reuse the same point with
    // incompatible `transform(...)` layouts and expect a separate cache entry.
    getWnafPrecomputes(W, point, bits, transform) {
      let entries = this.wnafPrecomputes.get(point);
      let comp = entries?.find((entry) => entry.W === W && entry.bits === bits);
      if (!comp) {
        comp = this.buildWnafTable(point, W, bits);
        if (typeof transform === "function")
          comp = { ...comp, comp: transform(comp.comp) };
        if (!entries) {
          entries = [];
          this.wnafPrecomputes.set(point, entries);
        }
        entries.push(comp);
      }
      return comp;
    }
    assertPoint(point) {
      if (!(point instanceof this.Point))
        throw new TypeError('"point" expected Point instance, got type=' + typeof point);
    }
    // Shared prologue of the constant-time entry points. Rejects scalar 0: in key/signature-style
    // callers a zero scalar means broken upstream plumbing, and concrete Points already reject it.
    // Uses inRange instead of Fn.isValidNot0: validateField() only certifies the arithmetic subset.
    validateMulInput(point, scalar) {
      this.assertPoint(point);
      if (!inRange(scalar, _1n3, this.Point.Fn.ORDER))
        throw new Error("invalid scalar");
    }
    // Constant-time dispatch shared by mulCT / mulCTBlinded. Un-precomputed points (W===1, e.g.
    // ECDH peer keys) skip building a throwaway cached table in favor of a small fixed-window
    // multiply. `n` must be < 2^bits.
    runCT(point, n, bits, transform) {
      const W = getWindowSize(point);
      if (W === 1)
        return this.fixedWindowCT(point, n, bits);
      return this.wnafCachedCT(this.getWnafPrecomputes(W, point, bits, transform), n);
    }
    mulCT(point, scalar, transform) {
      this.validateMulInput(point, scalar);
      return this.runCT(point, scalar, this.bits, transform);
    }
    mulCTBlinded(point, scalar, transform) {
      this.validateMulInput(point, scalar);
      if (this.randomBytes === void 0)
        throw new Error("randomBytes is required for scalar blinding");
      const bits = this.Point.Fn.BITS + BLIND_BITS;
      const blind = this.randomBytes(BLIND_BYTES);
      if (!isBytes2(blind) || blind.length !== BLIND_BYTES)
        throw new Error("randomBytes returned invalid byte array");
      blind[0] = blind[0] & 63 | 128;
      const n = scalar + bytesToNumberBE(blind) * this.Point.Fn.ORDER;
      return this.runCT(point, n, bits, transform);
    }
    /**
     * Constant-time multiplication `n*point` for an un-precomputed point, via a small fixed window.
     * A cached wNAF table only pays off when reused; a flat 2^FW_WINDOW table (`size-1` adds) is
     * far cheaper to build for a single use. The point-operation sequence is independent of `n`:
     * build the table, then per window exactly FW_WINDOW doublings, a data-oblivious scan over
     * every table entry, and one addition (adds the identity when the window digit is 0 — never
     * skipped).
     *
     * `n` must be `< 2^bits`. Assumes complete addition (adding the identity costs the same as any
     * add), which holds for the Weierstrass/Edwards point types used here. The table is left in
     * projective form (no normalizeZ): normalizing this small a table costs more than the
     * mixed-add savings it would buy for a single multiply.
     * @returns real point `p`; `f` duplicates it only to match {@link wnafCachedCT}'s return shape
     * (this path needs no fake accumulator — its op-count is already scalar-independent).
     */
    fixedWindowCT(point, n, bits) {
      const W = FW_WINDOW;
      const size = 1 << W;
      const mask = bitMask(W);
      const table = new Array(size);
      table[0] = this.ZERO;
      for (let i = 1; i < size; i++)
        table[i] = table[i - 1].add(point);
      const windows = Math.ceil(bits / W);
      let acc = this.ZERO;
      for (let window = windows - 1; window >= 0; window--) {
        if (window !== windows - 1)
          for (let d = 0; d < W; d++)
            acc = acc.double();
        const digit = Number(n >> BigInt(window * W) & mask);
        let sel = table[0];
        for (let i = 1; i < size; i++)
          sel = i === digit ? table[i] : sel;
        acc = acc.add(sel);
      }
      return { p: acc, f: acc };
    }
    shouldBlind(point, cofactor) {
      if (this.randomBytes === void 0)
        return false;
      if (cofactor === _1n3)
        return true;
      if (point !== this.BASE)
        return false;
      if (this.baseCanBeBlinded === void 0)
        this.baseCanBeBlinded = this.mulUnsafe(this.BASE, this.Point.Fn.ORDER).is0();
      return this.baseCanBeBlinded;
    }
    mulSecret(point, scalar, cofactor, transform) {
      return this.shouldBlind(point, cofactor) ? this.mulCTBlinded(point, scalar, transform) : this.mulCT(point, scalar, transform);
    }
    mulUnsafe(point, scalar, transform) {
      this.assertPoint(point);
      if (!isPosBig(scalar))
        throw new Error("invalid scalar");
      const W = getWindowSize(point);
      if (W === 1 || scalar >= this.Point.Fn.ORDER)
        return mulAddUnsafe(this.Point, [point], [scalar], true);
      const precomputes = this.getWnafPrecomputes(W, point, this.bits, transform);
      return this.wnafCachedCT(precomputes, scalar).p;
    }
    // Remembers the window size used for precomputed wNAF multiplication of the given point
    // and drops any previously built tables. Usually only the base point is precomputed.
    // W=1 resets the point to the un-precomputed (table-less) paths.
    // W is additionally capped so tables stay under ~2 GiB ({@link TABLE_BYTES_MAX}).
    setWindowSize(point, W) {
      this.assertPoint(point);
      validateW(W, this.bits);
      const windows = Math.ceil((this.bits + BLIND_BITS) / W) + 1;
      validateTableBytes(windows * 2 ** (W - 1), this.Point.Fp.BYTES);
      pointWindowSizes.set(point, W);
      this.wnafPrecomputes.delete(point);
    }
    // True when a window size is set: tables themselves are built lazily on first multiply.
    hasWindowSize(point) {
      return getWindowSize(point) !== 1;
    }
  };
  function mulAddUnsafe(c, points, scalars, allowOversized = false) {
    validatePointCons(c);
    validateMSMPoints(points, c);
    abool(allowOversized, "allowOversized");
    validateMSMScalars(scalars, c.Fn, allowOversized ? c.Fn.ORDER ** _4n2 : void 0);
    if (points.length !== scalars.length)
      throw new Error("arrays of points and scalars must have equal length");
    const tables = points.map((p) => oddMultiples(p, 4));
    const digits = scalars.map((n) => wnafDigits(n, 4));
    return wnafWalk(c.ZERO, tables, digits);
  }
  function createField(order, field, isLE) {
    if (field) {
      if (field.ORDER !== order)
        throw new Error("Field.ORDER must match order: Fp == p, Fn == n");
      validateField(field);
      return field;
    } else {
      return Field(order, { isLE });
    }
  }
  function createCurveFields(type, CURVE, curveOpts = {}, FpFnLE) {
    if (type !== "weierstrass" && type !== "edwards")
      throw new Error('expected curve type "weierstrass" or "edwards"');
    if (FpFnLE === void 0)
      FpFnLE = type === "edwards";
    if (!CURVE || typeof CURVE !== "object")
      throw new Error(`expected valid ${type} CURVE object`);
    validateObject(curveOpts);
    for (const p of ["p", "n", "h"]) {
      const val = CURVE[p];
      if (!(isPosBig(val) && val !== _0n3))
        throw new Error(`CURVE.${p} must be positive bigint`);
    }
    const Fp = createField(CURVE.p, curveOpts.Fp, FpFnLE);
    const Fn = createField(CURVE.n, curveOpts.Fn, FpFnLE);
    const _b = type === "weierstrass" ? "b" : "d";
    const params = ["Gx", "Gy", "a", _b];
    for (const p of params) {
      if (!Fp.isValid(CURVE[p]))
        throw new Error(`CURVE.${p} must be valid field element of CURVE.Fp`);
    }
    CURVE = Object.freeze(Object.assign({}, CURVE));
    return { CURVE, Fp, Fn };
  }
  function createKeygen(randomSecretKey, getPublicKey) {
    return function keygen(seed) {
      const secretKey = randomSecretKey(seed);
      return { secretKey, publicKey: getPublicKey(secretKey) };
    };
  }

  // node_modules/@noble/curves/abstract/weierstrass.js
  /*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
  var divNearest = (num2, den) => (num2 + (num2 >= 0 ? den : -den) / _2n2) / den;
  function _splitEndoScalar(k, basis, n) {
    aInRange("scalar", k, _0n4, n);
    const [[a1, b1], [a2, b2]] = basis;
    const c1 = divNearest(b2 * k, n);
    const c2 = divNearest(-b1 * k, n);
    let k1 = k - c1 * a1 - c2 * a2;
    let k2 = -c1 * b1 - c2 * b2;
    const k1neg = k1 < _0n4;
    const k2neg = k2 < _0n4;
    if (k1neg)
      k1 = -k1;
    if (k2neg)
      k2 = -k2;
    const MAX_NUM = bitMask(Math.ceil(bitLen(n) / 2)) + _1n4;
    if (k1 < _0n4 || k1 >= MAX_NUM || k2 < _0n4 || k2 >= MAX_NUM) {
      throw new Error("splitScalar (endomorphism): failed for k");
    }
    return { k1neg, k1, k2neg, k2 };
  }
  var _0n4 = /* @__PURE__ */ BigInt(0);
  var _1n4 = /* @__PURE__ */ BigInt(1);
  var _2n2 = /* @__PURE__ */ BigInt(2);
  var _3n2 = /* @__PURE__ */ BigInt(3);
  var _4n3 = /* @__PURE__ */ BigInt(4);
  function weierstrass(params, extraOpts = {}) {
    const validated = createCurveFields("weierstrass", params, extraOpts);
    const Fp = validated.Fp;
    const Fn = validated.Fn;
    let CURVE = validated.CURVE;
    const { h: cofactor, n: CURVE_ORDER } = CURVE;
    validateObject(extraOpts, {}, {
      allowInfinityPoint: "boolean",
      clearCofactor: "function",
      isTorsionFree: "function",
      fromBytes: "function",
      toBytes: "function",
      endo: "object",
      randomBytes: "function"
    });
    const { endo: endoOpts, allowInfinityPoint, clearCofactor, isTorsionFree, fromBytes, toBytes } = extraOpts;
    const randomBytes3 = extraOpts.randomBytes === void 0 ? randomBytes2 : extraOpts.randomBytes;
    if (endoOpts) {
      if (!Fp.is0(CURVE.a) || typeof endoOpts.beta !== "bigint" || !Array.isArray(endoOpts.basises)) {
        throw new Error('invalid endo: expected "beta": bigint and "basises": array');
      }
    }
    const endo = endoOpts ? {
      beta: endoOpts.beta,
      basises: endoOpts.basises.map((basis) => [...basis])
    } : void 0;
    const lengths = getWLengths(Fp, Fn);
    function assertCompressionIsSupported() {
      if (!Fp.isOdd)
        throw new Error("compression is not supported: Field does not have .isOdd()");
    }
    function pointToBytes2(_c, point, isCompressed) {
      if (point.is0()) {
        if (!allowInfinityPoint)
          throw new Error("bad point: ZERO");
        return Uint8Array.of(0);
      }
      const { x, y } = point.toAffine();
      const bx = Fp.toBytes(x);
      abool(isCompressed, "isCompressed");
      if (isCompressed) {
        assertCompressionIsSupported();
        const hasEvenY = !Fp.isOdd(y);
        return concatBytes2(pprefix(hasEvenY), bx);
      } else {
        return concatBytes2(Uint8Array.of(4), bx, Fp.toBytes(y));
      }
    }
    function pointFromBytes(bytes) {
      abytes2(bytes, void 0, "Point");
      const { publicKey: comp, publicKeyUncompressed: uncomp } = lengths;
      const length = bytes.length;
      const head = bytes[0];
      const tail = bytes.subarray(1);
      if (allowInfinityPoint && length === 1 && head === 0)
        return { x: Fp.ZERO, y: Fp.ZERO };
      if (length === comp && (head === 2 || head === 3)) {
        const x = Fp.fromBytes(tail);
        if (!Fp.isValid(x))
          throw new Error("bad point: is not on curve, wrong x");
        const y2 = weierstrassEquation(x);
        let y;
        try {
          y = Fp.sqrt(y2);
        } catch (sqrtError) {
          const err = sqrtError instanceof Error ? ": " + sqrtError.message : "";
          throw new Error("bad point: is not on curve, sqrt error" + err);
        }
        assertCompressionIsSupported();
        const evenY = Fp.isOdd(y);
        const evenH = (head & 1) === 1;
        if (evenH !== evenY)
          y = Fp.neg(y);
        return { x, y };
      } else if (length === uncomp && head === 4) {
        const L = Fp.BYTES;
        const x = Fp.fromBytes(tail.subarray(0, L));
        const y = Fp.fromBytes(tail.subarray(L, L * 2));
        if (!isValidXY(x, y))
          throw new Error("bad point: is not on curve");
        return { x, y };
      } else {
        throw new Error(`bad point: got length ${length}, expected compressed=${comp} or uncompressed=${uncomp}`);
      }
    }
    const encodePoint = toBytes === void 0 ? pointToBytes2 : toBytes;
    const decodePoint = fromBytes === void 0 ? pointFromBytes : fromBytes;
    const b3 = Fp.mul(CURVE.b, _3n2);
    const mulA = Fp.is0(CURVE.a) ? (_) => Fp.ZERO : (x) => Fp.mul(CURVE.a, x);
    function weierstrassEquation(x) {
      const x2 = Fp.sqr(x);
      const x3 = Fp.mul(x2, x);
      return Fp.add(Fp.add(x3, Fp.mul(x, CURVE.a)), CURVE.b);
    }
    function isValidXY(x, y) {
      const left = Fp.sqr(y);
      const right = weierstrassEquation(x);
      return Fp.eql(left, right);
    }
    if (!isValidXY(CURVE.Gx, CURVE.Gy))
      throw new Error("bad curve params: generator point");
    const _4a3 = Fp.mul(Fp.pow(CURVE.a, _3n2), _4n3);
    const _27b2 = Fp.mul(Fp.sqr(CURVE.b), BigInt(27));
    if (Fp.is0(Fp.add(_4a3, _27b2)))
      throw new Error("bad curve params: a or b");
    function acoord(title, n, banZero = false) {
      if (!Fp.isValid(n) || banZero && Fp.is0(n))
        throw new Error(`bad point coordinate ${title}`);
      return typeof n === "object" && n !== null ? Fp.create(n) : n;
    }
    function aprjpoint(other) {
      if (!(other instanceof Point))
        throw new Error("Weierstrass Point expected");
    }
    function splitEndoScalarN(k) {
      if (!endo || !endo.basises)
        throw new Error("no endo");
      return _splitEndoScalar(k, endo.basises, Fn.ORDER);
    }
    function pushWnafPair(points, scalars, p, k) {
      if (!Fn.isValid(k))
        throw new RangeError("invalid scalar: out of range");
      if (endo) {
        const { k1neg, k1, k2neg, k2 } = splitEndoScalarN(k);
        const psi = new Point(Fp.mul(p.X, endo.beta), p.Y, p.Z);
        points.push(k1neg ? p.negate() : p, k2neg ? psi.negate() : psi);
        scalars.push(k1, k2);
      } else {
        points.push(p);
        scalars.push(k);
      }
    }
    const validityCache = /* @__PURE__ */ new WeakSet();
    const _Point = class _Point {
      /** Does NOT validate if the point is valid. Use `.assertValidity()`. */
      constructor(X, Y, Z) {
        __publicField(this, "X");
        __publicField(this, "Y");
        __publicField(this, "Z");
        this.X = acoord("x", X);
        this.Y = acoord("y", Y, true);
        this.Z = acoord("z", Z);
        Object.freeze(this);
      }
      static CURVE() {
        return CURVE;
      }
      /** Does NOT validate if the point is valid. Use `.assertValidity()`. */
      static fromAffine(p) {
        const { x, y } = p || {};
        if (!p || !Fp.isValid(x) || !Fp.isValid(y))
          throw new Error("invalid affine point");
        if (p instanceof _Point)
          throw new Error("projective point not allowed");
        if (Fp.is0(x) && Fp.is0(y))
          return _Point.ZERO;
        return new _Point(x, y, Fp.ONE);
      }
      static fromBytes(bytes) {
        const P = _Point.fromAffine(decodePoint(abytes2(bytes, void 0, "point")));
        P.assertValidity();
        return P;
      }
      static fromHex(hex) {
        return _Point.fromBytes(hexToBytes2(hex));
      }
      get x() {
        return this.toAffine().x;
      }
      get y() {
        return this.toAffine().y;
      }
      /**
       * @param isLazy - true will defer table computation until the first multiplication
       */
      precompute(windowSize = 6, isLazy = true) {
        wnaf.setWindowSize(this, windowSize);
        if (!isLazy)
          this.multiply(_3n2);
        return this;
      }
      // TODO: return `this`
      /** A point on curve is valid if it conforms to equation. */
      assertValidity() {
        const p = this;
        if (p.is0()) {
          if (allowInfinityPoint && Fp.is0(p.X) && Fp.eql(p.Y, Fp.ONE) && Fp.is0(p.Z))
            return;
          throw new Error("bad point: ZERO");
        }
        if (validityCache.has(p))
          return;
        const { x, y } = p.toAffine();
        if (!Fp.isValid(x) || !Fp.isValid(y))
          throw new Error("bad point: x or y not field elements");
        if (!isValidXY(x, y))
          throw new Error("bad point: equation left != right");
        if (!p.isTorsionFree())
          throw new Error("bad point: not in prime-order subgroup");
        validityCache.add(p);
      }
      hasEvenY() {
        const { y } = this.toAffine();
        if (!Fp.isOdd)
          throw new Error("Field doesn't support isOdd");
        return !Fp.isOdd(y);
      }
      /** Compare one point to another. */
      equals(other) {
        aprjpoint(other);
        const { X: X1, Y: Y1, Z: Z1 } = this;
        const { X: X2, Y: Y2, Z: Z2 } = other;
        const U1 = Fp.eql(Fp.mul(X1, Z2), Fp.mul(X2, Z1));
        const U2 = Fp.eql(Fp.mul(Y1, Z2), Fp.mul(Y2, Z1));
        return U1 && U2;
      }
      /** Flips point to one corresponding to (x, -y) in Affine coordinates. */
      negate() {
        return new _Point(this.X, Fp.neg(this.Y), this.Z);
      }
      // Renes-Costello-Batina exception-free doubling formula.
      // There is 30% faster Jacobian formula, but it is not complete.
      // https://eprint.iacr.org/2015/1060, algorithm 3
      // Cost: 8M + 3S + 3*a + 2*b3 + 15add.
      double() {
        const { X: X1, Y: Y1, Z: Z1 } = this;
        let X3 = Fp.ZERO, Y3 = Fp.ZERO, Z3 = Fp.ZERO;
        let t0 = Fp.mul(X1, X1);
        let t1 = Fp.mul(Y1, Y1);
        let t2 = Fp.mul(Z1, Z1);
        let t3 = Fp.mul(X1, Y1);
        t3 = Fp.add(t3, t3);
        Z3 = Fp.mul(X1, Z1);
        Z3 = Fp.add(Z3, Z3);
        X3 = mulA(Z3);
        Y3 = Fp.mul(b3, t2);
        Y3 = Fp.add(X3, Y3);
        X3 = Fp.sub(t1, Y3);
        Y3 = Fp.add(t1, Y3);
        Y3 = Fp.mul(X3, Y3);
        X3 = Fp.mul(t3, X3);
        Z3 = Fp.mul(b3, Z3);
        t2 = mulA(t2);
        t3 = Fp.sub(t0, t2);
        t3 = mulA(t3);
        t3 = Fp.add(t3, Z3);
        Z3 = Fp.add(t0, t0);
        t0 = Fp.add(Z3, t0);
        t0 = Fp.add(t0, t2);
        t0 = Fp.mul(t0, t3);
        Y3 = Fp.add(Y3, t0);
        t2 = Fp.mul(Y1, Z1);
        t2 = Fp.add(t2, t2);
        t0 = Fp.mul(t2, t3);
        X3 = Fp.sub(X3, t0);
        Z3 = Fp.mul(t2, t1);
        Z3 = Fp.add(Z3, Z3);
        Z3 = Fp.add(Z3, Z3);
        return new _Point(X3, Y3, Z3);
      }
      // Renes-Costello-Batina exception-free addition formula.
      // There is 30% faster Jacobian formula, but it is not complete.
      // https://eprint.iacr.org/2015/1060, algorithm 1
      // Cost: 12M + 0S + 3*a + 3*b3 + 23add.
      add(other) {
        aprjpoint(other);
        const { X: X1, Y: Y1, Z: Z1 } = this;
        const { X: X2, Y: Y2, Z: Z2 } = other;
        let X3 = Fp.ZERO, Y3 = Fp.ZERO, Z3 = Fp.ZERO;
        let t0 = Fp.mul(X1, X2);
        let t1 = Fp.mul(Y1, Y2);
        let t2 = Fp.mul(Z1, Z2);
        let t3 = Fp.add(X1, Y1);
        let t4 = Fp.add(X2, Y2);
        t3 = Fp.mul(t3, t4);
        t4 = Fp.add(t0, t1);
        t3 = Fp.sub(t3, t4);
        t4 = Fp.add(X1, Z1);
        let t5 = Fp.add(X2, Z2);
        t4 = Fp.mul(t4, t5);
        t5 = Fp.add(t0, t2);
        t4 = Fp.sub(t4, t5);
        t5 = Fp.add(Y1, Z1);
        X3 = Fp.add(Y2, Z2);
        t5 = Fp.mul(t5, X3);
        X3 = Fp.add(t1, t2);
        t5 = Fp.sub(t5, X3);
        Z3 = mulA(t4);
        X3 = Fp.mul(b3, t2);
        Z3 = Fp.add(X3, Z3);
        X3 = Fp.sub(t1, Z3);
        Z3 = Fp.add(t1, Z3);
        Y3 = Fp.mul(X3, Z3);
        t1 = Fp.add(t0, t0);
        t1 = Fp.add(t1, t0);
        t2 = mulA(t2);
        t4 = Fp.mul(b3, t4);
        t1 = Fp.add(t1, t2);
        t2 = Fp.sub(t0, t2);
        t2 = mulA(t2);
        t4 = Fp.add(t4, t2);
        t0 = Fp.mul(t1, t4);
        Y3 = Fp.add(Y3, t0);
        t0 = Fp.mul(t5, t4);
        X3 = Fp.mul(t3, X3);
        X3 = Fp.sub(X3, t0);
        t0 = Fp.mul(t3, t1);
        Z3 = Fp.mul(t5, Z3);
        Z3 = Fp.add(Z3, t0);
        return new _Point(X3, Y3, Z3);
      }
      subtract(other) {
        aprjpoint(other);
        return this.add(other.negate());
      }
      is0() {
        return this.equals(_Point.ZERO);
      }
      /**
       * Constant time multiplication.
       * Uses precomputed tables (signed fixed-window wNAF) when available.
       * Uses scalar blinding and avoids endomorphism splitting in the secret-scalar path.
       * @param scalar - by which the point would be multiplied
       * @returns New point
       */
      multiply(scalar) {
        if (!Fn.isValidNot0(scalar))
          throw new RangeError("invalid scalar: out of range");
        const { p, f } = wnaf.mulSecret(this, scalar, cofactor, normalize);
        return normalize([p, f])[0];
      }
      /**
       * Non-constant-time multiplication. Uses width-4 wNAF with GLV endomorphism splitting
       * when available (two half-width scalars sharing one halved doubling chain).
       * It's faster, but should only be used when you don't care about
       * an exposed secret key e.g. sig verification, which works over *public* keys.
       */
      multiplyUnsafe(scalar) {
        const p = this;
        const sc = scalar;
        if (!Fn.isValid(sc))
          throw new RangeError("invalid scalar: out of range");
        if (sc === _0n4 || p.is0())
          return _Point.ZERO;
        if (sc === _1n4)
          return p;
        if (wnaf.hasWindowSize(this))
          return wnaf.mulUnsafe(p, sc, normalize);
        const points = [];
        const scalars = [];
        pushWnafPair(points, scalars, p, sc);
        return mulAddUnsafe(_Point, points, scalars);
      }
      /**
       * Non-constant-time double-scalar multiplication `a⋅this + b⋅other` (Strauss–Shamir).
       * Both walks share one doubling chain via {@link mulAddUnsafe}, and GLV endomorphism
       * (when available) halves the chain again by splitting each scalar into two half-width
       * parts. Used by ECDSA verification and public-key recovery for `R = u1⋅G + u2⋅P`.
       * Only for public scalars.
       */
      mulAddUnsafe(a, other, b) {
        aprjpoint(other);
        const points = [];
        const scalars = [];
        pushWnafPair(points, scalars, this, a);
        pushWnafPair(points, scalars, other, b);
        return mulAddUnsafe(_Point, points, scalars);
      }
      /**
       * Converts Projective point to affine (x, y) coordinates.
       * (X, Y, Z) ∋ (x=X/Z, y=Y/Z).
       * @param invertedZ - Z^-1 (inverted zero) - optional, precomputation is useful for invertBatch
       */
      toAffine(invertedZ) {
        const p = this;
        let iz = invertedZ;
        if (iz != null && !Fp.isValid(iz))
          throw new RangeError('"invertedZ" expected valid field element');
        const { X, Y, Z } = p;
        if (Fp.eql(Z, Fp.ONE))
          return { x: X, y: Y };
        const is0 = p.is0();
        if (iz == null)
          iz = is0 ? Fp.ONE : Fp.inv(Z);
        const x = Fp.mul(X, iz);
        const y = Fp.mul(Y, iz);
        const zz = Fp.mul(Z, iz);
        if (is0)
          return { x: Fp.ZERO, y: Fp.ZERO };
        if (!Fp.eql(zz, Fp.ONE))
          throw new Error("invZ was invalid");
        return { x, y };
      }
      /**
       * Checks whether Point is free of torsion elements (is in prime subgroup).
       * Always torsion-free for cofactor=1 curves.
       */
      isTorsionFree() {
        if (cofactor === _1n4)
          return true;
        if (isTorsionFree)
          return isTorsionFree(_Point, this);
        return wnaf.mulUnsafe(this, CURVE_ORDER).is0();
      }
      clearCofactor() {
        if (cofactor === _1n4)
          return this;
        if (clearCofactor)
          return clearCofactor(_Point, this);
        return this.multiplyUnsafe(cofactor);
      }
      isSmallOrder() {
        if (cofactor === _1n4)
          return this.is0();
        return this.clearCofactor().is0();
      }
      toBytes(isCompressed = true) {
        abool(isCompressed, "isCompressed");
        this.assertValidity();
        return encodePoint(_Point, this, isCompressed);
      }
      toHex(isCompressed = true) {
        return bytesToHex2(this.toBytes(isCompressed));
      }
      toString() {
        return `<Point ${this.is0() ? "ZERO" : this.toHex()}>`;
      }
    };
    __publicField(_Point, "BASE", new _Point(CURVE.Gx, CURVE.Gy, Fp.ONE));
    __publicField(_Point, "ZERO", new _Point(Fp.ZERO, Fp.ONE, Fp.ZERO));
    __publicField(_Point, "Fp", Fp);
    __publicField(_Point, "Fn", Fn);
    let Point = _Point;
    const normalize = (points) => normalizeZ(Point, points);
    const wnaf = new ScalarMultiplier(Point, randomBytes3);
    if (wnaf.bits >= 6)
      Point.BASE.precompute(6);
    Object.freeze(Point.prototype);
    Object.freeze(Point);
    return Point;
  }
  function pprefix(hasEvenY) {
    return Uint8Array.of(hasEvenY ? 2 : 3);
  }
  function getWLengths(Fp, Fn) {
    return {
      secretKey: Fn.BYTES,
      publicKey: 1 + Fp.BYTES,
      publicKeyUncompressed: 1 + 2 * Fp.BYTES,
      publicKeyHasPrefix: true,
      // Raw compact `(r || s)` signature width; DER and recovered signatures use
      // different lengths outside this helper.
      signature: 2 * Fn.BYTES
    };
  }

  // node_modules/@noble/curves/secp256k1.js
  /*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
  var secp256k1_CURVE = {
    p: BigInt("0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f"),
    n: BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141"),
    h: BigInt(1),
    a: BigInt(0),
    b: BigInt(7),
    Gx: BigInt("0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"),
    Gy: BigInt("0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8")
  };
  var secp256k1_ENDO = {
    beta: BigInt("0x7ae96a2b657c07106e64479eac3434e99cf0497512f58995c1396c28719501ee"),
    basises: [
      [BigInt("0x3086d221a7d46bcde86c90e49284eb15"), -BigInt("0xe4437ed6010e88286f547fa90abfe4c3")],
      [BigInt("0x114ca50f7a8e2f3f657c1108d9d44cfd8"), BigInt("0x3086d221a7d46bcde86c90e49284eb15")]
    ]
  };
  var _0n5 = /* @__PURE__ */ BigInt(0);
  var _2n3 = /* @__PURE__ */ BigInt(2);
  function sqrtMod(y) {
    const P = secp256k1_CURVE.p;
    const _3n3 = BigInt(3), _6n = BigInt(6), _11n = BigInt(11), _22n = BigInt(22);
    const _23n = BigInt(23), _44n = BigInt(44), _88n = BigInt(88);
    const b2 = y * y * y % P;
    const b3 = b2 * b2 * y % P;
    const b6 = pow2(b3, _3n3, P) * b3 % P;
    const b9 = pow2(b6, _3n3, P) * b3 % P;
    const b11 = pow2(b9, _2n3, P) * b2 % P;
    const b22 = pow2(b11, _11n, P) * b11 % P;
    const b44 = pow2(b22, _22n, P) * b22 % P;
    const b88 = pow2(b44, _44n, P) * b44 % P;
    const b176 = pow2(b88, _88n, P) * b88 % P;
    const b220 = pow2(b176, _44n, P) * b44 % P;
    const b223 = pow2(b220, _3n3, P) * b3 % P;
    const t1 = pow2(b223, _23n, P) * b22 % P;
    const t2 = pow2(t1, _6n, P) * b2 % P;
    const root = pow2(t2, _2n3, P);
    if (!Fpk1.eql(Fpk1.sqr(root), y))
      throw new Error("Cannot find square root");
    return root;
  }
  var Fpk1 = /* @__PURE__ */ Field(secp256k1_CURVE.p, { sqrt: sqrtMod });
  var Pointk1 = /* @__PURE__ */ weierstrass(secp256k1_CURVE, {
    Fp: Fpk1,
    endo: secp256k1_ENDO
  });
  var TAGGED_HASH_PREFIXES = /* @__PURE__ */ Object.create(null);
  function taggedHash(tag, ...messages) {
    let tagP = TAGGED_HASH_PREFIXES[tag];
    if (tagP === void 0) {
      const tagH = sha256(asciiToBytes(tag));
      tagP = concatBytes2(tagH, tagH);
      TAGGED_HASH_PREFIXES[tag] = tagP;
    }
    return sha256(concatBytes2(tagP, ...messages));
  }
  var pointToBytes = (point) => point.toBytes(true).slice(1);
  var affineXToBytes = ({ x }) => Fpk1.toBytes(x);
  var hasEven = (y) => !Fpk1.isOdd(y);
  function schnorrGetExtPubKey(priv) {
    const { Fn, BASE } = Pointk1;
    const d_ = Fn.fromBytes(abytes2(priv, 32, "secretKey"));
    const p = BASE.multiply(d_);
    const affine = p.toAffine();
    const scalar = hasEven(affine.y) ? d_ : Fn.neg(d_);
    return { scalar, bytes: affineXToBytes(affine) };
  }
  function lift_x(x) {
    const Fp = Fpk1;
    if (!Fp.isValidNot0(x))
      throw new Error("invalid x: Fail if x \u2265 p");
    const xx = Fp.sqr(x);
    const c = Fp.add(Fp.mulN(xx, x), BigInt(7));
    let y = Fp.sqrt(c);
    if (!hasEven(y))
      y = Fp.neg(y);
    const p = Pointk1.fromAffine({ x, y });
    p.assertValidity();
    return p;
  }
  var num = bytesToNumberBE;
  function challenge(...args) {
    return Pointk1.Fn.create(num(taggedHash("BIP0340/challenge", ...args)));
  }
  function schnorrGetPublicKey(secretKey) {
    return schnorrGetExtPubKey(secretKey).bytes;
  }
  function schnorrSign(message, secretKey, auxRand = randomBytes(32)) {
    const { Fn, BASE } = Pointk1;
    const m = copyBytes(abytes2(message, void 0, "message"));
    const { bytes: px, scalar: d } = schnorrGetExtPubKey(secretKey);
    const a = abytes2(auxRand, 32, "auxRand");
    const t = Fn.toBytes(d ^ num(taggedHash("BIP0340/aux", a)));
    const rand = taggedHash("BIP0340/nonce", t, px, m);
    const k_ = Fn.create(num(rand));
    if (k_ === _0n5)
      throw new Error("sign failed: k is zero");
    const p = BASE.multiply(k_);
    const affine = p.toAffine();
    const k = hasEven(affine.y) ? k_ : Fn.neg(k_);
    const rx = affineXToBytes(affine);
    const e = challenge(rx, px, m);
    const sig = new Uint8Array(64);
    sig.set(rx, 0);
    sig.set(Fn.toBytes(Fn.create(k + e * d)), 32);
    if (!schnorrVerify(sig, m, px))
      throw new Error("sign: Invalid signature produced");
    return sig;
  }
  function schnorrVerify(signature, message, publicKey) {
    const { Fp, Fn, BASE } = Pointk1;
    const sig = abytes2(signature, 64, "signature");
    const m = abytes2(message, void 0, "message");
    const pub = abytes2(publicKey, 32, "publicKey");
    try {
      const P = lift_x(num(pub));
      const rBytes = sig.subarray(0, 32);
      const r = num(rBytes);
      if (!Fp.isValidNot0(r))
        return false;
      const s = num(sig.subarray(32, 64));
      if (!Fn.isValidNot0(s))
        return false;
      const e = challenge(rBytes, pointToBytes(P), m);
      const R = BASE.mulAddUnsafe(s, P, Fn.neg(e));
      const { x, y } = R.toAffine();
      if (R.is0() || !hasEven(y) || !Fp.eql(x, r))
        return false;
      return true;
    } catch (error) {
      return false;
    }
  }
  var schnorr = /* @__PURE__ */ (() => {
    const size = 32;
    const seedLength = 48;
    const randomSecretKey = (seed) => {
      seed = seed === void 0 ? randomBytes(seedLength) : seed;
      return mapHashToField(abytes2(seed, seedLength, "seed"), secp256k1_CURVE.n);
    };
    return Object.freeze({
      keygen: createKeygen(randomSecretKey, schnorrGetPublicKey),
      getPublicKey: schnorrGetPublicKey,
      sign: schnorrSign,
      verify: schnorrVerify,
      Point: Pointk1,
      utils: Object.freeze({
        randomSecretKey,
        taggedHash,
        lift_x,
        pointToBytes
      }),
      lengths: Object.freeze({
        secretKey: size,
        publicKey: size,
        publicKeyHasPrefix: false,
        signature: size * 2,
        seed: seedLength
      })
    });
  })();
  return __toCommonJS(entry_exports);
})();


// @noble/hashes 2.5.0 — argon2id (MIT, Paul Miller). Empacotado com esbuild; ver LICENSE-noble.txt.
// Conferido contra o vetor de teste da RFC 9106 (tests/pow.test.mjs).
var NobleArgon2=(()=>{var ft=Object.defineProperty;var Tt=Object.getOwnPropertyDescriptor;var It=Object.getOwnPropertyNames;var Vt=Object.prototype.hasOwnProperty;var Bt=(n,t)=>{for(var r in t)ft(n,r,{get:t[r],enumerable:!0})},Lt=(n,t,r,a)=>{if(t&&typeof t=="object"||typeof t=="function")for(let c of It(t))!Vt.call(n,c)&&c!==r&&ft(n,c,{get:()=>t[c],enumerable:!(a=Tt(t,c))||a.enumerable});return n};var Mt=n=>Lt(ft({},"__esModule",{value:!0}),n);var Jt={};Bt(Jt,{argon2id:()=>St});function yt(n){return n instanceof Uint8Array||ArrayBuffer.isView(n)&&n.constructor.name==="Uint8Array"&&"BYTES_PER_ELEMENT"in n&&n.BYTES_PER_ELEMENT===1}var et=n=>n?`"${n}" `:"",st=(n,t)=>Object.prototype.hasOwnProperty.call(n,t);function q(n,t=""){if(typeof n!="number")throw new TypeError(et(t)+"expected number, got "+typeof n);if(!Number.isSafeInteger(n)||n<0)throw new RangeError(et(t)+"expected integer >= 0, got "+n);return n}function bt(n,t="outputLen"){if(q(n,t),n>=2**29)throw new RangeError(et(t)+"expected fewer than 2^29 bytes");return n}function C(n,t,r=""){if(yt(n)&&(t===void 0||n.length===t))return n;t!==void 0&&q(t,"length");let a=yt(n),c=t!==void 0?` of length ${t}`:"",i=a?`length=${n.length}`:`type=${typeof n}`,l=et(r)+"expected Uint8Array"+c+", got "+i;throw a?new RangeError(l):new TypeError(l)}function ut(n){return Uint8Array.from(C(n))}var _t=(n,t)=>{if(n===null||typeof n!="object"||Array.isArray(n)||Object.prototype.toString.call(n)!=="[object Object]")throw new TypeError(et(t==="object"?"":t)+"expected object, got type="+typeof n)},wt=(n,t)=>{if(_t(n,t),ArrayBuffer.isView(n))throw new TypeError(`"${t}" expected object, got ArrayBuffer view`);if(st(n,"__proto__"))throw new TypeError(`"${t}.__proto__" is not allowed`)};function ht(n,t=!0){if(t!==!0&&t!==!1)throw new TypeError('"checkFinished" expected boolean, got type='+typeof t);if(n.destroyed)throw new Error("hash was destroyed");if(t&&n.finished)throw new Error("digest() was already called")}function xt(n,t){C(n,void 0,"output");let r=t.outputLen;if(!(n.length>=r))throw new RangeError('"output" expected length >= '+r)}function nt(n){return new Uint8Array(n.buffer,n.byteOffset,n.byteLength)}function K(n){return new Uint32Array(n.buffer,n.byteOffset,Math.floor(n.byteLength/4))}function Z(...n){for(let t=0;t<n.length;t++)n[t].fill(0)}var gt=new Uint8Array(new Uint32Array([287454020]).buffer)[0]===68;function At(n){return n<<24&4278190080|n<<8&16711680|n>>>8&65280|n>>>24&255}var J=gt?n=>n:n=>At(n)>>>0;function Ut(n){for(let t=0;t<n.length;t++)n[t]=At(n[t]);return n}var rt=gt?n=>n:Ut;function jt(n){if(typeof n!="string")throw new TypeError("string expected");let t=new TextEncoder().encode(n);try{return new Uint8Array(t)}finally{Z(t)}}function ct(n,t=""){return typeof n=="string"?jt(n):C(n,void 0,t)}function at(n,t,r="opts",a=[]){wt(n,"defaults"),t!==void 0&&wt(t,r);let c=Object.assign(Object.create(null),n,t);if(t===void 0)return c;let i=Object.getPrototypeOf(t);if((i===Object.prototype||i===null)&&Object.getOwnPropertyNames(t).length===Object.keys(t).length)return c;for(let l of a.concat(Object.keys(n)))if(st(t,l))Object.prototype.propertyIsEnumerable.call(t,l)||(c[l]=t[l]);else if(l in t){for(let s=i;s!==null;s=Object.getPrototypeOf(s))if(st(s,l)){if(s===Object.prototype)break;throw new TypeError(`"${l}" option must be an own property`)}}return c}function Rt(n,t,r){let a=t(void 0);return n.outputLen=a.outputLen,n.blockLen=a.blockLen,n.canXOF=a.canXOF,n.create=c=>t(c),r&&Object.assign(n,r),Object.freeze(n)}function Et(n,t){return Rt((a,c)=>{let i=n(c);try{return i.update(a).digest()}catch(l){throw i.destroy(),l}},n,t)}var Ot=(()=>{let n="0123456789abcdefea489fd61c02b753b8c052fdae3671947931dcbe265a40f8905724afe1bc683d2c6a0b834d75fe19c51fed4a0763928bdb7ec13950f4862a6fe9b308c2d714a5a2847615fb9e3cd0",t=new Uint8Array(256);for(let r=0;r<256;r++)t[r]=parseInt(n[r%160],16);return t})();var Ht=["dkLen","key","salt","personalization"],D=Int32Array.from([4089235720,1779033703,2227873595,3144134277,4271175723,1013904242,1595750129,2773480762,2917565137,1359893119,725511199,2600822924,4215389547,528734635,327033209,1541459225]),Gt=(()=>{let n=new Uint8Array(192);for(let t=0;t<192;t++)n[t]=Ot[t]<<1;return n})(),v=rt;function Pt(n,t={},r,a,c){if(q(r),n<=0||n>r)throw new Error('"dkLen" must be 1..'+r+", got "+n);let{key:i,salt:l,personalization:s}=t;if(i!==void 0&&(i.length<1||i.length>r))throw new Error('"key" expected to be undefined or of length=1..'+r);l!==void 0&&C(l,a,"salt"),s!==void 0&&C(s,c,"personalization")}var pt=class{S;buffer;buffer32;words;finished=!1;destroyed=!1;length=0;pos=0;blockLen;outputLen;canXOF=!1;constructor(t,r,a){q(t),q(r),this.blockLen=t,this.outputLen=r,this.buffer=new Uint8Array(t),this.words=a||Uint32Array,this.buffer32=new this.words(this.buffer.buffer,0,t>>>2)}update(t){ht(this),C(t);let{blockLen:r,buffer:a,buffer32:c}=this,i=t.length,l=t.byteOffset,s=t.buffer;for(let u=0;u<i;){this.pos===r&&(v(c),this.compress(c,0,!1),v(c),this.pos=0);let p=Math.min(r-this.pos,i-u),h=l+u;if(p===r&&!(h%4)&&u+p<i){let d=new this.words(s,h,Math.floor((i-u)/4));v(d);for(let w=0;u+r<i;w+=c.length,u+=r)this.length+=r,this.compress(d,w,!1);v(d);continue}a.set(u===0&&p===i?t:t.subarray(u,u+p),this.pos),this.pos+=p,this.length+=p,u+=p}return this}digestInto(t){if(ht(this),xt(t,this),t.byteOffset&3)throw new RangeError('"output" expected 4-byte aligned byteOffset, got '+t.byteOffset);let{pos:r,buffer32:a}=this;this.finished=!0,this.buffer.fill(0,r),v(a),this.compress(a,0,!0),v(a);let c=this.get(),i=t===this.buffer?a:K(t),l=Math.floor(this.outputLen/4);for(let h=0;h<l;h++)i[h]=J(c[h]);let s=this.outputLen%4;if(!s)return;let u=l*4,p=c[l];for(let h=0;h<s;h++)t[u+h]=p>>>8*h}digest(){let{buffer:t,outputLen:r}=this;this.digestInto(t);let a=t.slice(0,r);return this.destroy(),a}_cloneInto(t){let{buffer:r,length:a,finished:c,destroyed:i,outputLen:l,pos:s}=this;return t||=new this.constructor({dkLen:l}),this.S&&t.S.set(this.S),t.buffer.set(r),t.destroyed=i,t.finished=c,t.length=a,t.pos=s,t.outputLen=l,t}clone(){return this._cloneInto()}},dt=class extends pt{S=D.slice();constructor(t={}){t=at({},t,"opts",Ht);let r=t.dkLen===void 0?64:t.dkLen;super(128,r,Int32Array),Pt(r,t,64,16,16);let{key:a,personalization:c,salt:i}=t,l=0;a!==void 0&&(C(a,void 0,"key"),l=a.length);let s=this.S;if(s[0]^=this.outputLen|l<<8|65536|1<<24,i!==void 0){let u=K(ut(i));for(let p=0;p<4;p++)s[8+p]^=J(u[p])}if(c!==void 0){let u=K(ut(c));for(let p=0;p<4;p++)s[12+p]^=J(u[p])}if(a!==void 0){let u=new Uint8Array(this.blockLen);u.set(a),this.update(u),Z(u)}}get(){return this.S}compress(t,r,a){let c=this.length,i=this.S,l=i[0],s=i[1],u=i[2],p=i[3],h=i[4],d=i[5],w=i[6],b=i[7],B=i[8],x=i[9],L=i[10],g=i[11],T=i[12],A=i[13],k=i[14],m=i[15],E=D[0],O=D[1],I=D[2],S=D[3],M=D[4],_=D[5],U=D[6],j=D[7],G=D[8]^(c|0),V=D[9]^(c/4294967296|0),P=D[10],R=D[11],$=a?~D[12]:D[12],H=a?~D[13]:D[13],z=D[14],F=D[15],o=0,e=0,y=0,Y=Gt;for(let N=0;N<192;N+=16)y=Y[N],e=l+B|0,o=+(e>>>0<l>>>0),l=e+t[r+y]|0,o=o+ +(l>>>0<e>>>0)|0,s=((s+x|0)+t[r+y+1]|0)+o|0,o=V^s,e=G^l,V=e,G=o,e=E+G|0,O=(O+V|0)+ +(e>>>0<E>>>0)|0,E=e,o=x^O,e=B^E,x=o>>>24|e<<8,B=o<<8|e>>>24,y=Y[N+1],e=l+B|0,o=+(e>>>0<l>>>0),l=e+t[r+y]|0,o=o+ +(l>>>0<e>>>0)|0,s=((s+x|0)+t[r+y+1]|0)+o|0,o=V^s,e=G^l,V=o>>>16|e<<16,G=o<<16|e>>>16,e=E+G|0,O=(O+V|0)+ +(e>>>0<E>>>0)|0,E=e,o=x^O,e=B^E,x=o<<1|e>>>31,B=o>>>31|e<<1,y=Y[N+2],e=u+L|0,o=+(e>>>0<u>>>0),u=e+t[r+y]|0,o=o+ +(u>>>0<e>>>0)|0,p=((p+g|0)+t[r+y+1]|0)+o|0,o=R^p,e=P^u,R=e,P=o,e=I+P|0,S=(S+R|0)+ +(e>>>0<I>>>0)|0,I=e,o=g^S,e=L^I,g=o>>>24|e<<8,L=o<<8|e>>>24,y=Y[N+3],e=u+L|0,o=+(e>>>0<u>>>0),u=e+t[r+y]|0,o=o+ +(u>>>0<e>>>0)|0,p=((p+g|0)+t[r+y+1]|0)+o|0,o=R^p,e=P^u,R=o>>>16|e<<16,P=o<<16|e>>>16,e=I+P|0,S=(S+R|0)+ +(e>>>0<I>>>0)|0,I=e,o=g^S,e=L^I,g=o<<1|e>>>31,L=o>>>31|e<<1,y=Y[N+4],e=h+T|0,o=+(e>>>0<h>>>0),h=e+t[r+y]|0,o=o+ +(h>>>0<e>>>0)|0,d=((d+A|0)+t[r+y+1]|0)+o|0,o=H^d,e=$^h,H=e,$=o,e=M+$|0,_=(_+H|0)+ +(e>>>0<M>>>0)|0,M=e,o=A^_,e=T^M,A=o>>>24|e<<8,T=o<<8|e>>>24,y=Y[N+5],e=h+T|0,o=+(e>>>0<h>>>0),h=e+t[r+y]|0,o=o+ +(h>>>0<e>>>0)|0,d=((d+A|0)+t[r+y+1]|0)+o|0,o=H^d,e=$^h,H=o>>>16|e<<16,$=o<<16|e>>>16,e=M+$|0,_=(_+H|0)+ +(e>>>0<M>>>0)|0,M=e,o=A^_,e=T^M,A=o<<1|e>>>31,T=o>>>31|e<<1,y=Y[N+6],e=w+k|0,o=+(e>>>0<w>>>0),w=e+t[r+y]|0,o=o+ +(w>>>0<e>>>0)|0,b=((b+m|0)+t[r+y+1]|0)+o|0,o=F^b,e=z^w,F=e,z=o,e=U+z|0,j=(j+F|0)+ +(e>>>0<U>>>0)|0,U=e,o=m^j,e=k^U,m=o>>>24|e<<8,k=o<<8|e>>>24,y=Y[N+7],e=w+k|0,o=+(e>>>0<w>>>0),w=e+t[r+y]|0,o=o+ +(w>>>0<e>>>0)|0,b=((b+m|0)+t[r+y+1]|0)+o|0,o=F^b,e=z^w,F=o>>>16|e<<16,z=o<<16|e>>>16,e=U+z|0,j=(j+F|0)+ +(e>>>0<U>>>0)|0,U=e,o=m^j,e=k^U,m=o<<1|e>>>31,k=o>>>31|e<<1,y=Y[N+8],e=l+L|0,o=+(e>>>0<l>>>0),l=e+t[r+y]|0,o=o+ +(l>>>0<e>>>0)|0,s=((s+g|0)+t[r+y+1]|0)+o|0,o=F^s,e=z^l,F=e,z=o,e=M+z|0,_=(_+F|0)+ +(e>>>0<M>>>0)|0,M=e,o=g^_,e=L^M,g=o>>>24|e<<8,L=o<<8|e>>>24,y=Y[N+9],e=l+L|0,o=+(e>>>0<l>>>0),l=e+t[r+y]|0,o=o+ +(l>>>0<e>>>0)|0,s=((s+g|0)+t[r+y+1]|0)+o|0,o=F^s,e=z^l,F=o>>>16|e<<16,z=o<<16|e>>>16,e=M+z|0,_=(_+F|0)+ +(e>>>0<M>>>0)|0,M=e,o=g^_,e=L^M,g=o<<1|e>>>31,L=o>>>31|e<<1,y=Y[N+10],e=u+T|0,o=+(e>>>0<u>>>0),u=e+t[r+y]|0,o=o+ +(u>>>0<e>>>0)|0,p=((p+A|0)+t[r+y+1]|0)+o|0,o=V^p,e=G^u,V=e,G=o,e=U+G|0,j=(j+V|0)+ +(e>>>0<U>>>0)|0,U=e,o=A^j,e=T^U,A=o>>>24|e<<8,T=o<<8|e>>>24,y=Y[N+11],e=u+T|0,o=+(e>>>0<u>>>0),u=e+t[r+y]|0,o=o+ +(u>>>0<e>>>0)|0,p=((p+A|0)+t[r+y+1]|0)+o|0,o=V^p,e=G^u,V=o>>>16|e<<16,G=o<<16|e>>>16,e=U+G|0,j=(j+V|0)+ +(e>>>0<U>>>0)|0,U=e,o=A^j,e=T^U,A=o<<1|e>>>31,T=o>>>31|e<<1,y=Y[N+12],e=h+k|0,o=+(e>>>0<h>>>0),h=e+t[r+y]|0,o=o+ +(h>>>0<e>>>0)|0,d=((d+m|0)+t[r+y+1]|0)+o|0,o=R^d,e=P^h,R=e,P=o,e=E+P|0,O=(O+R|0)+ +(e>>>0<E>>>0)|0,E=e,o=m^O,e=k^E,m=o>>>24|e<<8,k=o<<8|e>>>24,y=Y[N+13],e=h+k|0,o=+(e>>>0<h>>>0),h=e+t[r+y]|0,o=o+ +(h>>>0<e>>>0)|0,d=((d+m|0)+t[r+y+1]|0)+o|0,o=R^d,e=P^h,R=o>>>16|e<<16,P=o<<16|e>>>16,e=E+P|0,O=(O+R|0)+ +(e>>>0<E>>>0)|0,E=e,o=m^O,e=k^E,m=o<<1|e>>>31,k=o>>>31|e<<1,y=Y[N+14],e=w+B|0,o=+(e>>>0<w>>>0),w=e+t[r+y]|0,o=o+ +(w>>>0<e>>>0)|0,b=((b+x|0)+t[r+y+1]|0)+o|0,o=H^b,e=$^w,H=e,$=o,e=I+$|0,S=(S+H|0)+ +(e>>>0<I>>>0)|0,I=e,o=x^S,e=B^I,x=o>>>24|e<<8,B=o<<8|e>>>24,y=Y[N+15],e=w+B|0,o=+(e>>>0<w>>>0),w=e+t[r+y]|0,o=o+ +(w>>>0<e>>>0)|0,b=((b+x|0)+t[r+y+1]|0)+o|0,o=H^b,e=$^w,H=o>>>16|e<<16,$=o<<16|e>>>16,e=I+$|0,S=(S+H|0)+ +(e>>>0<I>>>0)|0,I=e,o=x^S,e=B^I,x=o<<1|e>>>31,B=o>>>31|e<<1;i[0]^=l^E,i[1]^=s^O,i[2]^=u^I,i[3]^=p^S,i[4]^=h^M,i[5]^=d^_,i[6]^=w^U,i[7]^=b^j,i[8]^=B^G,i[9]^=x^V,i[10]^=L^P,i[11]^=g^R,i[12]^=T^$,i[13]^=A^H,i[14]^=k^z,i[15]^=m^F}destroy(){this.destroyed=!0,Z(this.buffer32,this.S)}},tt=Et(n=>new dt(n));var lt={Argon2d:0,Argon2i:1,Argon2id:2},it=4,kt=(n,t="")=>n===void 0?Uint8Array.of():ct(n,t),f=new Int32Array(768),X=(n,t,r)=>((n>>>0)+.5)*4656612873077393e-25*((t>>>0)+.5)-(r^-2147483648)*23283064365386963e-26|0;function W(n,t){n&=511,t&=1023;let r=0,a=0,c=0,i=f[n],l=f[n+1],s=f[n+2],u=f[n+3],p=f[n+4],h=f[n+5],d=f[n+6],w=f[n+7],b=f[n+8],B=f[n+9],x=f[n+10],L=f[n+11],g=f[n+12],T=f[n+13],A=f[n+14],k=f[n+15],m=f[n+16],E=f[n+17],O=f[n+18],I=f[n+19],S=f[n+20],M=f[n+21],_=f[n+22],U=f[n+23],j=f[n+24],G=f[n+25],V=f[n+26],P=f[n+27],R=f[n+28],$=f[n+29],H=f[n+30],z=f[n+31];for(let F=0;r=(i+b|0)+(Math.imul(i,b)<<1)|0,l=(l+B|0)+X(i,b,r)|0,i=r,c=G^l,G=j^i,j=c,r=(s+x|0)+(Math.imul(s,x)<<1)|0,u=(u+L|0)+X(s,x,r)|0,s=r,c=P^u,P=V^s,V=c,r=(p+g|0)+(Math.imul(p,g)<<1)|0,h=(h+T|0)+X(p,g,r)|0,p=r,c=$^h,$=R^p,R=c,r=(d+A|0)+(Math.imul(d,A)<<1)|0,w=(w+k|0)+X(d,A,r)|0,d=r,c=z^w,z=H^d,H=c,r=(m+j|0)+(Math.imul(m,j)<<1)|0,E=(E+G|0)+X(m,j,r)|0,m=r,c=B^E,a=b^m,B=c>>>24|a<<8,b=c<<8|a>>>24,r=(O+V|0)+(Math.imul(O,V)<<1)|0,I=(I+P|0)+X(O,V,r)|0,O=r,c=L^I,a=x^O,L=c>>>24|a<<8,x=c<<8|a>>>24,r=(S+R|0)+(Math.imul(S,R)<<1)|0,M=(M+$|0)+X(S,R,r)|0,S=r,c=T^M,a=g^S,T=c>>>24|a<<8,g=c<<8|a>>>24,r=(_+H|0)+(Math.imul(_,H)<<1)|0,U=(U+z|0)+X(_,H,r)|0,_=r,c=k^U,a=A^_,k=c>>>24|a<<8,A=c<<8|a>>>24,r=(i+b|0)+(Math.imul(i,b)<<1)|0,l=(l+B|0)+X(i,b,r)|0,i=r,c=G^l,a=j^i,G=c>>>16|a<<16,j=c<<16|a>>>16,r=(s+x|0)+(Math.imul(s,x)<<1)|0,u=(u+L|0)+X(s,x,r)|0,s=r,c=P^u,a=V^s,P=c>>>16|a<<16,V=c<<16|a>>>16,r=(p+g|0)+(Math.imul(p,g)<<1)|0,h=(h+T|0)+X(p,g,r)|0,p=r,c=$^h,a=R^p,$=c>>>16|a<<16,R=c<<16|a>>>16,r=(d+A|0)+(Math.imul(d,A)<<1)|0,w=(w+k|0)+X(d,A,r)|0,d=r,c=z^w,a=H^d,z=c>>>16|a<<16,H=c<<16|a>>>16,r=(m+j|0)+(Math.imul(m,j)<<1)|0,E=(E+G|0)+X(m,j,r)|0,m=r,c=B^E,a=b^m,B=c<<1|a>>>31,b=c>>>31|a<<1,r=(O+V|0)+(Math.imul(O,V)<<1)|0,I=(I+P|0)+X(O,V,r)|0,O=r,c=L^I,a=x^O,L=c<<1|a>>>31,x=c>>>31|a<<1,r=(S+R|0)+(Math.imul(S,R)<<1)|0,M=(M+$|0)+X(S,R,r)|0,S=r,c=T^M,a=g^S,T=c<<1|a>>>31,g=c>>>31|a<<1,r=(_+H|0)+(Math.imul(_,H)<<1)|0,U=(U+z|0)+X(_,H,r)|0,_=r,c=k^U,a=A^_,k=c<<1|a>>>31,A=c>>>31|a<<1,!F;F++)a=b,b=x,x=g,g=A,A=a,c=B,B=L,L=T,T=k,k=c,a=m,m=S,S=a,a=O,O=_,_=a,c=E,E=M,M=c,c=I,I=U,U=c,a=H,H=R,R=V,V=j,j=a,c=z,z=$,$=P,P=G,G=c;f[t]=i,f[t+1]=l,f[t+2]=s,f[t+3]=u,f[t+32]=p,f[t+33]=h,f[t+34]=d,f[t+35]=w,f[t+64]=A,f[t+65]=k,f[t+66]=b,f[t+67]=B,f[t+96]=x,f[t+97]=L,f[t+98]=g,f[t+99]=T,f[t+128]=S,f[t+129]=M,f[t+130]=_,f[t+131]=U,f[t+160]=m,f[t+161]=E,f[t+162]=O,f[t+163]=I,f[t+192]=V,f[t+193]=P,f[t+194]=R,f[t+195]=$,f[t+224]=H,f[t+225]=z,f[t+226]=j,f[t+227]=G}function ot(n,t,r,a,c){t&=1073741823,r&=1073741823,a&=1073741823;for(let i=0;i<256;i+=4)f[i]=n[t+i]^n[r+i],f[i+1]=n[t+i+1]^n[r+i+1],f[i+2]=n[t+i+2]^n[r+i+2],f[i+3]=n[t+i+3]^n[r+i+3];if(W(0,256),W(32,260),W(64,264),W(96,268),W(128,272),W(160,276),W(192,280),W(224,284),W(256,512),W(288,516),W(320,520),W(352,524),W(384,528),W(416,532),W(448,536),W(480,540),c)for(let i=0;i<256;i+=4)n[a+i]^=f[i]^f[512+i],n[a+i+1]^=f[i+1]^f[513+i],n[a+i+2]^=f[i+2]^f[514+i],n[a+i+3]^=f[i+3]^f[515+i];else for(let i=0;i<256;i+=4)n[a+i]=f[i]^f[512+i],n[a+i+1]=f[i+1]^f[513+i],n[a+i+2]=f[i+2]^f[514+i],n[a+i+3]=f[i+3]^f[515+i]}function mt(n,t){let r=nt(n),a=new Uint32Array(1),c=nt(a);a[0]=J(t);let i=tt.create({dkLen:Math.min(t,64)}),l;try{l=i.update(c).update(r).digest()}catch(u){throw i.destroy(),u}if(t<=64)return l;let s;try{s=new Uint8Array(t),s.set(l.subarray(0,32));let u=32,p=tt.create(),h=tt.create();try{for(;t-u>64;u+=32)p._cloneInto(h).update(l).digestInto(l),s.set(l.subarray(0,32),u)}finally{h.destroy(),p.destroy()}let d=tt.create({dkLen:t-u});try{d.update(l).digestInto(s.subarray(u))}finally{d.destroy()}return s}catch(u){throw s&&Z(s),u}finally{Z(l,a)}}function $t(n,t,r,a,c,i,l=!1){let s;n===0?t===0?s=c-1:l?s=t*a+c-1:s=t*a+(c==0?-1:0):l?s=r-a+c-1:s=r-a+(c==0?-1:0);let u=n!==0&&t!==it-1?(t+1)*a:0,p=Math.imul(i,i),h=(i*i-(p>>>0))*23283064365386963e-26+.5>>>0,d=Math.imul(s,h),w=(s*h-(d>>>0))*23283064365386963e-26+.5|0,b=u+(s-1-w);return b>=r?b-r:b}var zt=4294967296,Dt=1048576,Nt=1073741824;function Q(n){return Number.isSafeInteger(n)&&n>=0&&n<zt}var Ft=["t","m","p","version","key","personalization","dkLen","asyncTick","maxmem","onProgress"];function Yt(n={}){n=at({},n,"opts",Ft);let t=Object.assign(Object.create(null),{t:3,m:Dt,p:1,version:19,dkLen:32,maxmem:Nt,asyncTick:10});for(let[p,h]of Object.entries(n))h!==void 0&&(t[p]=h);let{dkLen:r,p:a,m:c,t:i,version:l,onProgress:s,asyncTick:u}=t;if(q(r,"dkLen"),q(a,"p"),q(c,"m"),q(i,"t"),!Q(r)||r<4)throw new RangeError('"dkLen" must be 4..');if(bt(r,"dkLen"),!Q(a)||a<1||a>=Math.pow(2,24))throw new RangeError('"p" must be 1..2^24');if(!Q(c))throw new RangeError('"m" must be 0..2^32');if(!Q(i)||i<1)throw new RangeError('"t" (iterations) must be 1..2^32');if(s!==void 0&&typeof s!="function")throw new TypeError('"onProgress" must be a function');if(q(u,"asyncTick"),!Q(c)||c<8*a)throw new RangeError('"m" (memory) must be at least 8*p bytes');if(q(l,"version"),l!==16&&l!==19)throw new RangeError('"version" must be 0x10 or 0x13, got '+l);return t}function Xt(n,t,r,a){let c=[],i=new Uint32Array(1),l=nt(i),s,u,p=!1,h=(d,w)=>(typeof d=="string"&&c.push(w),w);try{let d=h(n,ct(n,"password")),w=h(t,ct(t,"salt"));if(!Q(d.length))throw new RangeError('"password" must be less of length 1..4Gb');if(!Q(w.length)||w.length<8)throw new RangeError('"salt" must be of length 8..4Gb');if(!Object.values(lt).includes(r))throw new Error('"type" was invalid');let{p:b,dkLen:B,m:x,t:L,version:g,key:T,personalization:A,maxmem:k,onProgress:m,asyncTick:E}=Yt(a),O=T;T=h(O,kt(O,"key"));let I=A;if(A=h(I,kt(I,"personalization")),!Q(T.length))throw new RangeError('"key" must be of length 0..4Gb');if(!Q(A.length))throw new RangeError('"personalization" must be of length 0..4Gb');s=tt.create();for(let S of[b,B,x,L,g,r])i[0]=J(S),s.update(l);for(let S of[d,w,T,A])i[0]=J(S.length),s.update(l).update(S);return u=new Uint32Array(18),s.digestInto(nt(u)),p=!0,{H0:u,p:b,dkLen:B,m:x,t:L,version:g,maxmem:k,onProgress:m,asyncTick:E}}finally{s&&s.destroy(),Z(i,...c),!p&&u&&Z(u)}}function Wt(n,t,r,a){let{H0:c,p:i,dkLen:l,m:s,t:u,version:p,maxmem:h,onProgress:d,asyncTick:w}=Xt(n,t,r,a),b;try{let B=i,x=4*i*Math.floor(s/(it*i)),L=Math.floor(x/i),g=Math.floor(L/it),T=x*1024;if(q(h,"maxmem"),!Q(h))throw new RangeError('"maxmem" expected <2**32, got '+h);if(T>h)throw new RangeError('"maxmem" limit was hit: memUsed(mP*1024)='+T+", maxmem="+h);if(l>h)throw new RangeError('"maxmem" limit was hit: dkLen='+l+", maxmem="+h);b=new Int32Array(T/4);for(let k=0;k<i;k++){let m=256*L*k;c[17]=J(k);for(let E=0;E<2;E++){c[16]=J(E);let O=mt(c,1024);try{b.set(rt(K(O)),m+E*256)}finally{Z(O)}}}let A;if(d){let k=u*it*i*g-2*i,m=Math.max(Math.floor(k/1e4),1),E=0;A=()=>{E++,d&&(!(E%m)||E===k)&&d(E/k)}}return{type:r,mP:x,p:i,t:u,version:p,B:b,laneLen:L,lanes:B,segmentLen:g,dkLen:l,perBlock:A,asyncTick:w}}catch(B){throw b&&Z(b),B}finally{Z(c)}}function Zt(n,t,r,a){let c=new Uint32Array(256);try{for(let i=0;i<t;i++)for(let l=0;l<256;l++)c[l]^=n[256*(r*i+r-1)+l];return mt(rt(c),a)}finally{Z(c)}}function qt(n,t,r,a){let c=new Int32Array(1024),i=Wt(t,r,n,a),{mP:l,p:s,t:u,version:p,B:h,laneLen:d,lanes:w,segmentLen:b,perBlock:B}=i;try{c[262]=l,c[264]=u,c[266]=n;for(let x=0;x<u;x++){let L=x>0&&p===19;c[256]=x;for(let g=0;g<it;g++){c[260]=g;let T=n==lt.Argon2i||n==lt.Argon2id&&x===0&&g<2;for(let A=0;A<s;A++){c[258]=A,c[268]=0;let k=0;x===0&&g===0&&(k=2,T&&(c[268]++,ot(c,256,2*256,3*256,!1),ot(c,3*256,2*256,0,!1)));let m=A*d,E=m+d-1,O=m+g*b+k,I=O===m?E:O-1;for(let S=k;S<b;S++,O++){B&&(Z(f),B());let M,_;if(T){let V=S&127;V===0&&(c[268]++,ot(c,256,2*256,3*256,!1),ot(c,3*256,2*256,0,!1)),M=c[2*V]>>>0,_=c[2*V+1]>>>0}else{let V=256*I;M=h[V]>>>0,_=h[V+1]>>>0}let U=x===0&&g===0?A:w===1?0:_%w,j=$t(x,g,d,b,S,M,U===A),G=d*U+j;ot(h,256*I,256*G,O*256,L),I=O}}}}return Zt(h,s,d,i.dkLen)}finally{Z(f,c,h)}}var St=(n,t,r={})=>qt(lt.Argon2id,n,t,r);return Mt(Jt);})();
export const argon2id = NobleArgon2.argon2id;


// Blokun · conferência das partes da pool no relay (auditoria C3). Um módulo só para os dois relays:
// o servidor próprio (Node, Argon2id nativo) e o da Cloudflare (Worker, Argon2id em JavaScript).
// Sem imports: no Worker este arquivo é concatenado ao relay.js pelo relay/build.mjs.

const POOL_ZERO_HEX = '0'.repeat(64);
const poolU32 = (u, o) => ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0;
const poolAlvoDe = (bits) => {
  const e = bits >>> 24, m = BigInt(bits & 0x7fffff);
  return e <= 3 ? m >> BigInt(8 * (3 - e)) : m << BigInt(8 * (e - 3));
};
const poolHex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
const poolDeBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function extrairMetaParte(b) {
  if (b.length < 90 || b[0] !== 1) return null;
  let o = 82; const lc = (b[o] << 8) | b[o + 1]; o += 2 + lc; const nr = b[o]; o += 1 + 32 * nr;
  if (o + 2 > b.length) return null;
  const lm = (b[o] << 8) | b[o + 1]; o += 2;
  if (lm < 74 || o + lm > b.length) return null;
  const meta = b.subarray(o, o + lm);
  return meta[0] === 2 ? meta : null;
}

// Regra 2 da pool (src/pool/regra.js): desde esta altura a sobra dos pequenos nunca fica sem dono.
export const POOL_REGRA_2 = { 'blokun-1': 1750 };
// Regra 3: desde esta altura a coinbase da parte termina com o sinal do Endereço Raiz. Mesmo número de regra.js.
export const POOL_REGRA_3 = { 'blokun-1': 3200 };
const POOL_SINAL_RAIZ = '/raiz2/';
const POOL_MINIMO = 10_000_000n; // 0,1 BLUN

/** Altura do bloco e saídas da coinbase que vem dentro da parte; null se o formato não confere. */
export function coinbaseDaParte(b) {
  const lc = (b[82] << 8) | b[83], c = b.subarray(84, 84 + lc);
  if (c.length !== lc || lc < 8 || c[0] !== 1 || c[1] !== 0) return null;
  const altura = poolU32(c, 2); let o = 7 + c[6];
  const n = c[o++]; if (!n || c.length !== o + n * 41) return null;
  const saidas = [];
  for (let i = 0; i < n; i++, o += 41) {
    saidas.push({ valor: (BigInt(poolU32(c, o)) << 32n) | BigInt(poolU32(c, o + 4)), semDono: c.subarray(o + 9, o + 41).every((x) => x === 0) });
  }
  return { altura, saidas, texto: String.fromCharCode(...c.subarray(7, 7 + c[6])) };
}

/**
 * Parte feita pela regra antiga: a soma dos pequenos (menos de 0,1 BLUN) foi para o endereço sem dono e a taxa
 * ficou nos 2% exatos. Na regra 2 essa soma sempre muda a taxa ou vira um pagamento de 0,1 BLUN.
 */
export function parteDaRegraAntiga(b, desde) {
  const c = coinbaseDaParte(b);
  if (!c || desde == null || c.altura < desde) return false;
  const total = c.saidas.reduce((s, o) => s + o.valor, 0n), perdido = c.saidas.reduce((s, o) => s + (o.semDono ? o.valor : 0n), 0n);
  return perdido > 0n && perdido < POOL_MINIMO && c.saidas[0].valor === (total * 2n) / 100n;
}

/** O aparelho informa no envelope a regra que segue; quem segue a 2 nunca passa pelo exame acima. */
export const regraDoEnvelope = (ev) => Number(ev.tags?.find((t) => Array.isArray(t) && t[0] === 'r')?.[1] ?? 0);

/**
 * Limpeza única: tira do histórico o ramo da regra antiga (as partes que ela marcou e tudo que foi feito em cima),
 * para quem chega montar a pool da regra atual. Não toca em blocos, pagamentos nem listas de endereços.
 */
export function limparRegraAntiga(sql, netTag, desde = POOL_REGRA_2[netTag]) {
  if (desde == null || sql.exec("SELECT 1 FROM meta WHERE k = 'pool-regra-2'").toArray().length) return 0;
  const ruins = new Set(), ids = [];
  let h = -1, id = '';
  for (;;) {
    const linhas = sql.exec('SELECT id, x, h, json FROM events WHERE kind = 4749 AND t = ? AND h >= ? AND (h > ? OR id > ?) ORDER BY h, id LIMIT 200', netTag, h, h, id).toArray();
    for (const l of linhas) {
      h = l.h; id = l.id;
      const ev = JSON.parse(l.json), b = poolDeBase64(ev.content), meta = extrairMetaParte(b);
      if (!meta) continue;
      let ruim = ruins.has(poolHex(meta.subarray(1, 33))) || (regraDoEnvelope(ev) < 2 && parteDaRegraAntiga(b, desde));
      for (let i = 0; !ruim && i < meta[73]; i++) ruim = ruins.has(poolHex(meta.subarray(74 + 32 * i, 106 + 32 * i)));
      if (ruim) { ruins.add(l.x); ids.push(l.id); }
    }
    if (linhas.length < 200) break;
  }
  for (const i of ids) sql.exec('DELETE FROM events WHERE id = ?', i);
  sql.exec("INSERT INTO meta (k, v) VALUES ('pool-regra-2', ?)", String(ids.length));
  return ids.length;
}

/**
 * @param {object} o
 * @param {{ exec: Function }} o.sql   mesma interface do SQL do Durable Object
 * @param {string} o.netTag            rede (ex.: 'blokun-1')
 * @param {(cabecalho: Uint8Array) => Promise<Uint8Array>|Uint8Array} o.hash  Argon2id oficial do cabeçalho (81 bytes)
 * @returns {(bytes: Uint8Array) => Promise<string|null>}  motivo da recusa, ou null se a parte serve
 */
export function criarVerificadorDeParte({ sql, netTag, hash, targetFromIndex = null, alturaRegra2 = POOL_REGRA_2[netTag], alturaRegra3 = POOL_REGRA_3[netTag] }) {
  const trabalhoRecente = [];
  // Pré-carrega o trabalho recente do banco ao reiniciar, para o filtro anti-spam já começar ativo.
  try {
    const antigas = sql.exec('SELECT json FROM events WHERE kind = 4749 AND t = ? ORDER BY created_at DESC LIMIT 200', netTag).toArray().reverse();
    for (const row of antigas) {
      const meta = extrairMetaParte(poolDeBase64(JSON.parse(row.json).content));
      if (!meta) continue;
      const alvo = poolAlvoDe(poolU32(meta, 69));
      if (alvo > 0n) trabalhoRecente.push((1n << 256n) / (alvo + 1n));
    }
  } catch { /* banco vazio na primeira inicialização */ }

  const alvoRedeBanco = () => {
    try {
      if (targetFromIndex) {
        const bits = targetFromIndex();
        return bits == null ? null : poolAlvoDe(bits);
      }
      const row = sql.exec('SELECT json FROM events WHERE kind = 4747 AND t = ? ORDER BY h DESC, created_at DESC LIMIT 1', netTag).toArray()[0];
      if (!row) return null;
      const bytes = poolDeBase64(JSON.parse(row.json).content);
      if (bytes.length < 81) return null;
      const alvo = poolAlvoDe(poolU32(bytes, 69));
      return alvo > 0n ? alvo : null;
    } catch { return null; }
  };

  return async function verificarParte(b, regra = 0) {
    try {
      const meta = extrairMetaParte(b);
      if (!meta) return 'meta da parte';
      const altura = poolU32(meta, 33);
      const antHex = poolHex(meta.subarray(1, 33));
      if (altura === 0) {
        if (antHex !== POOL_ZERO_HEX) return 'parte inicial com anterior preenchido';
      } else if (!sql.exec('SELECT 1 FROM events WHERE kind = 4749 AND x = ? LIMIT 1', antHex).toArray().length) {
        return 'parte anterior desconhecida no relay';
      }
      if (regra < 2 && parteDaRegraAntiga(b, alturaRegra2)) return 'regra antiga da pool: atualize em blokun.org';
      if (alturaRegra3 != null) {
        const c = coinbaseDaParte(b);
        if (c && c.altura >= alturaRegra3 && !c.texto.endsWith(POOL_SINAL_RAIZ)) return 'regra antiga da pool: atualize em blokun.org';
      }
      const cab = b.subarray(1, 82);
      const alvo = poolAlvoDe(poolU32(meta, 69));
      let alvoRede = poolAlvoDe(poolU32(cab, 69));
      const alvoReal = alvoRedeBanco();
      if (alvoReal && alvoRede > alvoReal * 4n) alvoRede = alvoReal * 4n;
      if (alvo <= 0n || alvo > alvoRede * 1_000_000n) return 'alvo da parte fácil demais';
      const trabalho = (1n << 256n) / (alvo + 1n);
      // parte muito mais fácil que as recentes: lixo barato para empurrar o histórico (as verdadeiras seguem o ajuste)
      if (trabalhoRecente.length >= 20) {
        const ord = [...trabalhoRecente].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
        if (trabalho * 50n < ord[ord.length >> 1]) return 'parte fácil demais para a pool';
      }
      if (hash) {
        let h;
        try { h = await hash(new Uint8Array(cab)); }
        catch { return 'rate-limited: verificador de partes ocupado'; }
        if (BigInt('0x' + poolHex(h)) > alvo) return 'prova de trabalho insuficiente';
      }
      trabalhoRecente.push(trabalho); if (trabalhoRecente.length > 200) trabalhoRecente.shift();
      return null;
    } catch { return 'parte'; }
  };
}


// Blokun · relay — arquivo público 24 h da rede Blokun, em Cloudflare Workers + Durable Objects (SQLite).
// Fala Nostr (NIP-01) só para os eventos da rede: kind 4747 (bloco) e 4748 (pagamento) com tag t=blokun-*.
// Não decide nada: os aparelhos conferem cada bloco e cada assinatura. O relay só guarda e repassa.
// Antispam barato: tamanho máximo, id conferido, assinatura Schnorr (BIP-340) e limite por IP.
// Nos relays publicados, cabeçalhos passam pela admissão antes de entrar no histórico.
// (o arquivo final é gerado por relay/build.mjs: biblioteca noble-schnorr + este código)

const KINDS = new Set([4747, 4748]);
const KIND_POOL = 4749;                // partes da pool: só com POOL=1 (servidor próprio e Cloudflare no plano pago)
const KIND_LISTA = 4750;               // lista de endereços de um minerador da pool (idem)
const KIND_PROVA = 4752;               // prova de quem achou um bloco da pool (src/pool/prova.js): uma por bloco, para sempre
const POOL_KINDS = new Set([KIND_POOL, KIND_LISTA, KIND_PROVA]);
const PROVAS_DESDE = { 'blokun-1': 3200 }; // antes daí não nasce Blokita
// Só consulta: gastos de raiz que saíram da cadeia (block-index.js). Ninguém publica neste tipo, e o relay responde sem
// assinar: a carteira confere a assinatura W-OTS+ de cada um antes de acreditar.
const KIND_ORFAS = 4751;
const MAX_CONTENT = { 4747: 360_000, 4748: 90_000, 4749: 40_000, 4750: 12_000, 4752: 14_000 };
const MAX_POOL_KEEP = 20_000;
const MAX_TX_KEEP = 5000;
const MAX_CONNECTIONS = 4096;
const MAX_CONNECTIONS_PER_IP = 128;
const SIG = 1120, OUT = 8 + 1 + 32;
const RATE = { 4747: 60, 4748: 60, 4749: 40, 4750: 10, 4752: 30 };   // eventos por minuto por IP
const ROTA_POOL = '/pool.json';
const CABECALHOS_POOL = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60', 'access-control-allow-origin': '*' };
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (s) => Uint8Array.from(s.match(/../g), (b) => parseInt(b, 16));
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const tag = (ev, k) => ev.tags.find((t) => Array.isArray(t) && t[0] === k)?.[1];

async function sha256(u8) { return new Uint8Array(await crypto.subtle.digest('SHA-256', u8)); }

export class WindowBudget {
  constructor({ limit, capacity = 10_000, duration = 60_000, now = Date.now }) {
    this.limit = limit;
    this.capacity = capacity;
    this.duration = duration;
    this.now = now;
    this.entries = new Map();
  }

  take(key, limit = this.limit) {
    const now = this.now();
    let entry = this.entries.get(key);
    if (!entry || now >= entry.expires) entry = { count: 0, expires: now + this.duration };
    if (entry.count >= limit) return false;
    entry.count++;
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value);
    return true;
  }
}

/** leitor: Endereço Raiz (relay/raiz.js), só para as redes cujos parâmetros já o trazem. Sem ele, tudo como antes. */
async function check(ev, pool = false, leitor = null) {
  if (!ev || typeof ev !== 'object') return 'invalid: evento';
  if (!KINDS.has(ev.kind) && !(pool && POOL_KINDS.has(ev.kind))) return 'blocked: só blocos e pagamentos Blokun';
  if (!/^[a-f0-9]{64}$/.test(ev.id) || !/^[a-f0-9]{64}$/.test(ev.pubkey) || !/^[a-f0-9]{128}$/.test(ev.sig)) return 'invalid: campos';
  if (!Number.isSafeInteger(ev.created_at) || !Array.isArray(ev.tags) || typeof ev.content !== 'string') return 'invalid: campos';
  if (ev.created_at > Date.now() / 1000 + 600) return 'invalid: data no futuro';
  const t = tag(ev, 't'), x = tag(ev, 'x');
  if (typeof t !== 'string' || !/^blokun-[a-z0-9-]{1,32}$/.test(t)) return 'blocked: rede desconhecida';
  if (typeof x !== 'string' || !/^[a-f0-9]{64}$/.test(x)) return 'invalid: sem hash';
  if (ev.content.length > MAX_CONTENT[ev.kind]) return 'invalid: grande demais';
  const serial = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
  const id = await sha256(new TextEncoder().encode(serial));
  if (hex(id) !== ev.id) return 'invalid: id não confere';
  try { if (!nobleSchnorr.schnorr.verify(fromHex(ev.sig), id, fromHex(ev.pubkey))) return 'invalid: assinatura'; }
  catch { return 'invalid: assinatura'; }
  const raiz = !!leitor?.redes.has(t);
  let bytes;
  try { bytes = b64(ev.content); } catch { return 'invalid: conteúdo'; }
  if (ev.kind === KIND_PROVA) {
    if (bytes.length < 78) return 'invalid: prova';
  } else if (ev.kind === KIND_LISTA) {
    // lista: versão 1 | n | n × 33 bytes; x = SHA-256 da lista (a "raiz" que as partes citam)
    if (raiz && bytes[0] === 2) { if (!leitor.lista(bytes)) return 'invalid: lista'; }
    else if (bytes.length < 35 || bytes[0] !== 1 || !bytes[1] || bytes.length !== 2 + 33 * bytes[1]) return 'invalid: lista';
    // só os tipos que a rede conhece: com outro tipo, nenhum bloco da pool conseguiria pagar esta lista
    if (bytes[0] === 1) for (let at = 2; at < bytes.length; at += 33) if (bytes[at] !== 1 && bytes[at] !== 2) return 'invalid: tipo de endereço';
    if (hex(await sha256(bytes)) !== x) return 'invalid: raiz da lista';
  } else if (ev.kind === KIND_POOL) {
    // parte da pool: versão 1 + cabeçalho; x = SHA-256 do cabeçalho. A validade completa quem confere é cada minerador.
    if (bytes.length < 82 || bytes[0] !== 1) return 'invalid: parte';
    if (hex(await sha256(bytes.subarray(1, 82))) !== x) return 'invalid: hash da parte';
    const h = tag(ev, 'h');
    if (h === undefined || !/^\d{1,9}$/.test(h)) return 'invalid: altura';
  } else if (ev.kind === 4747) {
    if (bytes.length < 81) return 'invalid: bloco curto';
    const hh = await sha256(bytes.subarray(0, 81));
    if (hex(hh) !== x) return 'invalid: hash do bloco';
    // O índice do relay publicado confere encadeamento e prova de trabalho depois desta checagem.
    const h = tag(ev, 'h');
    if (h !== undefined && !/^\d{1,9}$/.test(h)) return 'invalid: altura';
  } else if (raiz && bytes[0] > 1) { // versões novas: o leitor da rede decide quais existem
    const erro = await leitor.pagamento(bytes, x);
    if (erro) return 'invalid: ' + erro;
  } else {
    // pagamento: formato exato e id (txid = SHA-256 da transação sem as assinaturas)
    if (bytes.length < 3 || bytes[0] !== 1 || bytes[1] === 0) return 'invalid: pagamento';
    const nIn = bytes[1], parts = [bytes.subarray(0, 2)];
    let at = 2;
    for (let i = 0; i < nIn; i++) {
      if (at + 34 > bytes.length) return 'invalid: pagamento';
      const nSigs = bytes[at + 33];
      if (nSigs < 1 || nSigs > 2) return 'invalid: assinaturas';
      parts.push(bytes.subarray(at, at + 34));
      at += 34 + nSigs * SIG;
    }
    if (at >= bytes.length) return 'invalid: pagamento';
    const nOut = bytes[at];
    if (!nOut || bytes.length !== at + 1 + nOut * OUT) return 'invalid: tamanho do pagamento';
    for (let i = 0; i < nOut; i++) { const type = bytes[at + 1 + i * OUT + 8]; if (type !== 1 && type !== 2 && !(raiz && type >= 3 && type <= 5)) return 'invalid: tipo de endereço'; }
    parts.push(bytes.subarray(at));
    const unsigned = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0; for (const p of parts) { unsigned.set(p, o); o += p.length; }
    if (hex(await sha256(unsigned)) !== x) return 'invalid: id do pagamento';
  }
  return null;
}

class RelayBase {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.pool = env?.POOL === '1' || env?.POOL === true;
    // relay próprio: confere a prova de trabalho (Argon2id) das partes antes de guardar (auditoria C3)
    this.verificarParte = typeof env?.verificarParte === 'function' ? env.verificarParte : null;
    this.blockIndex = null;
    this.leitorRaiz = env?.leitorRaiz ?? null;
    this.provasDesde = env?.provasDesde ?? PROVAS_DESDE;
    this.rate = new WindowBudget({ limit: 30 });
    this.readBudget = new WindowBudget({ limit: env?.queriesPerOrigin ?? 600 });
    this.connectionsPerOrigin = env?.connectionsPerOrigin ?? MAX_CONNECTIONS_PER_IP;
    this.writeBudget = new WindowBudget({ limit: 12_000, capacity: 16 });
    this.inProgress = new Map();
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, kind INTEGER, created_at INTEGER, t TEXT, x TEXT, h INTEGER, json TEXT)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kt ON events(kind, t, created_at)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_x ON events(x)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_h ON events(h)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kx ON events(kind, x)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS ev_kth ON events(kind, t, h)');
    // Uma cópia por bloco/pagamento: vários aparelhos republicam o mesmo bloco com chaves diferentes.
    // Limpeza única das cópias antigas (fica a primeira recebida de cada x).
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
    if (!this.sql.exec("SELECT 1 FROM meta WHERE k = 'dedupe-v1'").toArray().length) {
      this.sql.exec(`DELETE FROM events WHERE x IS NOT NULL AND rowid NOT IN
        (SELECT MIN(rowid) FROM events WHERE x IS NOT NULL GROUP BY kind, x)`);
      this.sql.exec("INSERT INTO meta (k, v) VALUES ('dedupe-v1', '1')");
    }
  }

  async fetch(request) {
    if (new URL(request.url).pathname === ROTA_POOL) return this.responderPool();
    const ip = request.headers.get('CF-Connecting-IP') || '?';
    if (!this.canConnect(ip)) return new Response('Limite de conexões', { status: 429 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ subs: {}, ip });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** Totais da pool (relay/dados-pool.js). Sem a pool ligada não há o que mostrar. */
  responderPool() {
    if (!this.dadosPool) return new Response('Sem pool neste relay\n', { status: 404 });
    try { return new Response(this.dadosPool.texto(), { headers: CABECALHOS_POOL }); }
    catch { return new Response('Tente de novo\n', { status: 503 }); }
  }

  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch { /* conexão fechada */ } }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > 400_000) return;
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!Array.isArray(msg)) return;
    const [type] = msg;
    if (type === 'EVENT') return this.onEvent(ws, msg[1]);
    if (type === 'REQ') return this.onReq(ws, msg[1], msg.slice(2));
    if (type === 'CLOSE') return this.onClose(ws, msg[1]);
  }

  limited(ws, kind) {
    const ip = ws.deserializeAttachment()?.ip || '?';
    return !this.rate.take(kind + ':' + ip, RATE[kind]) || !this.writeBudget.take(kind);
  }

  canConnect(ip, sockets = this.ctx.getWebSockets()) {
    if (sockets.length >= MAX_CONNECTIONS) return false;
    return sockets.filter(ws => ws.deserializeAttachment()?.ip === ip).length < this.connectionsPerOrigin;
  }

  async onEvent(ws, ev) {
    if ((KINDS.has(ev?.kind) || POOL_KINDS.has(ev?.kind)) && this.limited(ws, ev.kind)) return this.send(ws, ['OK', ev?.id ?? '', false, 'rate-limited: devagar']);
    const result = await this.store(ev, ws);
    this.send(ws, ['OK', ev?.id ?? '', result.accepted, result.message ?? '']);
  }

  /** O espelho passa pela mesma admissão, com orçamento separado da escrita pública. */
  async ingest(ev) {
    if (!KINDS.has(ev?.kind) && !POOL_KINDS.has(ev?.kind)) return false;
    if (!this.writeBudget.take('mirror:' + ev.kind)) return false;
    return (await this.store(ev, null)).stored === true;
  }

  async store(ev, ws, { replay = false } = {}) {
    const err = await check(ev, this.pool, this.leitorRaiz);
    if (err) return { accepted: false, message: err };
    const x = tag(ev, 'x'), network = tag(ev, 't');
    const key = [ev.kind, network, x].join(':');
    const previous = this.sql.exec('SELECT id FROM events WHERE kind = ? AND t = ? AND x = ? LIMIT 1', ev.kind, network, x).toArray()[0];
    const verified = ev.kind !== 4747 || !this.blockIndex || (previous && this.blockIndex.has(network, x, previous.id));
    // Na migração, republicar um bloco antigo não gasta prova de trabalho: a própria migração o reconfere.
    if (previous && (verified || (!replay && this.blockIndex.migrating(network)))) return { accepted: true, message: 'duplicate: já guardado' };
    if (!this.inProgress.has(ev.kind)) this.inProgress.set(ev.kind, new Set());
    const pending = this.inProgress.get(ev.kind);
    if (pending.has(key)) return { accepted: false, message: 'rate-limited: conferência pendente' };
    if (pending.size >= 64) return { accepted: false, message: 'rate-limited: verificação ocupada' };
    pending.add(key);
    try {
      let height = tag(ev, 'h');
      let header = null;
      if (ev.kind === 4747 && this.blockIndex) {
        const result = await this.blockIndex.verify(network, x, b64(ev.content), height);
        if (result.error) return { accepted: false, message: result.error };
        header = result.header;
        height = header?.height ?? result.height;
      }
      if (ev.kind === KIND_POOL && this.verificarParte) {
        const reason = await this.verificarParte(b64(ev.content), Number(tag(ev, 'r') ?? 0));
        if (reason) return { accepted: false, message: reason.startsWith('rate-limited:') ? reason : 'invalid: ' + reason };
      }
      if (ev.kind === KIND_PROVA) {
        const reason = await this.conferirProva(network, x, b64(ev.content));
        if (reason) return { accepted: false, message: reason };
      }
      // A migração terminou enquanto este bloco era conferido pela regra provisória: o aparelho reenvia e ele passa pela completa.
      if (ev.kind === 4747 && this.blockIndex && !header && !this.blockIndex.migrating(network)) {
        return { accepted: false, message: 'rate-limited: tente de novo' };
      }
      const persist = () => {
        if (previous?.id === ev.id) {
          this.sql.exec('UPDATE events SET h = ? WHERE id = ?', height == null ? null : Number(height), ev.id);
        } else {
          if (previous) this.sql.exec('DELETE FROM events WHERE id = ?', previous.id);
          this.sql.exec('INSERT INTO events (id, kind, created_at, t, x, h, json) VALUES (?, ?, ?, ?, ?, ?, ?)',
            ev.id, ev.kind, ev.created_at, network, x, height == null ? null : Number(height), JSON.stringify(ev));
        }
        if (header) this.blockIndex.record(header, ev.id);
      };
      if (this.ctx.storage.transactionSync) this.ctx.storage.transactionSync(persist);
      else persist();
      if (header && !replay) await this.blockIndex.prune(network);
      if (ev.kind === 4748 && Math.random() < 0.02) this.trimKind(4748, MAX_TX_KEEP);
      if (ev.kind === KIND_POOL && Math.random() < 0.01) this.trimKind(KIND_POOL, MAX_POOL_KEEP);
      if (!replay) this.broadcast(ws, ev);
      return { accepted: true, stored: true };
    } finally {
      pending.delete(key);
    }
  }

  /** A meta e a lista têm de ser as que o próprio bloco promete. Motivo da recusa, ou null. */
  async conferirProva(network, x, b) {
    const linha = this.sql.exec('SELECT json FROM events WHERE kind = 4747 AND t = ? AND x = ? LIMIT 1', network, x).toArray()[0];
    if (!linha) return 'rate-limited: o bloco ainda não chegou';
    // bloco: cabeçalho(81) | nº de transações u16 | tamanho u16 | coinbase: versão, 0, altura u32, tamanho do texto, texto
    const cb = b64(JSON.parse(linha.json).content).subarray(85), altura = new DataView(cb.buffer, cb.byteOffset).getUint32(2), extra = cb.subarray(7, 7 + cb[6]);
    if (!(altura >= (this.provasDesde[network] ?? 0))) return 'blocked: bloco anterior às Blokitas';
    if (extra.length < 36 || String.fromCharCode(...extra.subarray(0, 4)) !== 'BKP1') return 'invalid: bloco sem prova da pool';
    const n = b[0] << 8 | b[1], meta = b.subarray(2, 2 + n), lista = b.subarray(2 + n);
    if (n < 74 || meta.length !== n || hex(await sha256(meta)) !== hex(extra.subarray(4, 36))) return 'invalid: prova de outro bloco';
    return hex(await sha256(lista)) === hex(meta.subarray(37, 69)) ? null : 'invalid: lista de outra pessoa';
  }

  trimKind(kind, keep) {
    this.sql.exec('DELETE FROM events WHERE kind = ? AND id NOT IN (SELECT id FROM events WHERE kind = ? ORDER BY created_at DESC, id DESC LIMIT ?)',
      kind, kind, keep);
  }

  subs(ws) { return (ws.deserializeAttachment() || {}).subs || {}; }
  saveSubs(ws, subs) { const a = ws.deserializeAttachment() || {}; a.subs = subs; ws.serializeAttachment(a); }

  matches(f, ev) {
    if (f.kinds && !f.kinds.includes(ev.kind)) return false;
    if (f.ids && !f.ids.includes(ev.id)) return false;
    if (f['#t'] && !f['#t'].includes(tag(ev, 't'))) return false;
    if (f['#x'] && !f['#x'].includes(tag(ev, 'x'))) return false;
    if (f['#h'] && !f['#h'].includes(tag(ev, 'h'))) return false;
    if (f.since && ev.created_at < f.since) return false;
    if (f.until && ev.created_at > f.until) return false;
    return true;
  }

  broadcast(from, ev) {
    for (const ws of this.ctx.getWebSockets()) {
      const subs = this.subs(ws);
      for (const [id, filters] of Object.entries(subs)) {
        if (filters.some((f) => this.matches(f, ev))) { this.send(ws, ['EVENT', id, ev]); break; }
      }
    }
  }

  onReq(ws, id, filters) {
    if (typeof id !== 'string' || id.length > 64 || ['__proto__', 'constructor', 'prototype'].includes(id)) return;
    if (!this.readBudget.take(ws.deserializeAttachment()?.ip || '?')) return this.send(ws, ['CLOSED', id, 'rate-limited: consultas demais']);
    const lists = ['kinds', '#t', '#x', '#h', 'ids'];
    filters = filters.filter(f => f && typeof f === 'object' && !Array.isArray(f)
      && lists.every(k => f[k] === undefined || Array.isArray(f[k]))).slice(0, 4);
    const subs = this.subs(ws);
    if (Object.keys(subs).length >= 20 && !Object.hasOwn(subs, id)) return this.send(ws, ['CLOSED', id, 'error: assinaturas demais']);
    // A Cloudflare guarda até 16 KB por conexão. Pedido que não cabe (centenas de hashes) é respondido uma vez, com o que já
    // está no arquivo, e não vira inscrição ao vivo. Antes, ele ficava sem resposta nenhuma.
    delete subs[id];
    if (JSON.stringify([subs, filters]).length < 12_000) subs[id] = filters;
    this.saveSubs(ws, subs);
    const seen = new Set();
    for (const f of filters) {
      if (f.kinds?.includes(KIND_ORFAS)) {
        for (const o of this.blockIndex?.orfas(f) ?? []) this.send(ws, ['EVENT', id, { kind: KIND_ORFAS, tags: [['t', o.t], ['x', o.x], ['d', String(o.cursor)]], content: o.bytes }]);
        // Declara desde que altura o arquivo está completo. Carteira antiga ignora: o registro não tem número de página.
        const rede = f['#t']?.[0], desde = this.blockIndex?.guardaDesde(rede) ?? null;
        if (desde !== null) this.send(ws, ['EVENT', id, { kind: KIND_ORFAS, tags: [['t', rede], ['desde', String(desde)]], content: '' }]);
        continue;
      }
      const where = [], args = [];
      const list = (col, arr, fn = (v) => v) => {
        if (!Array.isArray(arr)) return;
        const vals = arr.slice(0, 500).map(fn).filter((v) => v !== null);
        // O banco da Cloudflare recusa consulta com mais de 100 valores, e quem pediu ficava sem resposta: lista grande vai
        // inteira num valor só. As pequenas ficam como estão, porque assim a consulta comum aproveita a ordem do índice.
        if (vals.length > 16) { where.push(`${col} IN (SELECT value FROM json_each(?))`); args.push(JSON.stringify(vals)); }
        else { where.push(vals.length ? `${col} IN (${vals.map(() => '?').join(',')})` : '0'); args.push(...vals); }
      };
      list('kind', f.kinds, (k) => (Number.isSafeInteger(k) ? k : null));
      list('t', f['#t'], (v) => (typeof v === 'string' ? v : null));
      list('x', f['#x'], (v) => (typeof v === 'string' ? v : null));
      list('h', f['#h'], (v) => (/^\d{1,9}$/.test(v) ? Number(v) : null));
      list('id', f.ids, (v) => (typeof v === 'string' ? v : null));
      if (Number.isSafeInteger(f.since)) { where.push('created_at >= ?'); args.push(f.since); }
      if (Number.isSafeInteger(f.until)) { where.push('created_at <= ?'); args.push(f.until); }
      // Durante a migração o arquivo antigo continua sendo servido (os aparelhos conferem tudo); depois, só o conferido.
      const networks = Array.isArray(f['#t']) ? f['#t'] : [...(this.blockIndex?.networks.keys() ?? [])];
      if (this.blockIndex && !networks.some((t) => this.blockIndex.migrating(t))) where.push('(kind != 4747 OR EXISTS (SELECT 1 FROM relay_block_headers b WHERE b.t = events.t AND b.x = events.x AND b.event_id = events.id))');
      const limit = Math.max(0, Math.min(Number.isSafeInteger(f.limit) ? f.limit : 500, 1000));
      const rows = this.sql.exec(`SELECT json FROM events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT ?`, ...args, limit).toArray();
      for (const r of rows) {
        const ev = JSON.parse(r.json);
        if (seen.has(ev.id)) continue;
        seen.add(ev.id);
        this.send(ws, ['EVENT', id, ev]);
      }
    }
    this.send(ws, ['EOSE', id]);
  }

  onClose(ws, id) {
    const subs = this.subs(ws);
    delete subs[id];
    this.saveSubs(ws, subs);
  }

  async webSocketClose(ws, code) { try { ws.close(code, 'tchau'); } catch { /* já fechada */ } }
}

export const INFO = {
  name: 'Blokun relay',
  description: 'Arquivo público da rede Blokun: blocos e pagamentos (kinds 4747/4748). Cada aparelho confere tudo sozinho.',
  supported_nips: [1, 11],
  software: 'https://github.com/lumenluz/blokun',
  version: '1',
  limitation: { max_message_length: 400000, max_subscriptions: 20, max_filters: 4, restricted_writes: true },
};

/** Uma resposta por minuto em cada ponto da Cloudflare; o texto depois do "?" não cria outra. */
async function dadosPublicosDaPool(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
  const pedido = new Request(new URL(ROTA_POOL, request.url)), cache = globalThis.caches?.default;
  let resposta = await cache?.match(pedido);
  if (!resposta) {
    resposta = await env.RELAY.get(env.RELAY.idFromName('blokun')).fetch(pedido);
    if (cache && resposta.ok) await cache.put(pedido, resposta.clone());
  }
  return request.method === 'HEAD' ? new Response(null, resposta) : resposta;
}

export default {
  async fetch(request, env) {
    if (request.headers.get('Upgrade') !== 'websocket' && new URL(request.url).pathname === ROTA_POOL) return dadosPublicosDaPool(request, env);
    if (request.headers.get('Upgrade') === 'websocket') {
      return env.RELAY.get(env.RELAY.idFromName('blokun')).fetch(request);
    }
    if ((request.headers.get('Accept') || '').includes('application/nostr+json')) {
      return new Response(JSON.stringify(INFO), { headers: { 'content-type': 'application/nostr+json', 'access-control-allow-origin': '*' } });
    }
    return new Response('Blokun relay · wss://relay.blokun.org · arquivo público da rede Blokun\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};


const POW_SALT_RELAY = new TextEncoder().encode('blokun/pow/v1');
const argon = (cab) => argon2id(cab, POW_SALT_RELAY, { t: 1, m: 4096, p: 1, dkLen: 32 });

// Blocos e pool usam objetos distintos. A rota Nostr e os kinds dos clientes continuam os mesmos.
export class RelayPow {
  constructor() {
    this.rate = new WindowBudget({ limit: 720, capacity: 1 });
    this.hash = limitHash(argon, 1);
  }

  async fetch(request) {
    if (request.method !== 'POST' || !this.rate.take('argon2')) return new Response(null, { status: 429 });
    const header = new Uint8Array(await request.arrayBuffer());
    if (header.length !== 81) return new Response(null, { status: 400 });
    try {
      return new Response(await this.hash(header), { headers: { 'content-type': 'application/octet-stream' } });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
}

function isolatedHash(binding, name, capacity) {
  const verifier = binding.get(binding.idFromName(name));
  return limitHash(async (header) => {
    const res = await verifier.fetch('https://relay-pow.internal/', { method: 'POST', body: header });
    if (!res.ok) throw new Error('verificador ocupado');
    return new Uint8Array(await res.arrayBuffer());
  }, capacity);
}

export class Relay extends RelayBase {
  constructor(ctx, env) {
    super(ctx, env);
    this.leitorRaiz = leitorRaiz();
    if (env.NET_TAG && !env.VERIFY_POW) throw new Error('binding VERIFY_POW obrigatório no relay publicado');
    if (env.VERIFY_POW) this.blockIndex = new BlockIndex(this.sql, isolatedHash(env.VERIFY_POW, 'blocos', 4));
    if (this.pool) this.dadosPool = new DadosPool(this.sql, env.NET_TAG || 'blokun-1', this.blockIndex);
    if (this.pool && !this.verificarParte) {
      this.verificarParte = criarVerificadorDeParte({
        sql: this.sql, netTag: env.NET_TAG || 'blokun-1',
        targetFromIndex: this.blockIndex && (() => this.blockIndex.best(env.NET_TAG)?.bits),
        alturaRegra2: env.ALTURA_REGRA_2 === undefined ? undefined : Number(env.ALTURA_REGRA_2),
        // A execução embutida só serve para o Worker local sem bindings.
        hash: env.VERIFY_POW ? isolatedHash(env.VERIFY_POW, 'pool', 4) : limitHash(argon, 1),
      });
      const limpar = () => limparRegraAntiga(this.sql, env.NET_TAG || 'blokun-1');
      if (ctx.storage.transactionSync) ctx.storage.transactionSync(limpar); else limpar();
    }
  }

  async fetch(request) {
    if (this.blockIndex && this.sql.exec("SELECT 1 FROM meta WHERE k = 'block-migration-complete'").toArray().length === 0) {
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + 10);
    }
    return super.fetch(request);
  }

  async alarm() {
    if (await this.blockIndex.migrate(this)) await this.ctx.storage.setAlarm(Date.now() + 750);
    else this.sql.exec("INSERT OR IGNORE INTO meta(k, v) VALUES ('block-migration-complete', '1')");
  }
}
