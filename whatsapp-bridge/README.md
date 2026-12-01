# HEMIX AI — WhatsApp bridge

Connects WhatsApp to your existing Flask ML service. Transport is the same style as
CypherX (WhatsApp Web protocol via Baileys, QR login, no Meta approval). The difference:
**all understanding happens in your Flask model** — the bridge only carries messages.

```
WhatsApp  →  bridge.js  →  POST /predict  →  reply
```

## Setup (5 minutes)

```bash
cd hemix-bridge
npm install
cp .env.example .env      # fill FLASK_URL and ADMIN_NUMBER
node bridge.js            # scan the QR with WhatsApp → Linked devices
```

Keep `python app.py` running in another terminal. The session is saved in `auth/`, so the
next start reconnects without a QR.

## What the bridge does

| Situation | Behaviour |
| --- | --- |
| Model answers with confidence ≥ floor | Sends `response` back |
| Confidence below `CONFIDENCE_FLOOR`, or intent `Human Support` | Sends handover message + pings admin |
| Flask unreachable | Sends an honest "service not reachable" reply + alerts admin |
| Group messages (`DM_ONLY=true`) | Ignored |
| Empty / non-text message | Ignored |

## Files

```
bridge.js        Baileys socket + ML routing
.env.example     configuration
auth/            WhatsApp session (created on first login, never commit)
```

## Two ways to connect — pick per situation

**A. This bridge (Baileys, like CypherX)**
- Setup: minutes, QR code, works with a normal number
- Best for: university demo, personal testing, fast iteration
- Risk: unofficial protocol, the number *can* be banned. Use a spare SIM, not your main number

**B. WhatsApp Cloud API (official)**
- Setup: Meta Business account, phone number verification, public HTTPS webhook
- Best for: production, real customers, zero ban risk
- The HEMIX dashboard already has the settings page for it (`/webhook`, Phone Number ID, WABA ID)

Both can feed the same Flask engine. Only the transport layer changes.

## Deploying the bridge (so it stays online)

Needs a host that keeps a process alive and can hold the session folder:
- VPS (Ubuntu, `pm2 start bridge.js`)
- Render / Railway / Fly.io worker (not a serverless function — the socket must stay open)

The Flask service needs a public URL in that case: set `FLASK_URL` to it.

## Never do this

- Do not commit `.env` or the `auth/` folder — the session is a full login to the number
- Do not put the Meta access token in the dashboard frontend
