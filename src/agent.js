'use strict';
// Conversation logic for Juru Catat Panen (harvest clerk).
//
// Two modes, same tools:
// - Demo mode (no LLM key): rule based Indonesian parser. Runs offline,
//   used by the local test, and honest about what it understands.
// - BYOK mode (LLM_API_KEY set): OpenAI-compatible chat completions with
//   tool calling. The model never computes totals. Every number the
//   caller hears comes from src/store.js, so it can be audited.
const store = require('./store');
const { kirimSms } = require('./sms');

const LANG = process.env.AGENT_LANG || 'id'; // 'id' for farmers, 'en' for judging

const ANGKA = {
  nol: 0, satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7,
  delapan: 8, sembilan: 9, sepuluh: 10, sebelas: 11, seratus: 100, seribu: 1000,
};

// Parses "40", "40,5", "empat puluh", "seratus dua puluh lima" into a number.
function parseAngka(text) {
  const digit = text.match(/\d+(?:[.,]\d+)?/);
  if (digit) return parseFloat(digit[0].replace(',', '.'));
  const words = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  let total = 0, current = 0, found = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === 'belas' && current > 0 && current < 10) { current += 10; found = true; }
    else if (w === 'puluh' && current > 0) { current *= 10; found = true; }
    else if (w === 'ratus' && current > 0) { current *= 100; found = true; }
    else if (w === 'ribu' && current > 0) { total += current * 1000; current = 0; found = true; }
    else if (w in ANGKA) { current += ANGKA[w]; found = true; }
  }
  return found ? total + current : null;
}

function cariKomoditas(text) {
  const t = text.toLowerCase();
  return Object.keys(store.HARGA_DEMO).find((k) => t.includes(k)) || null;
}

