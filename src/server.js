'use strict';
// Juru Catat Panen server.
// - POST /voice  returns TwiML that connects the call to Conversation Relay.
// - WS   /relay  speaks the Conversation Relay JSON protocol:
//   in:  setup, prompt, interrupt, dtmf, error
//   out: text (token, last), end (handoffData)
// Protocol fields follow Twilio's Conversation Relay WebSocket message
// reference. Twilio does speech to text and text to speech; this server
// only exchanges JSON text.
require('fs').existsSync('.env') && process.loadEnvFile('.env');
const http = require('http');
const { handleUpgrade } = require('./ws');
const agent = require('./agent');

const PORT = process.env.PORT || 8080;
const PUBLIC_WS_URL = process.env.PUBLIC_WS_URL || `ws://localhost:${PORT}/relay`;

function twiml() {
  const lang = agent.LANG === 'en' ? 'en-US' : 'id-ID';
  const voice = process.env.TTS_VOICE || (agent.LANG === 'en' ? 'Google.en-US-Neural2-F' : 'Google.id-ID-Standard-A');
  const greeting = agent.GREETING.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay url="${PUBLIC_WS_URL}" language="${lang}" voice="${voice}"
      transcriptionProvider="google" interruptible="any" dtmfDetection="true"
      welcomeGreeting="${greeting}" />
  </Connect>
</Response>`;
}

const server = http.createServer((req, res) => {
  if (req.url === '/voice') {
    res.writeHead(200, { 'Content-Type': 'text/xml' });
    res.end(twiml());
  } else if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, mode: process.env.LLM_API_KEY ? 'byok' : 'demo', lang: agent.LANG }));
  } else {
    res.writeHead(404); res.end('not found');
  }
});

server.on('upgrade', (req, socket) => {
  if (!req.url.startsWith('/relay')) { socket.destroy(); return; }
  handleUpgrade(req, socket, (ws) => {
    let session = null;
    const say = (token, last = true) => ws.send(JSON.stringify({ type: 'text', token, last, interruptible: true }));
    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      switch (msg.type) {
        case 'setup':
          session = agent.newSession(msg);
          console.log(`[${session.callSid}] panggilan masuk dari ${session.from}`);
          break;
        case 'prompt': {
          if (!msg.last || !session) break; // ignore partial transcripts
          const text = (msg.voicePrompt || '').trim();
          if (!text) break;
          console.log(`[${session.callSid}] penelepon: ${text}`);
          const answer = await agent.reply(session, text);
          console.log(`[${session.callSid}] agent: ${answer}`);
          say(answer);
          if (session.selesai) {
            ws.send(JSON.stringify({ type: 'end', handoffData: JSON.stringify({ reason: 'selesai' }) }));
          }
          break;
        }
        case 'interrupt':
          console.log(`[${session && session.callSid}] disela sesudah: ${msg.utteranceUntilInterrupt || ''}`);
          break;
        case 'dtmf':
          console.log(`[${session && session.callSid}] tombol: ${msg.digit}`);
          break;
        case 'error':
          console.error('Conversation Relay error:', msg.description || msg);
          break;
        default:
          console.log('pesan tidak dikenal:', msg.type);
      }
    });
    ws.on('close', () => console.log(`[${session && session.callSid}] panggilan selesai`));
  });
});

server.listen(PORT, () => {
  console.log(`Juru Catat Panen jalan di http://localhost:${PORT} (mode ${process.env.LLM_API_KEY ? 'BYOK LLM' : 'demo rule-based'}, bahasa ${agent.LANG})`);
});
