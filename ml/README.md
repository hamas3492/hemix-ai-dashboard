# HEMIX AI — ML pack

Everything needed to produce the numbers the dashboard shows.

```bash
pip install -r requirements.txt
python train.py --data dataset_template.csv --out artifacts
```

Then in the dashboard: **AI Model → Import evaluation results** → paste `artifacts/metrics.json`.

## Files

| File | Purpose |
| --- | --- |
| `dataset_template.csv` | 108 starter rows, 9 intents × 3 languages. Replace with your real data |
| `train.py` | TF-IDF + 3 models, 80/20 split, 5-fold CV, confusion matrix, error export |
| `artifacts/metrics.json` | machine-readable results (dashboard import format) |
| `artifacts/report_nb.txt` | full classification report |
| `artifacts/confusion_matrix.png` | confusion matrix for the best model |
| `artifacts/errors.csv` | misclassified rows for your error analysis section |
| `REPORT.md` | report outline for the university submission |

## Baseline on the template data

| Model | Accuracy | Macro F1 | 5-fold CV F1 |
| --- | --- | --- | --- |
| Multinomial Naive Bayes | 0.591 | 0.628 | 0.428 |
| Logistic Regression | 0.591 | 0.617 | 0.439 |
| Linear SVM | 0.682 | 0.689 | 0.476 |

These numbers are low on purpose: only 4 examples per intent per language. That is the
honest baseline. Add 40-60 per intent per language and both accuracy and CV F1 climb
sharply — that improvement is your report's strongest section.
