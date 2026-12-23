# Juru Catat Panen (Harvest Clerk)

A phone clerk for small farmers and collectors in Indonesia. The caller
says a commodity and a weight. The agent reads the number back, waits for
confirmation, saves the record, and reads out the day's total. At the end
of the call it sends an SMS summary.

Why a phone call and not an app: hands are dirty, data signal is weak,
and a basic phone still works in a field or a warehouse.

Built for the Twilio Voice AI Hackathon, Track 1 (Voice AI Agent).

## How it works

```
Caller -> Twilio number -> POST /voice returns TwiML
       -> <Connect><ConversationRelay> opens a WebSocket to /relay
       -> Twilio sends setup / prompt / interrupt / dtmf JSON messages
       -> this server replies with text tokens, Twilio speaks them
       -> tools write records to data/panen.json
       -> SMS summary through the Twilio REST API
```

Twilio handles speech to text and text to speech. This server only
exchanges JSON text over the WebSocket, following the Conversation Relay
message reference: `setup`, `prompt` (with `voicePrompt` and `last`),
`interrupt`, `dtmf`, `error` in; `text` (with `token` and `last`) and
`end` out.

Numbers are never computed by the language model. Totals and values come
from `src/store.js`, so every number the caller hears can be checked
against the JSON record file. Nothing is saved before the caller confirms
the read-back, because speech recognition mangles numbers more than any
other word. A correction ("not 14, forty") replaces the record. It never
adds a second one.

## Run it

No dependencies. Node 20 or newer.

```bash
node src/server.js          # demo mode, Indonesian, port 8080
node test/simulate.js       # local test, fake Conversation Relay client
```

Demo mode needs no keys at all. A rule based Indonesian parser handles
commodities, weights in digits or words ("empat puluh kilo"), read-back
confirmation, corrections, totals, and the closing SMS, which is logged
instead of sent when Twilio credentials are absent. It says so out loud.
No fake success.

## Configuration

Copy `.env.example` to `.env`. Everything is optional.

| Variable | What it does |
| --- | --- |
| `PORT` | HTTP and WebSocket port, default 8080 |
| `PUBLIC_WS_URL` | Public `wss://` URL Twilio connects to, used in TwiML |
| `AGENT_LANG` | `id` for farmers, `en` for judging |
| `TTS_VOICE` | Conversation Relay voice name |
| `LLM_API_KEY` | Turns on BYOK mode. Any OpenAI-compatible endpoint |
| `LLM_BASE_URL` | Default `https://api.openai.com/v1` |
| `LLM_MODEL` | Default `gpt-4o-mini` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Enables real SMS |
| `DATA_FILE` | Record file path, default `data/panen.json` |

In BYOK mode the model gets four tools: `catat_panen`, `koreksi_panen`,
`total_hari_ini`, `kirim_sms_ringkasan`. The system prompt forbids it
from computing totals itself. If the LLM call fails, the server falls
back to demo mode instead of dropping the call.

## Honest limits

- Prices in `src/store.js` are demo sample prices in rupiah per kg, not
  a live price feed. The agent calls them sample prices when it reads a
  value out loud.
- A Twilio trial account cannot run Conversation Relay and cannot take
  calls from judges abroad. A live number needs an upgraded account.
  Until then this runs locally and the test client proves the protocol.
- Indonesian speech recognition accuracy on numbers is unproven on a
  real call. The read-back confirmation exists for exactly that reason.
- Records live in one JSON file. Fine for one collector, wrong for a
  cooperative with many writers.

## Layout

- `src/server.js` HTTP webhook, TwiML, Conversation Relay protocol
- `src/ws.js` minimal RFC 6455 WebSocket server, text frames only
- `src/agent.js` demo parser, BYOK tool calling, system prompts
- `src/store.js` records, corrections, server side totals, demo prices
- `src/sms.js` Twilio REST SMS with demo log fallback
- `test/simulate.js` end to end local test

MIT license.
