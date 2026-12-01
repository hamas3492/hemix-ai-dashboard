/**
 * HEMIX AI — WhatsApp bridge (Baileys)
 * ---------------------------------------------------------------
 * Flow:  WhatsApp message  ->  this bridge  ->  Flask /predict  ->  reply
 *
 * This is the same transport style as CypherX (WhatsApp Web protocol,
 * QR / pairing code, no Meta approval). The difference: all language
 * understanding stays in YOUR Flask ML service. The bridge never
 * invents an answer — if the model is unreachable it says so.
 */
import "dotenv/config";
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  isJidGroup
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import pino from "pino";

const CFG = {
  flask: (process.env.FLASK_URL || "http://127.0.0.1:5000").replace(/\/+$/, ""),
  botName: process.env.BOT_NAME || "HEMIX AI",
  autoReply: (process.env.AUTO_REPLY || "true") !== "false",
  floor: Number(process.env.CONFIDENCE_FLOOR || 0.55),
  admin: (process.env.ADMIN_NUMBER || "").replace(/\D/g, ""),
  dmOnly: (process.env.DM_ONLY || "true") !== "false",
  allowed: (process.env.ALLOWED_CHATS || "")
    .split(",").map((s) => s.replace(/\D/g, "")).filter(Boolean)
};

const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const logger = pino({ level: "silent" });

/* ---------------- Flask ML client ---------------- */
async function predict(userId, message) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`${CFG.flask}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ user_id: userId, message }),
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error(`Flask responded ${res.status}`);
    return await res.json();
  } catch (err) {
    if (err.name === "AbortError") throw new Error("Flask timed out");
    throw err;
  } finally {
    clearTimeout(t);
  }
}

/* ---------------- socket ---------------- */
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState("auth");
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    printQRInTerminal: false,
    browser: [CFG.botName, "Chrome", "1.0.0"],
    markOnlineOnConnect: false
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (u) => {
    const { connection, lastDisconnect, qr } = u;
    if (qr) {
      console.log("\nScan this QR with WhatsApp → Linked devices → Link a device\n");
      qrcode.generate(qr, { small: true });
    }
    if (connection === "open") log(`${CFG.botName} connected to WhatsApp ✅  →  ML: ${CFG.flask}`);
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      log(`Connection closed (${code || "unknown"})${loggedOut ? " — session logged out" : " — reconnecting"}`);
      if (!loggedOut) setTimeout(start, 3000);
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      try {
        if (!msg.message || msg.key.fromMe) continue;

        const jid = msg.key.remoteJid || "";
        if (CFG.dmOnly && isJidGroup(jid)) continue;
        if (jid === "status@broadcast") continue;

        const number = jid.split("@")[0].replace(/\D/g, "");
        if (CFG.allowed.length && !CFG.allowed.includes(number)) continue;

        const text =
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          msg.message.imageMessage?.caption ||
          msg.message.videoMessage?.caption ||
          "";

        if (!text.trim()) continue;

        log(`← ${number}: ${text.slice(0, 70)}`);

        let result;
        try {
          result = await predict(number, text.trim());
        } catch (err) {
          log(`ML error: ${err.message} — sending honest fallback`);
          await sock.sendMessage(jid, {
            text: "Service is not reachable right now. Aap ka message save ho gaya hai, team thori der mein reply karegi."
          });
          await notifyAdmin(sock, `⚠️ ML offline\nFrom: ${number}\nMessage: ${text}\nError: ${err.message}`);
          continue;
        }

        const conf = typeof result.confidence === "number" ? result.confidence : 0;
        const intent = result.intent || "unknown";
        const needsHuman = result.action === "human_support" || intent === "Human Support" || conf < CFG.floor;

        log(`→ intent=${intent} lang=${result.language || "?"} conf=${conf.toFixed(2)} action=${result.action || "-"}`);

        if (!CFG.autoReply) continue;

        if (needsHuman) {
          const msg = process.env.HANDOVER_MESSAGE ||
            "Aap ki baat hamari team tak pahunch rahi hai. Thori der mein koi reply karega.";
          await sock.sendMessage(jid, { text: msg });
          await notifyAdmin(sock, `🙋 Handover needed\nFrom: ${number}\nMessage: ${text}\nIntent: ${intent} (${(conf * 100).toFixed(1)}%)`);
          continue;
        }

        const reply = result.response;
        if (!reply) {
          log("Model returned no response field — skipping send");
          continue;
        }
        await sock.sendMessage(jid, { text: reply });
      } catch (err) {
        log(`Message handling failed: ${err.message}`);
      }
    }
  });

  return sock;
}

async function notifyAdmin(sock, text) {
  if (!CFG.admin) return;
  try {
    await sock.sendMessage(`${CFG.admin}@s.whatsapp.net`, { text });
  } catch (err) {
    log(`Admin notify failed: ${err.message}`);
  }
}

/* ---------------- boot ---------------- */
log(`HEMIX bridge starting · ML: ${CFG.flask} · auto-reply: ${CFG.autoReply}`);
start().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});

process.on("SIGINT", () => { log("Stopped by user"); process.exit(0); });
