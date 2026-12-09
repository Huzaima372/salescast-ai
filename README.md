# 🛒 SalesCast AI — Walmart Weekly Sales Forecasting (Task 7)

Interactive forecasting dashboard for Task 7: pick any of 45 Walmart stores and its
departments (or the whole company) and see weekly sales history, an honest **2012 backtest**
compared with the "same week last year" baseline, and a **forecast to July 2013**. A
**what-if** panel re-runs the model with different temperature, fuel price, CPI, unemployment
or holiday flag. Clean React UI with a **GitHub** button in the header, on the home page and
on the About page.

- **Frontend:** React + Vite → **Vercel**
- **Backend:** FastAPI + scikit-learn → **Render** (free plan friendly, ~220 MB RAM)
- **Model, backtest and forecast:** trained and included. **It works as soon as it's deployed.**

```
salescast-ai/
├── backend/
│   ├── app/main.py         /health, /api/meta, /api/series, /api/what-if, /api/model-info
│   ├── app/train.py        python -m app.train  (≈1.5 min)
│   ├── models/             sales_model.joblib, series.csv.gz, forecast_features.csv.gz, model_info.json
│   └── data/               put the Kaggle CSVs here only to retrain
├── frontend/               Forecast explorer (chart + what-if), Model and About pages
├── ml/original/            first notebook, script, README and report
└── render.yaml
```

## Results (backtest: model sees sales up to Dec 2011, predicts Jan–Oct 2012)

| Model | MAE | WMAE* | RMSE | R² |
|---|---|---|---|---|
| **Gradient boosting + last-year features (this app)** | **$1,608** | **$1,624** | **$3,424** | **0.976** |
| Baseline: same week last year | $1,786 | $1,792 | $3,803 | 0.971 |
| Boosting with the notebook's features | $2,343 | $2,365 | $4,354 | 0.961 |
| Baseline: store-department average | $2,681 | $2,721 | $5,355 | 0.942 |
| Linear regression (same time split) | $14,353 | $14,481 | $21,100 | 0.092 |
| *Original notebook: XGBoost (reported)* | *$2,703* | – | – | *0.955* |

\*WMAE is the Kaggle competition metric (holiday weeks count 5×). The model's error is
**10% lower than repeating last year** and **40% lower than the original XGBoost**. Note that
R² 0.94 comes just from predicting each department's average, so R² alone says little here.

### What was fixed from the first version

| First version | Now |
|---|---|
| Linear regression (R² 0.09) on a random split vs XGBoost (R² 0.95) on a time split: not comparable | Every model is evaluated on the same 2012 period |
| No baseline: R² 0.95 looked excellent | "Same week last year" alone gets R² 0.97 and beats that XGBoost; this model beats the baseline |
| Calendar columns (year, month, day) only | Last-year sales (±1 week, for shifting holidays), department level and seasonality, recent level |
| Squared-error loss, pulled by a few huge weeks | Absolute-error loss |
| No forecast beyond the data | `features.csv` runs to July 2013, so the app forecasts Nov 2012 – Jul 2013 |
| Suggested "lag features" as future work | Done, with no leakage (every feature uses only data before the forecast period) |

Not everything improves: in some departments repeating last year beats the model, and the
explorer says so for the selected store or department.

## Deploy

1. **GitHub:** `git init && git add . && git commit -m "SalesCast AI"`, then push to a new repository.
2. **Render:** <https://dashboard.render.com> → **New → Blueprint** → choose the repo → **Apply**.
   Check `https://salescast-api.onrender.com/health` → `"model_loaded": true`.
   (Manual: Root Directory `backend`, Build `pip install -r requirements.txt`, Start
   `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, env `PYTHON_VERSION=3.12.8`.)
3. **Vercel:** <https://vercel.com/new> → import the repo → **Root Directory `frontend`** →
   env `VITE_API_URL=https://salescast-api.onrender.com` and optionally `VITE_GITHUB_URL`
   (the GitHub buttons; default `https://github.com/Huzaima372`) → **Deploy**.
4. On Render set `ALLOWED_ORIGINS=https://your-app.vercel.app`.

> Keep `scikit-learn==1.9.1`, or retrain with `python -m app.train` after changing it.

## API

| Method | Path | Description |
|---|---|---|
| GET | `/api/meta` | stores (type, size, departments) and the history / backtest / forecast periods |
| GET | `/api/series?store=1&dept=1` | weekly actual, backtest, last-year baseline and forecast; omit `dept` for a whole store, omit both for the company |
| POST | `/api/what-if` | `{"store":1,"dept":1,"date":"2012-12-21","Temperature":40,"IsHoliday":true}` → forecast before/after |
| GET | `/api/model-info` | metrics, baselines, feature importance, errors by store type and holiday weeks |

## Run locally
```bash
cd backend && python -m venv venv && source venv/bin/activate && pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
cd frontend && cp .env.example .env && npm install && npm run dev
```

**Data:** Kaggle *Walmart Sales Forecast* (aslanahmedov), from the Walmart Recruiting
competition: 45 stores, Feb 2010 – Oct 2012. Educational project.