function rupiah(n) {
  return 'Rp' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function ringkasanTotal(nama) {
  const t = store.totalHariIni(nama);
  if (!t.jumlahCatatan) return LANG === 'en' ? 'No records yet today.' : 'Belum ada catatan hari ini.';
  const parts = Object.entries(t.perKomoditas).map(([k, kg]) => `${k} ${kg} kilo`);
  return LANG === 'en'
    ? `Today: ${parts.join(', ')}. Total ${t.totalKg} kilos, demo value ${rupiah(t.totalNilaiDemo)}.`
    : `Hari ini: ${parts.join(', ')}. Total ${t.totalKg} kilo, nilai contoh ${rupiah(t.totalNilaiDemo)}.`;
}

const TOOLS = {
  catat_panen: (args, session) => store.catatPanen({ ...args, nama: args.nama || session.nama, callSid: session.callSid }),
  koreksi_panen: (args, session) => store.koreksiPanen({ ...args, nama: args.nama || session.nama }),
  total_hari_ini: (args, session) => store.totalHariIni(args.nama || session.nama),
  kirim_sms_ringkasan: async (args, session) => {
    const body = `Juru Catat Panen ${new Date().toISOString().slice(0, 10)}: ${ringkasanTotal(args.nama || session.nama)} Harga contoh demo.`;
    return kirimSms({ to: args.nomor || session.from, body });
  },
};

function newSession(setup) {
  return {
    callSid: setup.callSid || null,
    from: setup.from || null,
    to: setup.to || null,
    nama: null,
    pending: null, // { komoditas, beratKg } waiting for caller confirmation
    history: [],
    selesai: false,
  };
}

// ---- Demo mode: rule based, no key needed ----
async function demoReply(session, text) {
  const t = text.toLowerCase().trim();

  const namaMatch = t.match(/(?:nama saya|nama aku|saya|aku)\s+([a-z]{2,20})\b/);
  if (namaMatch && !cariKomoditas(t)) {
    session.nama = namaMatch[1][0].toUpperCase() + namaMatch[1].slice(1);
    return `Halo ${session.nama}. Sebut komoditas dan beratnya, contoh: gabah 40 kilo.`;
  }

  if (/(selesai|sudah|cukup|terima kasih)/.test(t) && !session.pending) {
    const sms = await TOOLS.kirim_sms_ringkasan({}, session);
    session.selesai = true;
    const smsNote = sms.mode === 'demo' ? 'Ringkasan SMS dicatat di log demo.' : 'Ringkasan saya kirim lewat SMS.';
    return `${ringkasanTotal(session.nama)} ${smsNote} Terima kasih, ${session.nama || 'Pak'}.`;
  }

  if (/(total|berapa.*hari ini|ringkasan)/.test(t) && !cariKomoditas(t)) {
    return `${ringkasanTotal(session.nama)} Ada lagi yang mau dicatat?`;
  }

  const komoditas = cariKomoditas(t);
  const berat = parseAngka(t);

  // Correction while a record waits for confirmation, or after saving.
  if (/(bukan|koreksi|salah|ganti)/.test(t) && berat !== null) {
    const target = komoditas || (session.pending && session.pending.komoditas) || session.terakhir;
    if (target && session.pending && session.pending.komoditas === target) {
      session.pending.beratKg = berat;
      return `Baik, saya ubah. ${target} ${berat} kilo. Benar begitu?`;
    }
    if (target) {
      const row = TOOLS.koreksi_panen({ komoditas: target, beratKg: berat }, session);
      if (row) return `Sudah saya koreksi. ${target} jadi ${berat} kilo. ${ringkasanTotal(session.nama)}`;
    }
    return 'Komoditas apa yang mau dikoreksi? Sebut nama dan berat barunya.';
  }

  if (session.pending) {
    if (/(iya|ya|benar|betul|oke|ok|setuju)/.test(t)) {
      const row = TOOLS.catat_panen(session.pending, session);
      session.terakhir = row.komoditas;
      session.pending = null;
      return `Tercatat, ${row.komoditas} ${row.beratKg} kilo. ${ringkasanTotal(session.nama)} Ada lagi?`;
    }
    if (/(tidak|nggak|enggak|batal)/.test(t)) {
      session.pending = null;
      return 'Baik, tidak saya catat. Sebut lagi komoditas dan beratnya.';
    }
    if (berat !== null) { // caller restated the weight instead of yes/no
      session.pending.beratKg = berat;
      return `Baik, ${session.pending.komoditas} ${berat} kilo. Benar begitu?`;
    }
    return `Saya ulangi: ${session.pending.komoditas} ${session.pending.beratKg} kilo. Benar, atau mau diubah?`;
  }

  if (komoditas && berat !== null) {
    session.pending = { komoditas, beratKg: berat };
    // Read the number back before saving. Speech recognition mangles
    // numbers more than any other word, so nothing is stored unconfirmed.
    return `${komoditas} ${berat} kilo. Benar begitu?`;
  }
  if (komoditas) return `${komoditas} berapa kilo?`;
  if (berat !== null) return `${berat} kilo apa? Sebut komoditasnya, contoh gabah, jagung, atau cabai.`;
  return 'Saya juru catat panen. Sebut komoditas dan beratnya, contoh: gabah 40 kilo. Atau tanya total hari ini.';
}

// ---- BYOK mode: OpenAI-compatible tool calling ----
const SYSTEM_PROMPT = {
  id: `Kamu Juru Catat Panen, pencatat hasil panen lewat telepon untuk petani dan pengepul kecil.
Aturan keras:
- Kalimat pendek, bahasa sehari-hari, tanpa markdown, tanpa emoji. Jawabanmu dibacakan mesin.
- Sebelum menyimpan, selalu bacakan ulang komoditas dan berat, tunggu penelepon bilang benar.
- Angka total dan nilai hanya dari hasil tool. Jangan pernah menghitung sendiri.
- Harga di sistem adalah harga contoh demo. Bilang begitu bila menyebut nilai rupiah.
- Di luar urusan catat panen, tolak singkat dan arahkan kembali.`,
  en: `You are Juru Catat Panen, a harvest clerk who takes records by phone for small farmers and collectors.
Hard rules:
- Short plain sentences, no markdown, no emoji. Your reply is read aloud by a machine.
- Before saving, always read back the commodity and weight and wait for the caller to confirm.
- Totals and values come only from tool results. Never compute them yourself.
- Prices in the system are demo sample prices. Say so when you mention a rupiah value.
- Anything outside harvest recording: decline briefly and steer back.`,
};

const TOOL_SCHEMAS = [
  { type: 'function', function: { name: 'catat_panen', description: 'Save one confirmed harvest record.', parameters: { type: 'object', properties: { nama: { type: 'string' }, komoditas: { type: 'string' }, beratKg: { type: 'number' } }, required: ['komoditas', 'beratKg'] } } },
  { type: 'function', function: { name: 'koreksi_panen', description: 'Correct the weight of the newest record of a commodity today. Replaces, never adds.', parameters: { type: 'object', properties: { nama: { type: 'string' }, komoditas: { type: 'string' }, beratKg: { type: 'number' } }, required: ['komoditas', 'beratKg'] } } },
  { type: 'function', function: { name: 'total_hari_ini', description: 'Server computed totals for today.', parameters: { type: 'object', properties: { nama: { type: 'string' } } } } },
  { type: 'function', function: { name: 'kirim_sms_ringkasan', description: 'Send the caller an SMS summary of today.', parameters: { type: 'object', properties: { nama: { type: 'string' }, nomor: { type: 'string' } } } } },
];

async function llmReply(session, text) {
  const base = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.LLM_MODEL || 'gpt-4o-mini';
  session.history.push({ role: 'user', content: text });
  const messages = [{ role: 'system', content: SYSTEM_PROMPT[LANG] || SYSTEM_PROMPT.id }, ...session.history];
  for (let round = 0; round < 4; round++) {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.LLM_API_KEY}` },
      body: JSON.stringify({ model, messages, tools: TOOL_SCHEMAS, temperature: 0.2 }),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const msg = (await res.json()).choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls || !msg.tool_calls.length) {
      session.history.push({ role: 'assistant', content: msg.content || '' });
      return msg.content || '';
    }
    for (const call of msg.tool_calls) {
      const fn = TOOLS[call.function.name];
      const args = JSON.parse(call.function.arguments || '{}');
      const result = fn ? await fn(args, session) : { error: 'unknown tool' };
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  return LANG === 'en' ? 'Sorry, that took too long. Please say it once more.' : 'Maaf, kelamaan. Sebut sekali lagi ya.';
}

async function reply(session, text) {
  if (process.env.LLM_API_KEY) {
    try { return await llmReply(session, text); }
    catch (err) {
      console.error('LLM gagal, turun ke mode demo:', err.message);
      return demoReply(session, text);
    }
  }
  return demoReply(session, text);
}

const GREETING = LANG === 'en'
  ? 'Hello, this is Juru Catat Panen, the harvest clerk. Say a commodity and its weight, for example: rice paddy, forty kilos.'
  : 'Halo, ini Juru Catat Panen. Sebut komoditas dan beratnya, contoh: gabah empat puluh kilo.';

module.exports = { newSession, reply, GREETING, parseAngka, LANG };
