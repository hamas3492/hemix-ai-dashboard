"""
HEMIX AI — model training and evaluation
=========================================
Trains the intent classifier used by the Flask service and writes every number
the dashboard's "AI Model" page can import. Nothing here is hardcoded: metrics
come from the data you pass in.

Usage
    python train.py                      # uses dataset_template.csv
    python train.py --data my_dataset.csv --out artifacts

Outputs (in --out):
    metrics.json           accuracy / precision / recall / F1 per model
    report_nb.txt          full classification report (Naive Bayes)
    confusion_matrix.png   confusion matrix for the best model
    errors.csv             misclassified rows for your error analysis
    model.joblib           fitted pipeline (vectorizer + classifier)
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.calibration import CalibratedClassifierCV
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, classification_report,
                             confusion_matrix, f1_score, precision_score,
                             recall_score)
from sklearn.model_selection import StratifiedKFold, cross_val_predict, train_test_split
from sklearn.naive_bayes import MultinomialNB
from sklearn.pipeline import Pipeline
from sklearn.svm import LinearSVC

RANDOM_STATE = 42


def load(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path)
    missing = {"text", "intent"} - set(df.columns)
    if missing:
        raise SystemExit(f"dataset is missing columns: {sorted(missing)}")
    df = df.dropna(subset=["text", "intent"]).drop_duplicates(subset=["text"])
    if len(df) < 30:
        raise SystemExit(f"only {len(df)} rows — add more examples before training")
    return df


def pipelines() -> dict[str, Pipeline]:
    vec = lambda: TfidfVectorizer(lowercase=True, ngram_range=(1, 2), sublinear_tf=True, min_df=1)
    return {
        "Multinomial Naive Bayes": Pipeline([("tfidf", vec()), ("clf", MultinomialNB())]),
        "Logistic Regression": Pipeline([("tfidf", vec()), ("clf", LogisticRegression(max_iter=1000))]),
        "Linear SVM": Pipeline([("tfidf", vec()), ("clf", CalibratedClassifierCV(LinearSVC(), cv=3))]),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="dataset_template.csv")
    ap.add_argument("--out", default="artifacts")
    ap.add_argument("--test-size", type=float, default=0.2)
    ap.add_argument("--folds", type=int, default=5)
    args = ap.parse_args()

    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    df = load(Path(args.data))
    X, y = df["text"].astype(str).values, df["intent"].values
    print(f"rows={len(df)}  intents={len(set(y))}  languages={df.get('language', pd.Series(['n/a'])).nunique()}")

    counts = pd.Series(y).value_counts()
    stratify = y if counts.min() >= 2 else None
    X_tr, X_te, y_tr, y_te = train_test_split(
        X, y, test_size=args.test_size, random_state=RANDOM_STATE, stratify=stratify)

    results, best = [], None
    for name, pipe in pipelines().items():
        pipe.fit(X_tr, y_tr)
        pred = pipe.predict(X_te)
        cv_pred = cross_val_predict(pipe, X, y, cv=StratifiedKFold(args.folds, shuffle=True,
                                 random_state=RANDOM_STATE)) if counts.min() >= args.folds else None
        row = {
            "model": name,
            "accuracy": round(float(accuracy_score(y_te, pred)), 4),
            "precision": round(float(precision_score(y_te, pred, average="macro", zero_division=0)), 4),
            "recall": round(float(recall_score(y_te, pred, average="macro", zero_division=0)), 4),
            "f1": round(float(f1_score(y_te, pred, average="macro", zero_division=0)), 4),
            "cv_f1": round(float(f1_score(y, cv_pred, average="macro", zero_division=0)), 4) if cv_pred is not None else None,
        }
        results.append(row)
        print(f"  {name:<26} acc={row['accuracy']:.3f}  f1={row['f1']:.3f}  cv_f1={row['cv_f1']}")
        if best is None or row["f1"] > best["f1"]:
            best = row

    best_name = best["model"]
    best_pipe = pipelines()[best_name]
    best_pipe.fit(X_tr, y_tr)
    pred = best_pipe.predict(X_te)

    (out / "report_nb.txt").write_text(
        f"best model: {best_name}\n\n" + classification_report(y_te, pred, zero_division=0), encoding="utf-8")

    labels = sorted(set(y))
    cm = confusion_matrix(y_te, pred, labels=labels)
    fig, ax = plt.subplots(figsize=(7, 6))
    im = ax.imshow(cm, cmap="Purples")
    ax.set_xticks(range(len(labels))); ax.set_xticklabels(labels, rotation=45, ha="right")
    ax.set_yticks(range(len(labels))); ax.set_yticklabels(labels)
    ax.set_xlabel("predicted"); ax.set_ylabel("actual"); ax.set_title(f"{best_name} — confusion matrix")
    for i in range(cm.shape[0]):
        for j in range(cm.shape[1]):
            ax.text(j, i, cm[i, j], ha="center", va="center", fontsize=9)
    fig.colorbar(im); fig.tight_layout(); fig.savefig(out / "confusion_matrix.png", dpi=150); plt.close(fig)

    wrong = pd.DataFrame({"text": X_te, "actual": y_te, "predicted": pred})
    wrong[wrong["actual"] != wrong["predicted"]].to_csv(out / "errors.csv", index=False)

    metrics = {
        "evaluated_at": pd.Timestamp.now("UTC").isoformat(),
        "dataset": str(args.data),
        "rows": int(len(df)),
        "intents": labels,
        "best_model": best_name,
        "split": {"test_size": args.test_size, "folds": args.folds, "random_state": RANDOM_STATE},
        "metrics": {best_name: {k: best[k] for k in ("accuracy", "precision", "recall", "f1")}},
        "comparison": results,
    }
    (out / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    joblib.dump(best_pipe, out / "model.joblib")
    print(f"\nwrote {out}/metrics.json, report_nb.txt, confusion_matrix.png, errors.csv, model.joblib")
    print("import metrics.json into HEMIX AI → AI Model → Import evaluation results")


if __name__ == "__main__":
    main()
