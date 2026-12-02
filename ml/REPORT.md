# HEMIX AI — project report outline

## 1. Problem statement
Small businesses in Pakistan answer the same nine questions all day, in three languages
(English, Urdu, Roman Urdu). Generic chatbots fail on Roman Urdu because it is neither
English nor standard Urdu script. Goal: classify intent and answer automatically, and hand
over to a human when the model is not sure.

## 2. Why this is a machine learning problem
Intent detection is text classification. Rules cannot cover the variation in phrasing
("mera order kahan hai" vs "delivery kab hogi"). A supervised classifier learns the mapping
from labelled examples.

## 3. Dataset
- Source: collected and written by hand, plus real WhatsApp chat exports (anonymised)
- Languages: English, Urdu (script), Roman Urdu
- Labels: 9 intents (greeting, goodbye, order status, product price, availability,
  business hours, complaint, human support, thanks)
- Size and class balance table: rows per intent per language
- Split: 80/20 stratified, fixed random seed 42

## 4. Preprocessing
Lowercasing, punctuation strip, whitespace normalisation. Roman Urdu normalisation
(phir/fir, kahan/kaha). Urdu script kept as-is; TF-IDF works on character and word n-grams
so no stemming needed.

## 5. Model
TF-IDF (1-2 grams, sublinear TF) → Multinomial Naive Bayes. Compared against Logistic
Regression and Linear SVM.

## 6. Evaluation
- Accuracy, macro precision, recall, F1 on the held-out 20%
- 5-fold stratified cross-validation F1 (more reliable than a single split)
- Confusion matrix, with commentary on which intents collide
- Error analysis: 5 misclassified examples and the reason for each

## 7. System architecture
Flask REST service (`/health`, `/predict`, `/history/{user_id}`) + SQLite for message
history + WhatsApp bridge + this dashboard. Diagram: user → WhatsApp → bridge → Flask →
TF-IDF + NB → response.

## 8. Deployment and safety
- Confidence threshold: below it, hand over to a human instead of guessing
- Secrets stay server-side; the dashboard never holds access tokens
- Admin authentication is enforced by the server, not the browser

## 9. Limitations
Class imbalance, small dataset, no handling of code-switching inside one sentence, no
sentiment, no context across turns.

## 10. Future work
Larger dataset, transformer baseline (mBERT / XLM-R) comparison, active learning loop from
human-handled chats, per-intent confidence calibration.

## 11. Conclusion
The system classifies nine intents across three languages, answers automatically when
confident and escalates when not. Numbers in section 6 are produced by `train.py` from the
actual dataset — never estimated by hand.
