'use strict';
// SMS summary through the Twilio REST API. Without credentials in .env it
// logs instead of sending, and says so. No silent fake success.
async function kirimSms({ to, body }) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;
  if (!sid || !token || !from || !to) {
    console.log(`[SMS demo] ke ${to || '(nomor tidak diketahui)'}: ${body}`);
    return { mode: 'demo', terkirim: false, alasan: 'kredensial Twilio belum diisi' };
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: to, From: from, Body: body }),
  });
  if (!res.ok) return { mode: 'twilio', terkirim: false, alasan: `HTTP ${res.status}` };
  const data = await res.json();
  return { mode: 'twilio', terkirim: true, sid: data.sid };
}
module.exports = { kirimSms };
