'use strict';
// Minimal RFC 6455 WebSocket server: text frames only, which is all
// Twilio Conversation Relay sends. Zero dependencies on purpose, so the
// repo runs with plain `node src/server.js`.
const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

function encodeFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

// Parses one frame from buf. Returns { fin, opcode, payload, rest } or null
// when the buffer does not hold a full frame yet.
function decodeFrame(buf) {
  if (buf.length < 2) return null;
  const fin = (buf[0] & 0x80) !== 0;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2); offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2)); offset = 10;
  }
  let mask = null;
  if (masked) {
    if (buf.length < offset + 4) return null;
    mask = buf.subarray(offset, offset + 4); offset += 4;
  }
  if (buf.length < offset + len) return null;
  const payload = Buffer.from(buf.subarray(offset, offset + len));
  if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  return { fin, opcode, payload, rest: buf.subarray(offset + len) };
}

class RelaySocket {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.handlers = { message: [], close: [] };
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.emit('close'));
    socket.on('error', () => this.emit('close'));
  }
  on(event, fn) { this.handlers[event].push(fn); }
  emit(event, arg) { for (const fn of this.handlers[event]) fn(arg); }
  send(text) { if (!this.socket.destroyed) this.socket.write(encodeFrame(text)); }
  close() { try { this.socket.end(); } catch { /* already gone */ } }
  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const frame = decodeFrame(this.buffer);
      if (!frame) return;
      this.buffer = frame.rest;
      if (frame.opcode === 0x8) { this.close(); this.emit('close'); return; }
      if (frame.opcode === 0x9) { // ping, answer pong
        const pong = Buffer.from(frame.payload);
        const head = Buffer.from([0x8a, Math.min(pong.length, 125)]);
        if (!this.socket.destroyed) this.socket.write(Buffer.concat([head, pong.subarray(0, 125)]));
        continue;
      }
      if (frame.opcode === 0x1 || frame.opcode === 0x0) {
        this.fragments.push(frame.payload);
        if (frame.fin) {
          const text = Buffer.concat(this.fragments).toString('utf8');
          this.fragments = [];
          this.emit('message', text);
        }
      }
    }
  }
}

function handleUpgrade(req, socket, onConnection) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`
  );
  onConnection(new RelaySocket(socket), req);
}

module.exports = { handleUpgrade };
