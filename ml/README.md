# HEMIX AI — ML service

The actual bot brain: a Flask service that classifies intent and returns a reply.
The dashboard and the WhatsApp bridge are just clients of this service.

```
WhatsApp user
   ↓ message
whatsapp-bridge (Baileys)  ── or ──  WhatsApp Cloud API webhook
   ↓ POST /predict
app.py  →  TF-IDF + classifier  →  intent + language + confidence
   ↓ response
WhatsApp reply
```

## Run it

```bash
pip install -r requirements.txt

python build_dataset.py                      # creates dataset_v2.csv (270 rows)
python train.py --data dataset_v2.csv --out artifacts
python app.py                                # http://127.0.0.1:5000
```

Then, in two other terminals:

```bash
# dashboard
cd ../ && python -m http.server 8080          # open http://localhost:8080

# WhatsApp bridge
cd ../whatsapp-bridge && npm install && node bridge.js   # scan QR
```

## Endpoints

| Method | Path | Body / params | Returns |
| --- | --- | --- | --- |
| GET | `/health` | — | model name, intents, confidence floor |
| POST | `/predict` | `{user_id, message}` | intent, language, confidence, probability, action, response |
| GET | `/history/<user_id>` | — | stored messages for that customer |
| GET | `/webhook` | Meta verify params | hub challenge |
| POST | `/webhook` | Cloud API payload | classification of the incoming message |

## Confidence: two numbers, on purpose

Nine intents split probability thin, so the raw top probability of a **correct**
prediction is often only 0.20–0.35. The bot therefore decides with *relative confidence*:

```
relative = p1 / (p1 + p2)      # winner vs runner-up margin
```

`/predict` returns both `confidence` (relative, used for the threshold) and `probability`
(raw top probability, for the report). Anything below `CONFIDENCE_FLOOR` (default 0.55)
is handed to a human instead of guessing.

## Results on dataset_v2.csv (270 rows, 9 intents × 3 languages)

| Model | Accuracy | Macro F1 | 5-fold CV F1 |
| --- | --- | --- | --- |
| Multinomial Naive Bayes | 0.722 | 0.719 | 0.636 |
| Logistic Regression | 0.704 | 0.700 | 0.671 |
| Linear SVM (calibrated) | 0.685 | 0.674 | 0.653 |

Live examples from the running service:

| Message | Intent | Language | Confidence | Action |
| --- | --- | --- | --- | --- |
| Mera order kahan hai? | Order Status | Roman Urdu | 0.67 | auto reply |
| اس کی قیمت کیا ہے | Product Price | Urdu | 0.78 | auto reply |
| what are your timings | Business Hours | English | 0.75 | auto reply |
| i want to talk to a human | Human Support | English | 0.76 | handover |
| my order is damaged | Order Status ✗ (should be Complaint) | English | 0.50 | handover |

That last row is a real misclassification kept visible on purpose: the model gets it wrong,
the confidence drops, and the safety net catches it. It belongs in your report's error
analysis section.

## Files

| File | Purpose |
| --- | --- |
| `app.py` | Flask service (predict, history, webhook, SQLite) |
| `build_dataset.py` | generates `dataset_v2.csv` |
| `dataset_v2.csv` | 270 hand-written rows, 9 intents × 3 languages |
| `dataset_template.csv` | the small 108-row starter |
| `train.py` | trains 3 models, 80/20 split, 5-fold CV, confusion matrix, metrics.json |
| `artifacts/` | model.joblib, metrics.json, report_nb.txt, confusion_matrix.png, errors.csv |
| `REPORT.md` | university report outline |

## Environment variables

```
CONFIDENCE_FLOOR=0.55
WHATSAPP_VERIFY_TOKEN=your-meta-verify-token
CORS_ORIGINS=*
MODEL_PATH=artifacts/model.joblib
DB_PATH=hemix.db
```

No token ever lives in the frontend. The Cloud API access token stays in the Flask
environment and is only used server-side.
