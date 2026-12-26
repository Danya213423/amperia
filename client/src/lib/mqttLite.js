/**
 * Минимальный MQTT 3.1.1 over WebSocket (QoS 0) без внешних зависимостей.
 * Нужен для бесплатного P2P-релея на публичном MQTT-брокере (GitHub Pages).
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

function encStr(s) {
  const b = enc.encode(String(s));
  const out = new Uint8Array(2 + b.length);
  out[0] = (b.length >> 8) & 255;
  out[1] = b.length & 255;
  out.set(b, 2);
  return out;
}

function encLen(n) {
  const out = [];
  let v = n;
  do {
    let d = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) d |= 128;
    out.push(d);
  } while (v > 0);
  return out;
}

function packet(type, body) {
  const len = encLen(body.length);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = type;
  out.set(len, 1);
  out.set(body, 1 + len.length);
  return out;
}

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export class MqttLite {
  constructor(url, opts = {}) {
    this.url = url;
    this.clientId = opts.clientId || `amp_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    this.keepalive = opts.keepalive || 50;
    this.listeners = { connect: [], message: [], close: [], error: [] };
    this.ws = null;
    this.connected = false;
    this.closed = false;
    this.buf = new Uint8Array(0);
    this.subs = new Set();
    this.packetId = 1;
    this._pingTimer = null;
    this._reconnectTimer = null;
    this._retry = 0;
  }

  on(event, fn) {
    if (this.listeners[event]) this.listeners[event].push(fn);
    return this;
  }

  _emit(event, ...args) {
    for (const fn of this.listeners[event] || []) {
      try {
        fn(...args);
      } catch (err) {
        console.warn('[mqtt] listener error', err);
      }
    }
  }

  connect() {
    if (this.ws || this.closed) return;
    let ws;
    try {
      ws = new WebSocket(this.url, 'mqtt');
    } catch (err) {
      this._emit('error', err);
      this._scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.buf = new Uint8Array(0);
      const flags = 0x02; // clean session
      const ka = new Uint8Array([(this.keepalive >> 8) & 255, this.keepalive & 255]);
      const body = concat(concat(encStr('MQTT'), new Uint8Array([4, flags])), concat(ka, encStr(this.clientId)));
      this._send(packet(0x10, body));
    };

    ws.onmessage = (ev) => {
      const data = ev.data;
      if (typeof data === 'string') return;
      const chunk = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer || data);
      this.buf = this.buf.length ? concat(this.buf, chunk) : chunk;
      this._drain();
    };

    ws.onerror = () => {
      this._emit('error', new Error('mqtt socket error'));
    };

    ws.onclose = () => {
      this.ws = null;
      const wasConnected = this.connected;
      this.connected = false;
      if (this._pingTimer) {
        clearInterval(this._pingTimer);
        this._pingTimer = null;
      }
      if (!this.closed) {
        if (wasConnected) this._emit('close');
        this._scheduleReconnect();
      }
    };
  }

  _scheduleReconnect() {
    if (this.closed || this._reconnectTimer) return;
    const delay = Math.min(8000, 800 + this._retry * 1200);
    this._retry += 1;
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this.connect();
    }, delay);
  }

  _send(bytes) {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(bytes);
      return true;
    } catch {
      return false;
    }
  }

  _drain() {
    let offset = 0;
    const buf = this.buf;
    while (buf.length - offset >= 2) {
      let mult = 1;
      let len = 0;
      let i = offset + 1;
      let ok = false;
      for (; i < buf.length && i < offset + 5; i += 1) {
        const byte = buf[i];
        len += (byte & 127) * mult;
        mult *= 128;
        if ((byte & 128) === 0) {
          ok = true;
          i += 1;
          break;
        }
      }
      if (!ok) break;
      if (buf.length - i < len) break;
      const type = buf[offset] >> 4;
      const flags = buf[offset] & 15;
      const body = buf.subarray(i, i + len);
      this._handle(type, flags, body);
      offset = i + len;
    }
    this.buf = offset >= buf.length ? new Uint8Array(0) : buf.slice(offset);
  }

  _handle(type, flags, body) {
    if (type === 2) {
      // CONNACK
      if (body.length >= 2 && body[1] === 0) {
        this.connected = true;
        this._retry = 0;
        this._pingTimer = setInterval(() => this._send(new Uint8Array([0xc0, 0])), this.keepalive * 1000 * 0.6);
        for (const topic of this.subs) this._sendSubscribe(topic);
        this._emit('connect');
      } else {
        this._emit('error', new Error(`mqtt connack ${body[1]}`));
        this.close();
      }
      return;
    }
    if (type === 3) {
      // PUBLISH
      let pos = 0;
      if (body.length < 2) return;
      const tlen = (body[0] << 8) | body[1];
      pos = 2;
      if (body.length < pos + tlen) return;
      const topic = dec.decode(body.subarray(pos, pos + tlen));
      pos += tlen;
      const qos = (flags >> 1) & 3;
      if (qos > 0) pos += 2;
      const payload = body.subarray(Math.min(pos, body.length));
      this._emit('message', topic, dec.decode(payload));
    }
  }

  _sendSubscribe(topic) {
    const id = this.packetId;
    this.packetId = (this.packetId % 65000) + 1;
    const body = concat(new Uint8Array([(id >> 8) & 255, id & 255]), concat(encStr(topic), new Uint8Array([0])));
    this._send(packet(0x82, body));
  }

  subscribe(topic) {
    if (!topic) return;
    this.subs.add(topic);
    if (this.connected) this._sendSubscribe(topic);
  }

  publish(topic, payload, opts = {}) {
    if (!this.connected) return false;
    const p = typeof payload === 'string' ? enc.encode(payload) : payload instanceof Uint8Array ? payload : enc.encode(JSON.stringify(payload));
    const body = concat(encStr(topic), p);
    return this._send(packet(opts.retain ? 0x31 : 0x30, body));
  }

  close() {
    this.closed = true;
    if (this._pingTimer) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    this.connected = false;
    if (ws) {
      try {
        if (ws.readyState === 1) ws.send(new Uint8Array([0xe0, 0]));
      } catch {
        /* ignore */
      }
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
  }
}

export default MqttLite;
