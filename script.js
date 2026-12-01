/* ============================================================
   HEMIX AI — frontend controller
   Talks to the existing Flask ML service. Nothing is faked:
   every number on screen comes from the API or from what the
   admin entered, otherwise the UI shows an empty state.
   ============================================================ */
(function () {
  "use strict";

  /* ---------------- helpers ---------------- */
  const $ = (s, c) => (c || document).querySelector(s);
  const $$ = (s, c) => Array.from((c || document).querySelectorAll(s));
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  const nowISO = () => new Date().toISOString();
  const fmtTime = (iso) => {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d)) return String(iso);
    return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  };
  const pct = (n) => (typeof n === "number" && isFinite(n) ? (n <= 1 ? n * 100 : n).toFixed(1) + "%" : null);
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  /* ---------------- storage ---------------- */
  const KEY = "hemix.v1";
  const DEFAULTS = {
    apiBase: "http://127.0.0.1:5000",
    settings: {
      botName: "HEMIX AI",
      tagline: "Intelligence in Every Conversation",
      languages: ["English", "Urdu", "Roman Urdu"],
      autoReply: true,
      confidenceThreshold: 0.55,
      handoverEnabled: true,
      handoverMessage: "Aap ki baat hamari team tak pahunch rahi hai. Thori der mein koi reply karega.",
      adminName: "Hamas Ahmed",
      adminEmail: "hamasahmed155@gmail.com",
      sessionTimeout: 30
    },
    whatsapp: { phoneNumberId: "", wabaId: "", verifyTokenSet: false, webhookPath: "/webhook", connected: false, lastCheck: null },
    metrics: null,
    conversations: [],
    activity: []
  };

  const store = {
    data: null,
    load() {
      try {
        const raw = localStorage.getItem(KEY);
        this.data = raw ? Object.assign({}, DEFAULTS, JSON.parse(raw)) : JSON.parse(JSON.stringify(DEFAULTS));
        this.data.settings = Object.assign({}, DEFAULTS.settings, this.data.settings || {});
        this.data.whatsapp = Object.assign({}, DEFAULTS.whatsapp, this.data.whatsapp || {});
      } catch (e) {
        this.data = JSON.parse(JSON.stringify(DEFAULTS));
      }
      return this.data;
    },
    save() {
      try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { /* quota */ }
    },
    reset() {
      localStorage.removeItem(KEY);
      this.data = JSON.parse(JSON.stringify(DEFAULTS));
    }
  };
  store.load();

  /* ---------------- api client ---------------- */
  const api = {
    get base() { return (store.data.apiBase || DEFAULTS.apiBase).replace(/\/+$/, ""); },
    async request(path, options) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(this.base + path, Object.assign({ signal: ctrl.signal, headers: { "Accept": "application/json" } }, options || {}));
        const text = await res.text();
        let body = null;
        try { body = text ? JSON.parse(text) : null; } catch (e) { body = { raw: text }; }
        if (!res.ok) {
          const msg = (body && (body.error || body.message)) || "HTTP " + res.status;
          throw new Error(msg);
        }
        return body;
      } catch (err) {
        if (err.name === "AbortError") throw new Error("Request timed out after 8s");
        if (err instanceof TypeError) throw new Error("Cannot reach " + this.base + " — is the Flask service running?");
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },
    health() { return this.request("/health"); },
    predict(userId, message) {
      return this.request("/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ user_id: userId, message })
      });
    },
    history(userId) { return this.request("/history/" + encodeURIComponent(userId)); }
  };

  /* ---------------- runtime state ---------------- */
  const rt = {
    connected: false,
    health: null,
    charts: {},
    activeConv: null,
    filters: { q: "", lang: "all", intent: "all" }
  };

  /* ---------------- toasts ---------------- */
  function toast(msg, kind) {
    const host = $("#toasts");
    if (!host) return;
    const el = document.createElement("div");
    el.className = "toast" + (kind ? " toast--" + kind : "");
    el.innerHTML = "<i></i><span>" + esc(msg) + "</span>";
    host.appendChild(el);
    setTimeout(() => { el.classList.add("is-out"); setTimeout(() => el.remove(), 320); }, 4200);
  }

  /* ---------------- connection ---------------- */
  async function checkConnection(silent) {
    const pill = $("#apiPill"), pulse = $("#connPulse"), dot = $("#waDot");
    try {
      const h = await api.health();
      rt.connected = true;
      rt.health = h;
      if (pill) { pill.dataset.state = "on"; pill.innerHTML = "<i></i><b>API</b> online"; }
      if (pulse) pulse.dataset.state = "on";
      if (dot) dot.dataset.state = store.data.whatsapp.connected ? "on" : "err";
      $("#connTitle").textContent = "ML service online";
      $("#connSub").textContent = (h && (h.status || h.service)) ? String(h.status || h.service) : api.base;
      $("#connBtn").textContent = "Check";
      if (!silent) toast("Connected to " + api.base, "ok");
      render();
    } catch (err) {
      rt.connected = false;
      rt.health = null;
      if (pill) { pill.dataset.state = "err"; pill.innerHTML = "<i></i><b>API</b> offline"; }
      if (pulse) pulse.dataset.state = "err";
      if (dot) dot.dataset.state = "err";
      $("#connTitle").textContent = "ML service offline";
      $("#connSub").textContent = api.base.replace(/^https?:\/\//, "");
      $("#connBtn").textContent = "Connect";
      if (!silent) toast(err.message, "err");
      render();
    }
  }

  /* ---------------- charts ---------------- */
  const CHART_FONT = { family: "Inter, system-ui, sans-serif", size: 11 };
  function chartTheme() {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "rgba(10,13,20,.95)", borderColor: "rgba(226,232,255,.14)", borderWidth: 1,
          titleColor: "#e8ecf8", bodyColor: "#a9b2c9", padding: 10, cornerRadius: 10,
          titleFont: CHART_FONT, bodyFont: CHART_FONT
        }
      },
      scales: {
        x: { grid: { color: "rgba(226,232,255,.05)" }, ticks: { color: "#6f7891", font: CHART_FONT }, border: { display: false } },
        y: { beginAtZero: true, grid: { color: "rgba(226,232,255,.05)" }, ticks: { color: "#6f7891", font: CHART_FONT, precision: 0 }, border: { display: false } }
      }
    };
  }

  function mountChart(id, cfg) {
    const canvas = document.getElementById(id);
    if (!canvas || typeof Chart === "undefined") return null;
    if (rt.charts[id]) { rt.charts[id].destroy(); delete rt.charts[id]; }
    rt.charts[id] = new Chart(canvas.getContext("2d"), cfg);
    return rt.charts[id];
  }

  function gradient(ctx, area, from, to) {
    if (!area) return from;
    const g = ctx.createLinearGradient(0, area.top, 0, area.bottom);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    return g;
  }

  /* ---------------- derived data ---------------- */
  function allMessages() {
    const out = [];
    (store.data.conversations || []).forEach((c) => {
      (c.messages || []).forEach((m) => out.push(Object.assign({ convId: c.id }, m)));
    });
    return out.sort((a, b) => new Date(a.ts || 0) - new Date(b.ts || 0));
  }

  function stats() {
    const convs = store.data.conversations || [];
    const msgs = allMessages();
    const users = new Set(convs.map((c) => c.id));
    const automated = msgs.filter((m) => m.role === "bot").length;
    const handovers = msgs.filter((m) => m.action === "human_support" || m.intent === "Human Support").length;
    const confs = msgs.map((m) => m.confidence).filter((n) => typeof n === "number");
    return {
      conversations: convs.length,
      messages: msgs.length,
      users: users.size,
      automated,
      handovers,
      avgConfidence: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null
    };
  }

  function intentCounts() {
    const map = {};
    allMessages().forEach((m) => {
      if (!m.intent) return;
      map[m.intent] = (map[m.intent] || 0) + 1;
    });
    return map;
  }

  function langCounts() {
    const map = {};
    allMessages().forEach((m) => {
      if (!m.language) return;
      map[m.language] = (map[m.language] || 0) + 1;
    });
    return map;
  }

  function dailySeries(days) {
    const labels = [];
    const values = [];
    const buckets = {};
    allMessages().forEach((m) => {
      if (!m.ts) return;
      const d = new Date(m.ts);
      if (isNaN(d)) return;
      const k = d.toISOString().slice(0, 10);
      buckets[k] = (buckets[k] || 0) + 1;
    });
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const k = d.toISOString().slice(0, 10);
      labels.push(d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }));
      values.push(buckets[k] || 0);
    }
    return { labels, values, total: values.reduce((a, b) => a + b, 0) };
  }

  /* ============================================================
     VIEWS
     ============================================================ */
  const ICONS = {
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M21 12a8 8 0 1 1-3.2-6.4L21 4l-1.2 3.4A8 8 0 0 1 21 12Z"/></svg>',
    msg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 9.5h10M7 13.5h6"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><path d="M16 5.5a3 3 0 0 1 0 5.6M17.5 20c0-2.2-.8-3.9-2-5"/></svg>',
    bot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="7" width="16" height="12" rx="3.5"/><path d="M12 3v4M9 12.5h.01M15 12.5h.01M9.5 16h5"/></svg>',
    human: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="3.4"/><path d="M5 20c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5"/></svg>',
    gauge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/></svg>',
    inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 13h4l1.5 3h5L16 13h4"/><path d="M4 13V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6"/><rect x="4" y="13" width="16" height="6" rx="2"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m4 12 16-7-7 16-2.5-6.5L4 12Z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="m5 13 4.5 4.5L19 7"/></svg>',
    plug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0V9ZM12 18v3"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></svg>'
  };

  function emptyState(icon, title, text, action) {
    return '<div class="empty">' +
      '<span class="empty__ico">' + (ICONS[icon] || ICONS.spark) + "</span>" +
      "<h4>" + esc(title) + "</h4>" +
      "<p>" + esc(text) + "</p>" +
      (action || "") +
      "</div>";
  }

  function statCard(label, value, foot, icon) {
    const isEmpty = value === null || value === undefined;
    return '<div class="stat">' +
      '<div class="stat__top"><span class="stat__label">' + esc(label) + "</span>" +
      '<span class="stat__ico">' + (ICONS[icon] || ICONS.spark) + "</span></div>" +
      '<p class="stat__value' + (isEmpty ? " is-empty" : "") + '">' + (isEmpty ? "—" : esc(value)) + "</p>" +
      '<p class="stat__foot">' + esc(foot) + "</p>" +
      "</div>";
  }

  /* ---------------- dashboard ---------------- */
  function viewDashboard() {
    const s = stats();
    const series = dailySeries(14);
    const hasData = s.messages > 0;
    const intents = intentCounts();
    const langs = langCounts();
    const recent = (store.data.conversations || []).slice(0, 5);

    return '' +
      '<section class="card card--pad" style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap;justify-content:space-between">' +
        '<div>' +
          '<span class="chip chip--violet">' + ICONS.spark + ' HEMIX AI control room</span>' +
          '<h2 style="font-family:var(--display);font-size:1.25rem;margin-top:.6rem;letter-spacing:-.02em">Intelligence in Every Conversation.</h2>' +
          '<p style="font-size:.82rem;color:var(--muted);margin-top:.25rem">Multilingual intent classification — English, Urdu and Roman Urdu.</p>' +
        "</div>" +
        '<div style="display:flex;gap:.5rem;flex-wrap:wrap">' +
          '<button class="btn btn--ghost" data-act="goto-inbox">' + ICONS.inbox + " Open inbox</button>" +
          '<button class="btn btn--primary" data-act="try-predict">' + ICONS.spark + " Test a message</button>" +
        "</div>" +
      "</section>" +

      '<section class="grid grid--stats">' +
        statCard("Conversations", hasData ? s.conversations : null, hasData ? "In local cache" : "No data yet", "chat") +
        statCard("Messages", hasData ? s.messages : null, hasData ? "Across all threads" : "No data yet", "msg") +
        statCard("Active users", hasData ? s.users : null, hasData ? "Unique customer IDs" : "No data yet", "users") +
        statCard("Automated replies", hasData ? s.automated : null, hasData ? "Sent by the model" : "No data yet", "bot") +
        statCard("Human handovers", hasData ? s.handovers : null, hasData ? "Needs an agent" : "No data yet", "human") +
        statCard("Avg confidence", hasData && s.avgConfidence !== null ? pct(s.avgConfidence) : null, hasData ? "Model certainty" : "No data yet", "gauge") +
      "</section>" +

      '<section class="grid grid--wide">' +
        '<div class="card card--pad">' +
          '<div class="card__head"><div><p class="card__title">Daily conversation activity</p><p class="card__sub">Last 14 days · from cached threads</p></div>' +
            '<span class="chip">' + (series.total ? series.total + " msgs" : "empty") + "</span></div>" +
          '<div class="chart-wrap"><canvas id="chart-daily" aria-label="Daily messages chart"></canvas></div>' +
          (series.total ? "" : '<div class="chart-empty">No activity recorded yet. Inspect a customer in Conversations to populate this chart.</div>') +
        "</div>" +
        '<div class="card card--pad">' +
          '<div class="card__head"><div><p class="card__title">Language split</p><p class="card__sub">Detected by the model</p></div></div>' +
          '<div class="chart-wrap" style="height:200px"><canvas id="chart-lang" aria-label="Language distribution chart"></canvas></div>' +
          (Object.keys(langs).length ? "" : '<div class="chart-empty">No language data yet.</div>') +
        "</div>" +
      "</section>" +

      '<section class="grid grid--2">' +
        '<div class="card card--pad">' +
          '<div class="card__head"><div><p class="card__title">Intent distribution</p><p class="card__sub">Top detected intents</p></div>' +
            '<a class="card__link" href="#/model">Model →</a></div>' +
          (Object.keys(intents).length
            ? '<div class="intent-grid">' + Object.entries(intents).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
                '<span class="intent">' + esc(k) + ' <b style="color:var(--cyan-2)">' + v + "</b></span>").join("") + "</div>"
            : emptyState("spark", "No intents detected yet", "Once the model answers a message, the detected intent appears here.")) +
        "</div>" +
        '<div class="card card--pad">' +
          '<div class="card__head"><div><p class="card__title">Recent conversations</p><p class="card__sub">Cached locally in this browser</p></div>' +
            '<a class="card__link" href="#/inbox">Inbox →</a></div>' +
          (recent.length
            ? '<div class="inbox__list" style="max-height:none">' + recent.map(convRow).join("") + "</div>"
            : emptyState("inbox", "No conversations yet", "Connect the Flask service and open a customer history to start filling the inbox.")) +
        "</div>" +
      "</section>";
  }

  function convRow(c) {
    const last = (c.messages || [])[(c.messages || []).length - 1] || {};
    return '<a class="conv" href="#/inbox" data-conv="' + esc(c.id) + '">' +
      '<div class="conv__top"><span class="conv__id">' + esc(c.id) + '</span><span class="conv__time">' + esc(fmtTime(last.ts || c.updatedAt)) + "</span></div>" +
      '<span class="conv__msg">' + esc(last.text || "No messages") + "</span>" +
      '<div class="conv__tags">' +
        (last.language ? '<span class="chip chip--cyan">' + esc(last.language) + "</span>" : "") +
        (last.intent ? '<span class="chip chip--violet">' + esc(last.intent) + "</span>" : "") +
        (c.status === "resolved" ? '<span class="chip chip--green">resolved</span>' : "") +
      "</div></a>";
  }

  /* ---------------- inbox ---------------- */
  function viewInbox() {
    const convs = filteredConvs();
    const active = rt.activeConv ? (store.data.conversations || []).find((c) => c.id === rt.activeConv) : null;
    return '<section class="card card--pad">' +
        '<div class="card__head" style="flex-wrap:wrap">' +
          "<div><p class=\"card__title\">Live inbox</p><p class=\"card__sub\">Search, filter and reply. Replies are sent through the Flask service when it is connected.</p></div>" +
          '<div style="display:flex;gap:.5rem;flex-wrap:wrap">' +
            '<button class="btn btn--ghost btn--sm" data-act="load-customer">' + ICONS.search + " Load customer</button>" +
            '<button class="btn btn--ghost btn--sm" data-act="try-predict">' + ICONS.spark + " Test model</button>" +
          "</div>" +
        "</div>" +
        '<div class="form-grid" style="margin-bottom:1rem">' +
          '<div class="field"><label for="f-q">Search</label><input id="f-q" type="search" placeholder="Customer ID or message text" value="' + esc(rt.filters.q) + '"></div>' +
          '<div class="field"><label for="f-lang">Language</label><select id="f-lang">' +
            '<option value="all">All languages</option>' +
            store.data.settings.languages.map((l) => '<option value="' + esc(l) + '"' + (rt.filters.lang === l ? " selected" : "") + ">" + esc(l) + "</option>").join("") +
          "</select></div>" +
          '<div class="field"><label for="f-intent">Intent</label><select id="f-intent">' +
            '<option value="all">All intents</option>' +
            INTENTS.map((i) => '<option value="' + esc(i) + '"' + (rt.filters.intent === i ? " selected" : "") + ">" + esc(i) + "</option>").join("") +
          "</select></div>" +
          '<div class="field"><label for="f-status">Status</label><select id="f-status"><option value="all">All</option><option value="open">Open</option><option value="resolved">Resolved</option></select></div>' +
        "</div>" +
        '<div class="inbox">' +
          '<div class="inbox__list">' +
            (convs.length ? convs.map((c) => '<button class="conv' + (rt.activeConv === c.id ? " is-active" : "") + '" data-open-conv="' + esc(c.id) + '">' +
              '<div class="conv__top"><span class="conv__id">' + esc(c.id) + '</span><span class="conv__time">' + esc(fmtTime(c.updatedAt)) + "</span></div>" +
              '<span class="conv__msg">' + esc(((c.messages || [])[c.messages.length - 1] || {}).text || "No messages") + "</span>" +
              '<div class="conv__tags">' + ((c.messages || []).slice(-1).map((m) => (m.language ? '<span class="chip chip--cyan">' + esc(m.language) + "</span>" : "") + (m.intent ? '<span class="chip chip--violet">' + esc(m.intent) + "</span>" : "")).join("") || '<span class="chip">new</span>') + "</div>" +
            "</button>").join("")
              : emptyState("inbox", "Inbox is empty", "No conversations in the local cache. Use “Load customer” with a user_id from the Flask service.")) +
          "</div>" +
          '<div class="card thread">' +
            (active ? threadMarkup(active) : emptyState("chat", "Select a conversation", "Pick a thread on the left, or load a customer by ID to pull their history from the API.")) +
          "</div>" +
        "</div>" +
      "</section>";
  }

  function threadMarkup(c) {
    const msgs = c.messages || [];
    return '<div class="thread__head">' +
        '<span class="conv__id" style="font-size:.85rem">' + esc(c.id) + "</span>" +
        (c.status === "resolved" ? '<span class="chip chip--green">resolved</span>' : '<span class="chip chip--amber">open</span>') +
        '<div style="margin-left:auto;display:flex;gap:.4rem">' +
          '<button class="btn btn--ghost btn--sm" data-act="resolve-conv">' + ICONS.check + " Resolve</button>" +
          '<button class="btn btn--ghost btn--sm" data-act="refresh-conv">' + ICONS.spark + " Sync</button>" +
        "</div>" +
      "</div>" +
      '<div class="thread__body" id="threadBody">' +
        (msgs.length ? msgs.map((m) =>
          '<div class="bubble bubble--' + (m.role === "bot" ? "out" : "in") + '">' + esc(m.text) +
            '<div class="bubble__meta">' +
              "<span>" + esc(fmtTime(m.ts)) + "</span>" +
              (m.intent ? "<span>" + esc(m.intent) + "</span>" : "") +
              (typeof m.confidence === "number" ? "<span>" + pct(m.confidence) + "</span>" : "") +
              (m.language ? "<span>" + esc(m.language) + "</span>" : "") +
              (m.action ? "<span>" + esc(m.action) + "</span>" : "") +
            "</div>" +
          "</div>").join("")
          : emptyState("msg", "No messages", "This customer has no history in the service yet.")) +
      "</div>" +
      '<div class="thread__foot">' +
        '<div class="thread__row">' +
          '<textarea id="replyBox" placeholder="Type a manual reply…" aria-label="Manual reply"></textarea>' +
          '<button class="btn btn--primary" data-act="send-reply">' + ICONS.send + "</button>" +
        "</div>" +
        '<p class="field__hint">Manual replies are queued locally only. Sending through WhatsApp requires the Cloud API integration to be verified.</p>' +
      "</div>";
  }

  function filteredConvs() {
    const q = rt.filters.q.trim().toLowerCase();
    return (store.data.conversations || []).filter((c) => {
      const last = (c.messages || [])[c.messages.length - 1] || {};
      if (q && !(c.id.toLowerCase().includes(q) || (c.messages || []).some((m) => (m.text || "").toLowerCase().includes(q)))) return false;
      if (rt.filters.lang !== "all" && last.language !== rt.filters.lang) return false;
      if (rt.filters.intent !== "all" && last.intent !== rt.filters.intent) return false;
      if (rt.filters.status && rt.filters.status !== "all" && (c.status || "open") !== rt.filters.status) return false;
      return true;
    });
  }

  /* ---------------- conversations ---------------- */
  function viewConversations() {
    const convs = store.data.conversations || [];
    return '<section class="card card--pad">' +
        '<div class="card__head" style="flex-wrap:wrap">' +
          '<div><p class="card__title">Conversation memory</p><p class="card__sub">Customer history pulled from <span class="mono">GET /history/{user_id}</span></p></div>' +
          '<button class="btn btn--ghost btn--sm" data-act="load-customer">' + ICONS.search + " Load customer history</button>" +
        "</div>" +
        (convs.length
          ? '<div class="table-wrap"><table><thead><tr>' +
              "<th>Customer</th><th>Messages</th><th>Last intent</th><th>Language</th><th>Last activity</th><th>Status</th><th></th>" +
            "</tr></thead><tbody>" +
            convs.map((c) => {
              const last = (c.messages || [])[c.messages.length - 1] || {};
              return "<tr>" +
                "<td><b class=\"mono\">" + esc(c.id) + "</b></td>" +
                "<td>" + (c.messages || []).length + "</td>" +
                "<td>" + (last.intent ? '<span class="chip chip--violet">' + esc(last.intent) + "</span>" : "—") + "</td>" +
                "<td>" + (last.language ? esc(last.language) : "—") + "</td>" +
                "<td class=\"mono\">" + esc(fmtTime(c.updatedAt || last.ts)) + "</td>" +
                "<td>" + (c.status === "resolved" ? '<span class="chip chip--green">resolved</span>' : '<span class="chip chip--amber">open</span>') + "</td>" +
                '<td><button class="btn btn--ghost btn--sm" data-open-conv="' + esc(c.id) + '">Inspect</button></td>' +
              "</tr>";
            }).join("") +
            "</tbody></table></div>"
          : emptyState("users", "No customer profiles yet", "Load a customer by their user_id to pull their conversation history from the ML service.", '<button class="btn btn--primary btn--sm" data-act="load-customer">Load customer</button>')) +
      "</section>" +
      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">How memory works</p><p class="card__sub">Frontend and backend stay separate</p></div></div>' +
        '<div class="grid grid--3">' +
          '<div class="note note--info">' + ICONS.plug + '<span>The Flask service keeps the real conversation store. This page only mirrors what you fetch, cached in your browser.</span></div>' +
          '<div class="note note--info">' + ICONS.shield + '<span>No customer data leaves this device except through your own API calls.</span></div>' +
          '<div class="note note--info">' + ICONS.spark + '<span>Clear the cache any time from Settings → Data.</span></div>' +
        "</div>" +
      "</section>";
  }

  /* ---------------- model ---------------- */
  const INTENTS = ["Greeting", "Goodbye", "Order Status", "Product Price", "Product Availability", "Business Hours", "Complaint", "Human Support", "Thanks"];
  const MODELS = ["Multinomial Naive Bayes", "Logistic Regression", "Linear SVM"];

  function viewModel() {
    const m = store.data.metrics;
    const rows = m && Array.isArray(m.models) ? m.models : [];
    const current = rows.find((r) => r.name === "Multinomial Naive Bayes") || null;
    const metricRow = (label, key) => {
      const v = current ? pct(current[key]) : null;
      return '<div class="metric">' +
        '<div class="metric__row"><span class="metric__label">' + label + "</span>" +
        '<span class="metric__value' + (v ? "" : " is-empty") + '">' + (v || "not entered") + "</span></div>" +
        '<div class="bar"><i style="width:' + (v ? clamp(parseFloat(v), 0, 100) : 0) + '%"></i></div>' +
      "</div>";
    };

    return '<section class="grid model-hero">' +
        '<div class="card card--pad model-card">' +
          '<span class="chip chip--cyan">' + ICONS.spark + " Active model</span>" +
          '<p class="model-name">Multinomial Naive Bayes</p>' +
          '<p style="font-size:.8rem;color:var(--muted);margin-top:.2rem">TF-IDF vectorizer · multilingual intent classification</p>' +
          '<div class="kv">' +
            '<div><span>Vectorizer</span><b>TF-IDF</b></div>' +
            '<div><span>Task</span><b>Intent classification</b></div>' +
            '<div><span>Languages</span><b>' + store.data.settings.languages.length + " supported</b></div>" +
            '<div><span>Intents</span><b>' + INTENTS.length + " classes</b></div>" +
          "</div>" +
          '<div class="intent-grid" style="margin-top:1rem">' +
            store.data.settings.languages.map((l) => '<span class="intent">' + esc(l) + "</span>").join("") +
          "</div>" +
        "</div>" +
        '<div class="card card--pad">' +
          '<div class="card__head"><div><p class="card__title">Evaluation</p><p class="card__sub">' +
            (m ? "Entered " + esc(fmtTime(m.updatedAt)) : "No results recorded") + "</p></div></div>" +
          '<div style="display:grid;gap:.8rem">' +
            metricRow("Accuracy", "accuracy") + metricRow("Precision", "precision") +
            metricRow("Recall", "recall") + metricRow("F1 Score", "f1") +
          "</div>" +
          '<button class="btn btn--ghost btn--sm" style="margin-top:1rem;width:100%" data-act="open-metrics">' + ICONS.upload + " Enter / import results</button>" +
        "</div>" +
      "</section>" +

      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Model comparison</p><p class="card__sub">Only your real evaluation numbers are plotted</p></div>' +
          '<span class="chip">' + (rows.length ? rows.length + " models" : "no data") + "</span></div>" +
        '<div class="chart-wrap" style="height:260px"><canvas id="chart-models" aria-label="Model comparison chart"></canvas></div>' +
        (rows.length ? "" : '<div class="chart-empty">No evaluation results yet. Use “Enter / import results” to add accuracy, precision, recall and F1 for each model.</div>') +
      "</section>" +

      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Supported intents</p><p class="card__sub">Classes the model is trained on</p></div></div>' +
        '<div class="intent-grid">' + INTENTS.map((i) => '<span class="intent">' + esc(i) + "</span>").join("") + "</div>" +
      "</section>" +

      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Try the model</p><p class="card__sub">Calls <span class="mono">POST /predict</span> — this is real ML output</p></div></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="p-user">user_id</label><input id="p-user" value="user_001" placeholder="user_001"></div>' +
          '<div class="field"><label for="p-msg">Message</label><input id="p-msg" placeholder="Mera order kahan hai?"></div>' +
          '<div class="span-2"><button class="btn btn--primary" data-act="run-predict">' + ICONS.spark + " Classify message</button></div>" +
        "</div>" +
        '<div id="predictOut" style="margin-top:1rem"></div>' +
      "</section>";
  }

  /* ---------------- whatsapp ---------------- */
  function viewWhatsapp() {
    const w = store.data.whatsapp;
    const connected = !!w.connected && rt.connected;
    return '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">WhatsApp Cloud API</p><p class="card__sub">Connection is only reported when the backend verifies it</p></div></div>' +
        '<div class="wa-status">' +
          '<span class="wa-status__ico" data-state="' + (connected ? "on" : "off") + '">' + ICONS.plug + "</span>" +
          "<div><h4>" + (connected ? "Connected" : "Not connected") + "</h4>" +
          "<p>" + (connected ? "Cloud API verified · " + esc(w.phoneNumberId || "phone number ID set") : "Add your credentials, then run Test connection.") + "</p></div>" +
          '<div style="margin-left:auto;display:flex;gap:.4rem">' +
            '<button class="btn btn--ghost btn--sm" data-act="wa-test">Test connection</button>' +
            '<button class="btn btn--primary btn--sm" data-act="wa-save">Save</button>' +
          "</div>" +
        "</div>" +
        '<div class="form-grid" style="margin-top:1rem">' +
          '<div class="field"><label for="wa-phone">Phone Number ID</label><input id="wa-phone" value="' + esc(w.phoneNumberId) + '" placeholder="e.g. 123456789012345"></div>' +
          '<div class="field"><label for="wa-waba">WhatsApp Business Account ID</label><input id="wa-waba" value="' + esc(w.wabaId) + '" placeholder="e.g. 987654321098765"></div>' +
          '<div class="field"><label for="wa-hook">Webhook path</label><input id="wa-hook" value="' + esc(w.webhookPath) + '" placeholder="/webhook"></div>' +
          '<div class="field"><label>Access token</label><input value="stored server-side only" disabled></div>' +
          '<div class="span-2"><div class="note">' + ICONS.shield +
            "<span><b>Never paste your access token here.</b> This dashboard is static, so any token in it would be public. Keep the token in your Flask environment variables and let the backend call the Cloud API.</span></div></div>" +
        "</div>" +
      "</section>" +
      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Webhook configuration</p><p class="card__sub">Point Meta to your Flask endpoint</p></div></div>' +
        '<p class="code">' + esc(api.base + (w.webhookPath || "/webhook")) + "</p>" +
        '<div class="grid grid--3" style="margin-top:1rem">' +
          '<div class="note note--info">' + ICONS.plug + "<span>Verify token must match the one in your Flask <span class=\"mono\">.env</span> — do not store it in the browser.</span></div>" +
          '<div class="note note--info">' + ICONS.shield + "<span>Meta sends a GET for verification, then POSTs every message to this path.</span></div>" +
          '<div class="note note--info">' + ICONS.spark + "<span>Incoming messages should run through <span class=\"mono\">/predict</span> before replying.</span></div>" +
        "</div>" +
      "</section>" +
      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Service endpoints</p><p class="card__sub">Base URL: <span class="mono">' + esc(api.base) + "</span></p></div>" +
          '<button class="btn btn--ghost btn--sm" data-act="open-api">Change base URL</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Method</th><th>Path</th><th>Purpose</th></tr></thead><tbody>' +
          "<tr><td><span class=\"chip chip--cyan\">GET</span></td><td class=\"mono\">/health</td><td>Service status</td></tr>" +
          "<tr><td><span class=\"chip chip--violet\">POST</span></td><td class=\"mono\">/predict</td><td>Intent + language + confidence</td></tr>" +
          "<tr><td><span class=\"chip chip--cyan\">GET</span></td><td class=\"mono\">/history/{user_id}</td><td>Customer conversation history</td></tr>" +
        "</tbody></table></div>" +
      "</section>";
  }

  /* ---------------- analytics ---------------- */
  function viewAnalytics() {
    const series = dailySeries(30);
    const intents = intentCounts();
    const langs = langCounts();
    const msgs = allMessages();
    const auto = msgs.filter((m) => m.role === "bot").length;
    const human = msgs.filter((m) => m.action === "human_support" || m.intent === "Human Support").length;
    const confs = msgs.map((m) => m.confidence).filter((n) => typeof n === "number");
    const buckets = [0, 0, 0, 0, 0];
    confs.forEach((c) => { const v = c <= 1 ? c * 100 : c; buckets[clamp(Math.floor(v / 20), 0, 4)]++; });
    const hasData = msgs.length > 0;

    return '<section class="grid grid--2">' +
        '<div class="card card--pad"><div class="card__head"><div><p class="card__title">Messages per day</p><p class="card__sub">Last 30 days</p></div></div>' +
          '<div class="chart-wrap"><canvas id="chart-msgs" aria-label="Messages per day"></canvas></div>' +
          (hasData ? "" : '<div class="chart-empty">No message history cached yet.</div>') + "</div>" +
        '<div class="card card--pad"><div class="card__head"><div><p class="card__title">Automated vs human</p><p class="card__sub">Reply handling split</p></div></div>' +
          '<div class="chart-wrap"><canvas id="chart-split" aria-label="Automated vs human responses"></canvas></div>' +
          (hasData ? "" : '<div class="chart-empty">No reply data yet.</div>') + "</div>" +
      "</section>" +
      '<section class="grid grid--2">' +
        '<div class="card card--pad"><div class="card__head"><div><p class="card__title">Most common intents</p><p class="card__sub">Ranked by volume</p></div></div>' +
          '<div class="chart-wrap"><canvas id="chart-intents" aria-label="Intent ranking"></canvas></div>' +
          (Object.keys(intents).length ? "" : '<div class="chart-empty">No intents recorded yet.</div>') + "</div>" +
        '<div class="card card--pad"><div class="card__head"><div><p class="card__title">Language usage</p><p class="card__sub">English · Urdu · Roman Urdu</p></div></div>' +
          '<div class="chart-wrap"><canvas id="chart-langs" aria-label="Language usage"></canvas></div>' +
          (Object.keys(langs).length ? "" : '<div class="chart-empty">No language data yet.</div>') + "</div>" +
      "</section>" +
      '<section class="card card--pad"><div class="card__head"><div><p class="card__title">Confidence distribution</p><p class="card__sub">How certain the model is, bucketed by 20%</p></div>' +
        '<span class="chip">' + (confs.length ? confs.length + " predictions" : "no predictions") + "</span></div>" +
        '<div class="chart-wrap" style="height:220px"><canvas id="chart-conf" aria-label="Confidence distribution"></canvas></div>' +
        (confs.length ? "" : '<div class="chart-empty">Run a prediction or sync a conversation to see confidence spread.</div>') + "</section>" +
      '<section class="card card--pad"><div class="card__head"><div><p class="card__title">Totals</p><p class="card__sub">From the local cache only</p></div></div>' +
        '<div class="grid grid--3">' +
          '<div class="kv" style="grid-template-columns:1fr"><div><span>Messages</span><b>' + (hasData ? msgs.length : "—") + "</b></div></div>" +
          '<div class="kv" style="grid-template-columns:1fr"><div><span>Automated</span><b>' + (hasData ? auto : "—") + "</b></div></div>" +
          '<div class="kv" style="grid-template-columns:1fr"><div><span>Handovers</span><b>' + (hasData ? human : "—") + "</b></div></div>" +
        "</div>" +
      "</section>";
  }

  /* ---------------- settings ---------------- */
  function viewSettings() {
    const s = store.data.settings;
    return '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Bot profile</p><p class="card__sub">Shown across the dashboard</p></div></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="s-name">Bot name</label><input id="s-name" value="' + esc(s.botName) + '"></div>' +
          '<div class="field"><label for="s-tag">Tagline</label><input id="s-tag" value="' + esc(s.tagline) + '"></div>' +
          '<div class="field"><label for="s-admin">Admin name</label><input id="s-admin" value="' + esc(s.adminName) + '"></div>' +
          '<div class="field"><label for="s-email">Admin email</label><input id="s-email" type="email" value="' + esc(s.adminEmail) + '"></div>' +
        "</div>" +
      "</section>" +
      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Reply behaviour</p><p class="card__sub">Applied by the backend when it answers</p></div></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="s-threshold">Confidence threshold</label>' +
            '<input id="s-threshold" type="number" min="0" max="1" step="0.05" value="' + esc(s.confidenceThreshold) + '">' +
            '<span class="field__hint">Below this, the bot should hand over to a human instead of guessing.</span></div>' +
          '<div class="field"><label for="s-timeout">Session timeout (minutes)</label><input id="s-timeout" type="number" min="1" max="240" value="' + esc(s.sessionTimeout) + '"></div>' +
          '<div class="field"><label>Automatic replies</label><select id="s-auto"><option value="1"' + (s.autoReply ? " selected" : "") + ">Enabled</option><option value=\"0\"" + (s.autoReply ? "" : " selected") + ">Disabled</option></select></div>" +
          '<div class="field"><label>Human handover</label><select id="s-handover"><option value="1"' + (s.handoverEnabled ? " selected" : "") + ">Enabled</option><option value=\"0\"" + (s.handoverEnabled ? "" : " selected") + ">Disabled</option></select></div>" +
          '<div class="field span-2"><label for="s-handover-msg">Handover message</label><textarea id="s-handover-msg" rows="2">' + esc(s.handoverMessage) + "</textarea></div>" +
        "</div>" +
        '<div style="display:flex;gap:.5rem;margin-top:1rem;flex-wrap:wrap">' +
          '<button class="btn btn--primary" data-act="save-settings">Save settings</button>' +
          '<button class="btn btn--ghost" data-act="open-api">API base URL</button>' +
        "</div>" +
      "</section>" +
      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Security</p><p class="card__sub">What this frontend can and cannot protect</p></div></div>' +
        '<div class="note">' + ICONS.shield + "<span><b>Static dashboard, no secrets.</b> This build ships without a login gate because a client-side password is not real security. Put admin auth on the Flask side (session cookie or JWT) and host the dashboard behind it before going live.</span></div>" +
        '<div class="note note--info" style="margin-top:.7rem">' + ICONS.plug + "<span>Recommended: serve this dashboard from the same origin as the API, enable CORS only for that origin, and keep the WhatsApp token server-side.</span></div>" +
      "</section>" +
      '<section class="card card--pad">' +
        '<div class="card__head"><div><p class="card__title">Data</p><p class="card__sub">Local cache in this browser</p></div></div>' +
        '<div style="display:flex;gap:.5rem;flex-wrap:wrap">' +
          '<button class="btn btn--ghost" data-act="export-data">' + ICONS.upload + " Export JSON</button>" +
          '<button class="btn btn--danger" data-act="clear-data">Clear local cache</button>' +
        "</div>" +
        '<p class="field__hint" style="margin-top:.6rem">Clearing removes cached conversations and entered metrics from this browser. It does not touch the Flask service.</p>' +
      "</section>";
  }

  /* ============================================================
     ROUTER + RENDER
     ============================================================ */
  const ROUTES = {
    dashboard: { title: "Dashboard", crumb: "Overview / Dashboard", view: viewDashboard, after: afterDashboard },
    inbox: { title: "Live Inbox", crumb: "Conversations / Inbox", view: viewInbox, after: afterInbox },
    conversations: { title: "Conversations", crumb: "Conversations / Memory", view: viewConversations, after: null },
    model: { title: "AI Model", crumb: "Intelligence / Model", view: viewModel, after: afterModel },
    analytics: { title: "Analytics", crumb: "Intelligence / Analytics", view: viewAnalytics, after: afterAnalytics },
    whatsapp: { title: "WhatsApp", crumb: "Configuration / WhatsApp", view: viewWhatsapp, after: null },
    settings: { title: "Settings", crumb: "Configuration / Settings", view: viewSettings, after: null }
  };

  let currentRoute = "dashboard";

  function routeFromHash() {
    const h = (location.hash || "").replace(/^#\/?/, "").split("?")[0];
    return ROUTES[h] ? h : "dashboard";
  }

  function render() {
    const key = routeFromHash();
    currentRoute = key;
    const route = ROUTES[key];
    const host = $("#main");
    if (!host) return;

    host.innerHTML = route.view();
    host.classList.remove("is-entering");
    void host.offsetWidth;
    host.classList.add("is-entering");

    $("#pageTitle").textContent = route.title;
    $("#crumb").textContent = route.crumb;
    $$(".nav__link").forEach((a) => a.classList.toggle("is-active", a.dataset.route === key));

    if (route.after) route.after();
    bindViewEvents();
    closeSide();
  }

  function navigate(key) {
    if (location.hash === "#/" + key) render();
    else location.hash = "#/" + key;
  }

  /* ---------------- per-view chart setup ---------------- */
  function afterDashboard() {
    const series = dailySeries(14);
    const ctxCanvas = document.getElementById("chart-daily");
    if (ctxCanvas && typeof Chart !== "undefined") {
      const cfg = chartTheme();
      mountChart("chart-daily", {
        type: "line",
        data: {
          labels: series.labels,
          datasets: [{
            data: series.values,
            borderColor: "#22d3ee",
            borderWidth: 2,
            tension: 0.4,
            fill: true,
            pointRadius: 0,
            pointHoverRadius: 4,
            backgroundColor: (c) => gradient(c.chart.ctx, c.chart.chartArea, "rgba(34,211,238,.35)", "rgba(34,211,238,0)")
          }]
        },
        options: Object.assign({}, cfg, {
          plugins: Object.assign({}, cfg.plugins, { tooltip: Object.assign({}, cfg.plugins.tooltip, { callbacks: { label: (i) => i.parsed.y + " messages" } }) })
        })
      });
    }

    const langs = langCounts();
    const keys = Object.keys(langs);
    if (keys.length) {
      mountChart("chart-lang", {
        type: "doughnut",
        data: {
          labels: keys,
          datasets: [{ data: keys.map((k) => langs[k]), backgroundColor: ["#8b5cf6", "#22d3ee", "#a78bfa", "#67e8f9"], borderColor: "rgba(6,7,12,.9)", borderWidth: 2 }]
        },
        options: { responsive: true, maintainAspectRatio: false, cutout: "62%", plugins: { legend: { position: "bottom", labels: { color: "#a9b2c9", font: CHART_FONT, boxWidth: 8, boxHeight: 8, usePointStyle: true } } } }
      });
    }
  }

  function afterInbox() {
    const body = document.getElementById("threadBody");
    if (body) body.scrollTop = body.scrollHeight;
    const q = $("#f-q");
    if (q) q.addEventListener("input", () => { rt.filters.q = q.value; render(); });
    const lang = $("#f-lang");
    if (lang) lang.addEventListener("change", () => { rt.filters.lang = lang.value; render(); });
    const intent = $("#f-intent");
    if (intent) intent.addEventListener("change", () => { rt.filters.intent = intent.value; render(); });
    const status = $("#f-status");
    if (status) status.addEventListener("change", () => { rt.filters.status = status.value; render(); });
  }

  function afterModel() {
    const rows = (store.data.metrics && store.data.metrics.models) || [];
    const labels = MODELS;
    const pick = (name, key) => {
      const r = rows.find((x) => x.name === name);
      if (!r || typeof r[key] !== "number") return 0;
      return r[key] <= 1 ? r[key] * 100 : r[key];
    };
    mountChart("chart-models", {
      type: "bar",
      data: {
        labels,
        datasets: [
          { label: "Accuracy", data: labels.map((n) => pick(n, "accuracy")), backgroundColor: "rgba(139,92,246,.85)", borderRadius: 6, maxBarThickness: 34 },
          { label: "F1 Score", data: labels.map((n) => pick(n, "f1")), backgroundColor: "rgba(34,211,238,.85)", borderRadius: 6, maxBarThickness: 34 }
        ]
      },
      options: Object.assign({}, chartTheme(), {
        scales: { x: { grid: { display: false }, ticks: { color: "#6f7891", font: CHART_FONT } }, y: { beginAtZero: true, max: 100, grid: { color: "rgba(226,232,255,.05)" }, ticks: { color: "#6f7891", font: CHART_FONT, callback: (v) => v + "%" } } },
        plugins: { legend: { display: true, position: "bottom", labels: { color: "#a9b2c9", font: CHART_FONT, boxWidth: 8, boxHeight: 8, usePointStyle: true } }, tooltip: chartTheme().plugins.tooltip }
      })
    });
  }

  function afterAnalytics() {
    const series = dailySeries(30);
    mountChart("chart-msgs", {
      type: "bar",
      data: { labels: series.labels, datasets: [{ data: series.values, backgroundColor: "rgba(139,92,246,.75)", borderRadius: 5, maxBarThickness: 18 }] },
      options: chartTheme()
    });

    const msgs = allMessages();
    const auto = msgs.filter((m) => m.role === "bot").length;
    const human = msgs.filter((m) => m.action === "human_support" || m.intent === "Human Support").length;
    mountChart("chart-split", {
      type: "doughnut",
      data: { labels: ["Automated", "Human handover"], datasets: [{ data: [auto, human], backgroundColor: ["#8b5cf6", "#22d3ee"], borderColor: "rgba(6,7,12,.9)", borderWidth: 2 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: "64%", plugins: { legend: { position: "bottom", labels: { color: "#a9b2c9", font: CHART_FONT, boxWidth: 8, boxHeight: 8, usePointStyle: true } } } }
    });

    const intents = intentCounts();
    const ik = Object.keys(intents).sort((a, b) => intents[b] - intents[a]).slice(0, 8);
    mountChart("chart-intents", {
      type: "bar",
      data: { labels: ik, datasets: [{ data: ik.map((k) => intents[k]), backgroundColor: "rgba(34,211,238,.8)", borderRadius: 5, maxBarThickness: 20 }] },
      options: Object.assign({}, chartTheme(), { indexAxis: "y", scales: { x: { beginAtZero: true, grid: { color: "rgba(226,232,255,.05)" }, ticks: { color: "#6f7891", font: CHART_FONT, precision: 0 } }, y: { grid: { display: false }, ticks: { color: "#6f7891", font: CHART_FONT } } } })
    });

    const langs = langCounts();
    const lk = Object.keys(langs);
    mountChart("chart-langs", {
      type: "polarArea",
      data: { labels: lk, datasets: [{ data: lk.map((k) => langs[k]), backgroundColor: ["rgba(139,92,246,.7)", "rgba(34,211,238,.7)", "rgba(167,139,250,.7)", "rgba(103,232,249,.7)"], borderColor: "rgba(6,7,12,.6)" }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom", labels: { color: "#a9b2c9", font: CHART_FONT, boxWidth: 8, boxHeight: 8, usePointStyle: true } } }, scales: { r: { grid: { color: "rgba(226,232,255,.08)" }, ticks: { display: false }, angleLines: { color: "rgba(226,232,255,.08)" } } } }
    });

    const confs = msgs.map((m) => m.confidence).filter((n) => typeof n === "number");
    const buckets = [0, 0, 0, 0, 0];
    confs.forEach((c) => { const v = c <= 1 ? c * 100 : c; buckets[clamp(Math.floor(v / 20), 0, 4)]++; });
    mountChart("chart-conf", {
      type: "bar",
      data: { labels: ["0–20%", "20–40%", "40–60%", "60–80%", "80–100%"], datasets: [{ data: buckets, backgroundColor: ["rgba(251,113,133,.7)", "rgba(251,191,36,.7)", "rgba(167,139,250,.7)", "rgba(139,92,246,.85)", "rgba(34,211,238,.85)"], borderRadius: 6, maxBarThickness: 40 }] },
      options: chartTheme()
    });
  }

  /* ============================================================
     EVENTS
     ============================================================ */
  function bindViewEvents() {
    $$("[data-act]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const act = btn.dataset.act;
        if (act === "goto-inbox") navigate("inbox");
        if (act === "try-predict") { navigate("model"); setTimeout(() => { const el = $("#p-msg"); if (el) el.focus(); }, 120); }
        if (act === "open-api") openApiDialog();
        if (act === "open-metrics") openMetricsDialog();
        if (act === "run-predict") runPredict();
        if (act === "load-customer") loadCustomer();
        if (act === "send-reply") sendManualReply();
        if (act === "resolve-conv") resolveConversation();
        if (act === "refresh-conv") syncConversation();
        if (act === "wa-save") saveWhatsapp();
        if (act === "wa-test") testWhatsapp();
        if (act === "save-settings") saveSettings();
        if (act === "export-data") exportData();
        if (act === "clear-data") clearData();
      });
    });

    $$("[data-open-conv]").forEach((el) => {
      el.addEventListener("click", () => {
        rt.activeConv = el.dataset.openConv;
        if (currentRoute !== "inbox") navigate("inbox");
        else render();
      });
    });

    const reply = $("#replyBox");
    if (reply) {
      reply.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendManualReply(); }
      });
    }
  }

  /* ---------------- actions ---------------- */
  async function runPredict() {
    const user = ($("#p-user") || {}).value || "user_001";
    const msg = ($("#p-msg") || {}).value || "";
    const out = $("#predictOut");
    if (!msg.trim()) { toast("Type a message first.", "err"); return; }
    if (out) out.innerHTML = '<p class="field__hint">Calling ' + esc(api.base) + "/predict…</p>";
    try {
      const res = await api.predict(user.trim(), msg.trim());
      const intent = res.intent || "—";
      const lang = res.language || "—";
      const conf = typeof res.confidence === "number" ? res.confidence : null;
      const action = res.action || "—";
      const reply = res.response || "(no response field)";
      if (out) {
        out.innerHTML = '<div class="card" style="background:rgba(34,211,238,.06)">' +
          '<div class="card__head"><div><p class="card__title">Model output</p><p class="card__sub mono">' + esc(user) + "</p></div>" +
          '<span class="chip chip--cyan">live</span></div>' +
          '<div class="kv">' +
            "<div><span>Intent</span><b>" + esc(intent) + "</b></div>" +
            "<div><span>Language</span><b>" + esc(lang) + "</b></div>" +
            "<div><span>Confidence</span><b>" + (conf !== null ? pct(conf) : "—") + "</b></div>" +
            "<div><span>Action</span><b>" + esc(action) + "</b></div>" +
          "</div>" +
          '<div class="bubble bubble--out" style="margin-top:.9rem;max-width:100%">' + esc(reply) + "</div>" +
        "</div>";
      }
      upsertFromPrediction(user.trim(), msg.trim(), res);
      toast("Prediction received · " + intent, "ok");
    } catch (err) {
      if (out) out.innerHTML = '<div class="note">' + ICONS.plug + "<span>" + esc(err.message) + "</span></div>";
      toast(err.message, "err");
    }
  }

  function upsertFromPrediction(userId, message, res) {
    const convs = store.data.conversations || (store.data.conversations = []);
    let conv = convs.find((c) => c.id === userId);
    if (!conv) { conv = { id: userId, messages: [], status: "open", updatedAt: nowISO() }; convs.unshift(conv); }
    const ts = nowISO();
    conv.messages.push({ role: "user", text: message, ts, language: res.language, intent: res.intent, confidence: res.confidence });
    if (res.response) conv.messages.push({ role: "bot", text: res.response, ts, intent: res.intent, confidence: res.confidence, language: res.language, action: res.action });
    conv.updatedAt = ts;
    store.save();
    rt.activeConv = userId;
  }

  async function loadCustomer() {
    const id = prompt("Customer user_id (from your Flask service):", rt.activeConv || "user_001");
    if (!id) return;
    try {
      const data = await api.history(id.trim());
      const list = Array.isArray(data) ? data : (data && (data.history || data.messages)) || [];
      const convs = store.data.conversations || (store.data.conversations = []);
      let conv = convs.find((c) => c.id === id.trim());
      if (!conv) { conv = { id: id.trim(), messages: [], status: "open", updatedAt: nowISO() }; convs.unshift(conv); }
      conv.messages = list.map((m) => ({
        role: m.role === "bot" || m.sender === "bot" ? "bot" : "user",
        text: m.message || m.text || m.response || "",
        ts: m.timestamp || m.ts || nowISO(),
        intent: m.intent || null,
        language: m.language || null,
        confidence: typeof m.confidence === "number" ? m.confidence : null,
        action: m.action || null
      })).filter((m) => m.text);
      conv.updatedAt = nowISO();
      store.save();
      rt.activeConv = id.trim();
      toast("Loaded " + conv.messages.length + " messages for " + id.trim(), "ok");
      render();
    } catch (err) {
      toast(err.message, "err");
    }
  }

  async function syncConversation() {
    if (!rt.activeConv) return;
    try {
      const data = await api.history(rt.activeConv);
      const list = Array.isArray(data) ? data : (data && (data.history || data.messages)) || [];
      const conv = (store.data.conversations || []).find((c) => c.id === rt.activeConv);
      if (conv) {
        conv.messages = list.map((m) => ({
          role: m.role === "bot" || m.sender === "bot" ? "bot" : "user",
          text: m.message || m.text || m.response || "",
          ts: m.timestamp || m.ts || nowISO(),
          intent: m.intent || null, language: m.language || null,
          confidence: typeof m.confidence === "number" ? m.confidence : null, action: m.action || null
        })).filter((m) => m.text);
        conv.updatedAt = nowISO();
        store.save();
      }
      toast("Conversation synced.", "ok");
      render();
    } catch (err) { toast(err.message, "err"); }
  }

  function sendManualReply() {
    const box = $("#replyBox");
    if (!box || !rt.activeConv) return;
    const text = box.value.trim();
    if (!text) return;
    const conv = (store.data.conversations || []).find((c) => c.id === rt.activeConv);
    if (!conv) return;
    conv.messages.push({ role: "bot", text, ts: nowISO(), action: "manual_reply" });
    conv.updatedAt = nowISO();
    store.save();
    box.value = "";
    toast("Reply saved locally. Connect WhatsApp to deliver it.", "ok");
    render();
  }

  function resolveConversation() {
    const conv = (store.data.conversations || []).find((c) => c.id === rt.activeConv);
    if (!conv) return;
    conv.status = conv.status === "resolved" ? "open" : "resolved";
    store.save();
    toast("Marked " + conv.status + ".", "ok");
    render();
  }

  function saveWhatsapp() {
    const w = store.data.whatsapp;
    w.phoneNumberId = ($("#wa-phone") || {}).value || "";
    w.wabaId = ($("#wa-waba") || {}).value || "";
    w.webhookPath = ($("#wa-hook") || {}).value || "/webhook";
    w.lastCheck = nowISO();
    store.save();
    toast("WhatsApp settings saved locally.", "ok");
  }

  async function testWhatsapp() {
    if (!store.data.whatsapp.phoneNumberId) { toast("Add the Phone Number ID first.", "err"); return; }
    await checkConnection(true);
    if (rt.connected) {
      store.data.whatsapp.connected = true;
      store.data.whatsapp.lastCheck = nowISO();
      store.save();
      toast("Backend reachable. WhatsApp delivery still depends on your server-side token.", "ok");
    } else {
      store.data.whatsapp.connected = false;
      store.save();
      toast("Backend not reachable — cannot verify WhatsApp.", "err");
    }
    render();
  }

  function saveSettings() {
    const s = store.data.settings;
    s.botName = ($("#s-name") || {}).value || s.botName;
    s.tagline = ($("#s-tag") || {}).value || s.tagline;
    s.adminName = ($("#s-admin") || {}).value || s.adminName;
    s.adminEmail = ($("#s-email") || {}).value || s.adminEmail;
    const th = parseFloat(($("#s-threshold") || {}).value);
    if (!isNaN(th)) s.confidenceThreshold = clamp(th, 0, 1);
    const to = parseInt(($("#s-timeout") || {}).value, 10);
    if (!isNaN(to)) s.sessionTimeout = clamp(to, 1, 240);
    s.autoReply = ($("#s-auto") || {}).value === "1";
    s.handoverEnabled = ($("#s-handover") || {}).value === "1";
    s.handoverMessage = ($("#s-handover-msg") || {}).value || s.handoverMessage;
    store.save();
    applyIdentity();
    toast("Settings saved.", "ok");
    render();
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(store.data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "hemix-ai-export-" + new Date().toISOString().slice(0, 10) + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Export downloaded.", "ok");
  }

  function clearData() {
    if (!confirm("Clear cached conversations and metrics from this browser?")) return;
    store.reset();
    store.save();
    rt.activeConv = null;
    applyIdentity();
    toast("Local cache cleared.", "ok");
    render();
  }

  /* ---------------- modal-style prompts (metrics + api) ---------------- */
  function modal(title, bodyHtml, onMount) {
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;inset:0;z-index:800;display:grid;place-items:center;padding:1rem;background:rgba(3,4,8,.72);backdrop-filter:blur(6px)";
    wrap.innerHTML = '<div class="card card--pad" style="width:min(560px,100%);max-height:88svh;overflow:auto">' +
      '<div class="card__head"><div><p class="card__title">' + esc(title) + "</p></div>" +
      '<button class="icon-btn" data-close aria-label="Close">✕</button></div>' + bodyHtml + "</div>";
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.closest("[data-close]")) close(); });
    document.addEventListener("keydown", function onEsc(e) {
      if (e.key === "Escape") { close(); document.removeEventListener("keydown", onEsc); }
    });
    if (onMount) onMount(wrap, close);
    return wrap;
  }

  function openApiDialog() {
    modal("API base URL",
      '<p class="field__hint" style="margin-bottom:.7rem">Point this at your running Flask ML service. Use <span class="mono">http://127.0.0.1:5000</span> locally, or your deployed URL.</p>' +
      '<div class="field"><label for="api-input">Base URL</label><input id="api-input" value="' + esc(store.data.apiBase) + '"></div>' +
      '<div style="display:flex;gap:.5rem;margin-top:1rem"><button class="btn btn--primary" data-save>Save &amp; test</button>' +
      '<button class="btn btn--ghost" data-close>Cancel</button></div>',
      (wrap, close) => {
        wrap.querySelector("[data-save]").addEventListener("click", () => {
          const v = (wrap.querySelector("#api-input").value || "").trim();
          if (!/^https?:\/\//.test(v)) { toast("URL must start with http:// or https://", "err"); return; }
          store.data.apiBase = v.replace(/\/+$/, "");
          store.save();
          close();
          checkConnection();
        });
      });
  }

  function openMetricsDialog() {
    const m = store.data.metrics;
    const rows = m && Array.isArray(m.models) ? m.models : MODELS.map((n) => ({ name: n, accuracy: null, precision: null, recall: null, f1: null }));
    const rowHtml = rows.map((r, i) =>
      '<tr><td><b>' + esc(r.name) + '</b></td>' +
      ["accuracy", "precision", "recall", "f1"].map((k) =>
        '<td><input data-metric="' + k + '" data-row="' + i + '" type="number" min="0" max="1" step="0.001" value="' + (typeof r[k] === "number" ? r[k] : "") + '" placeholder="0.00" style="width:76px;padding:.3rem .4rem;border-radius:8px;border:1px solid var(--line-2);background:rgba(4,6,10,.6);font-size:.76rem"></td>'
      ).join("") + "</tr>").join("");

    modal("Model evaluation results",
      '<p class="field__hint" style="margin-bottom:.7rem">Enter the numbers your own <span class="mono">sklearn</span> run produced (0–1 or 0–100). Nothing is pre-filled or invented.</p>' +
      '<div class="table-wrap"><table style="min-width:0"><thead><tr><th>Model</th><th>Acc</th><th>Prec</th><th>Rec</th><th>F1</th></tr></thead><tbody>' + rowHtml + "</tbody></table></div>" +
      '<div class="field" style="margin-top:.9rem"><label for="m-json">Or import JSON</label>' +
        '<textarea id="m-json" rows="4" placeholder=\'[{"name":"Multinomial Naive Bayes","accuracy":0.0,"precision":0.0,"recall":0.0,"f1":0.0}]\'></textarea>' +
        '<span class="field__hint">Paste the output of your evaluation script to fill the table automatically.</span></div>' +
      '<div style="display:flex;gap:.5rem;margin-top:1rem;flex-wrap:wrap">' +
        '<button class="btn btn--primary" data-save>Save results</button>' +
        '<button class="btn btn--ghost" data-import>Import JSON</button>' +
        '<button class="btn btn--ghost" data-close>Cancel</button></div>',
      (wrap, close) => {
        wrap.querySelector("[data-import]").addEventListener("click", () => {
          try {
            const parsed = JSON.parse(wrap.querySelector("#m-json").value || "[]");
            const list = Array.isArray(parsed) ? parsed : [parsed];
            list.forEach((item, idx) => {
              $$("[data-row='" + idx + "']", wrap).forEach((inp) => {
                const key = inp.dataset.metric;
                if (typeof item[key] === "number") inp.value = item[key];
              });
            });
            toast("Imported " + list.length + " rows.", "ok");
          } catch (e) { toast("Invalid JSON.", "err"); }
        });
        wrap.querySelector("[data-save]").addEventListener("click", () => {
          const models = rows.map((r, i) => {
            const out = { name: r.name };
            ["accuracy", "precision", "recall", "f1"].forEach((k) => {
              const el = wrap.querySelector('[data-metric="' + k + '"][data-row="' + i + '"]');
              const v = el && el.value !== "" ? parseFloat(el.value) : null;
              out[k] = v === null || isNaN(v) ? null : v;
            });
            return out;
          });
          store.data.metrics = { models, updatedAt: nowISO() };
          store.save();
          close();
          toast("Evaluation results saved.", "ok");
          render();
        });
      });
  }

  /* ---------------- identity ---------------- */
  function applyIdentity() {
    const s = store.data.settings;
    const name = $("#adminName"), initials = $("#adminInitials");
    if (name) name.textContent = s.adminName || "Admin";
    if (initials) initials.textContent = (s.adminName || "HA").split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  }

  /* ---------------- sidebar ---------------- */
  function openSide() {
    const side = $("#side"), bd = $("#backdrop"), burger = $("#burger");
    if (!side) return;
    side.classList.add("is-open");
    if (bd) bd.hidden = false;
    if (burger) burger.setAttribute("aria-expanded", "true");
  }
  function closeSide() {
    const side = $("#side"), bd = $("#backdrop"), burger = $("#burger");
    if (side) side.classList.remove("is-open");
    if (bd) bd.hidden = true;
    if (burger) burger.setAttribute("aria-expanded", "false");
  }

  /* ---------------- boot ---------------- */
  function boot() {
    applyIdentity();

    window.addEventListener("hashchange", render);
    if (!location.hash) location.hash = "#/dashboard";

    const burger = $("#burger");
    if (burger) burger.addEventListener("click", () => {
      const side = $("#side");
      if (side && side.classList.contains("is-open")) closeSide(); else openSide();
    });
    const sideClose = $("#sideClose");
    if (sideClose) sideClose.addEventListener("click", closeSide);
    const bd = $("#backdrop");
    if (bd) bd.addEventListener("click", closeSide);

    const refresh = $("#refreshBtn");
    if (refresh) refresh.addEventListener("click", async () => {
      refresh.classList.add("is-spinning");
      await checkConnection(true);
      if (rt.activeConv) { try { await syncConversation(); } catch (e) { /* handled */ } }
      setTimeout(() => refresh.classList.remove("is-spinning"), 600);
      toast(rt.connected ? "Data refreshed." : "Backend offline — showing cached data.", rt.connected ? "ok" : "err");
    });

    const connBtn = $("#connBtn");
    if (connBtn) connBtn.addEventListener("click", () => openApiDialog());

    render();
    checkConnection(true);
    setInterval(() => checkConnection(true), 60000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
