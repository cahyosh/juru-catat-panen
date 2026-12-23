'use strict';
// Harvest records in one JSON file. Small on purpose: a village collector
// writes a few dozen rows a day, and the file stays readable for audits.
const fs = require('fs');
const path = require('path');

const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'panen.json');

// Demo price table, rupiah per kg. These are sample numbers for the demo,
// not a live price feed. The README says so, and the agent says so when
// it reads a value out loud.
const HARGA_DEMO = {
  gabah: 6500, beras: 12000, jagung: 5500, cabai: 30000, bawang: 28000,
  kopi: 45000, kakao: 60000, karet: 11000, sawit: 2500, singkong: 1500,
  kedelai: 10000, kacang: 9000, pisang: 8000, kelapa: 4000, tebu: 1200,
};

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return []; }
}
function save(rows) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(rows, null, 2));
}
function today() { return new Date().toISOString().slice(0, 10); }

function catatPanen({ nama, komoditas, beratKg, callSid }) {
  const rows = load();
  const harga = HARGA_DEMO[komoditas] || null;
  const row = {
    id: rows.length + 1,
    tanggal: today(),
    nama: nama || 'tanpa nama',
    komoditas,
    beratKg,
    hargaPerKgDemo: harga,
    nilaiDemo: harga ? harga * beratKg : null,
    callSid: callSid || null,
    dicatatPada: new Date().toISOString(),
  };
  rows.push(row);
  save(rows);
  return row;
}

// Correction replaces the weight of the newest matching row from today.
// It never adds a second row, so "bukan 14, tapi 40" cannot double count.
function koreksiPanen({ nama, komoditas, beratKg }) {
  const rows = load();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.tanggal === today() && r.komoditas === komoditas &&
        (!nama || r.nama.toLowerCase() === nama.toLowerCase())) {
      r.beratKg = beratKg;
      r.nilaiDemo = r.hargaPerKgDemo ? r.hargaPerKgDemo * beratKg : null;
      r.dikoreksiPada = new Date().toISOString();
      save(rows);
      return r;
    }
  }
  return null;
}

function totalHariIni(nama) {
  const rows = load().filter((r) => r.tanggal === today() &&
    (!nama || r.nama.toLowerCase() === nama.toLowerCase()));
  const perKomoditas = {};
  let totalKg = 0;
  let totalNilaiDemo = 0;
  for (const r of rows) {
    perKomoditas[r.komoditas] = (perKomoditas[r.komoditas] || 0) + r.beratKg;
    totalKg += r.beratKg;
    totalNilaiDemo += r.nilaiDemo || 0;
  }
  return { tanggal: today(), jumlahCatatan: rows.length, perKomoditas, totalKg, totalNilaiDemo, rows };
}

module.exports = { catatPanen, koreksiPanen, totalHariIni, HARGA_DEMO, DATA_FILE };
