'use strict';
// Local test: a fake Conversation Relay client talks to the real server
// over WebSocket, exactly with the message shapes Twilio sends.
// Scenario: name, record gabah 14 corrected to 40 before saving,
// record jagung 25, ask total, finish (SMS falls back to demo log).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 18099;
const dataFile = path.join(os.tmpdir(), `panen-test-${Date.now()}.json`);
const server = spawn('node', ['src/server.js'], {
  cwd: path.join(__dirname, '..'),
  env: { ...process.env, PORT: String(PORT), DATA_FILE: dataFile, LLM_API_KEY: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(label, cond, extra = '') {
  console.log(`${cond ? 'LULUS' : 'GAGAL'} ${label}${extra ? ' :: ' + extra : ''}`);
  if (!cond) failures++;
}

async function main() {
  await sleep(600);
  const ws = new WebSocket(`ws://localhost:${PORT}/relay`);
  const inbox = [];
  ws.onmessage = (ev) => inbox.push(JSON.parse(ev.data));
  await new Promise((r) => { ws.onopen = r; });

  async function say(text) {
    const before = inbox.length;
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: text, lang: 'id-ID', last: true }));
    for (let i = 0; i < 50 && inbox.length === before; i++) await sleep(100);
    const msg = [...inbox].reverse().find((m) => m.type === 'text');
    console.log(`  petani: ${text}\n  agent : ${msg && msg.token}`);
    return msg ? msg.token : '';
  }

  ws.send(JSON.stringify({ type: 'setup', callSid: 'CAtest123', from: '+6281200000000', to: '+15005550006', customParameters: {} }));
  await sleep(200);

  let r = await say('nama saya Budi');
  check('sapa nama', r.includes('Budi'));
  r = await say('gabah empat belas kilo');
  check('konfirmasi bacakan ulang 14', r.includes('gabah 14 kilo'), r);
  r = await say('bukan, empat puluh kilo');
  check('koreksi sebelum simpan jadi 40', r.includes('gabah 40 kilo'), r);
  r = await say('iya benar');
  check('tercatat gabah 40', r.includes('Tercatat') && r.includes('40 kilo'), r);
  r = await say('jagung 25 kilo');
  check('konfirmasi jagung 25', r.includes('jagung 25 kilo'), r);
  r = await say('iya');
  check('total 65 kilo dari server', r.includes('Total 65 kilo'), r);
  r = await say('total hari ini berapa');
  check('total per komoditas benar', r.includes('gabah 40 kilo') && r.includes('jagung 25 kilo'), r);
  r = await say('selesai terima kasih');
  check('penutup + SMS demo jujur', r.includes('SMS') && r.includes('demo'), r);
  await sleep(300);
  check('pesan end terkirim', inbox.some((m) => m.type === 'end'));

  const rows = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  check('store 2 baris, koreksi tidak dobel', rows.length === 2 && rows[0].beratKg === 40 && rows[1].beratKg === 25, JSON.stringify(rows.map((x) => [x.komoditas, x.beratKg])));

  ws.close();
  server.kill();
  console.log(failures ? `\n${failures} GAGAL` : '\nSEMUA LULUS');
  process.exit(failures ? 1 : 0);
}
main().catch((err) => { console.error(err); console.error(serverLog); server.kill(); process.exit(1); });
