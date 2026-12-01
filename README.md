# HEMIX AI

**Intelligence in Every Conversation** — control room for a multilingual WhatsApp chatbot.

Frontend for an existing Python ML service (Flask + Scikit-learn + TF-IDF + Multinomial Naive Bayes).
Static, dependency-free (Chart.js from CDN), no build step.

## Run

```bash
# 1. start your Flask service (expected on http://127.0.0.1:5000)
python app.py

# 2. serve this folder
python -m http.server 8080
# open http://localhost:8080
```

## API contract

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | service status |
| POST | `/predict` | `{ user_id, message }` → `{ intent, language, confidence, action, response }` |
| GET | `/history/{user_id}` | conversation history for a customer |

The base URL is editable in the UI (Settings → API base URL) and stored in `localStorage`.

## Honesty rules baked into the UI

- Dashboard stats stay `—` until real data exists; nothing is fabricated.
- Model metrics are empty until the admin enters or imports real evaluation results.
- WhatsApp is reported "not connected" until the backend verifies it.
- No access tokens in the frontend. Tokens belong in the Flask environment.
- Admin authentication must live on the server; a client-side password is not security.

## Structure

```
index.html   shell: sidebar, topbar, view host
style.css    design system (deep black, violet, electric cyan)
script.js    router, API client, views, charts, local cache
```

Data cached in the browser under `hemix.v1`; export or clear it from Settings → Data.
