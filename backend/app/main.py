"""SalesCast AI — FastAPI service: Walmart weekly sales history, 2012 backtest and forecast to mid-2013."""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("sales")
MODELS = Path(__file__).resolve().parents[1] / "models"
ORIGINS = [o.strip().rstrip("/") for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()]

app = FastAPI(title="SalesCast AI API", version="1.0.0", description="Walmart weekly sales forecasting (educational).")
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_origin_regex=os.getenv("ALLOWED_ORIGIN_REGEX") or None,
                   allow_credentials=False, allow_methods=["GET", "POST", "OPTIONS"], allow_headers=["*"])


class State:
    series: pd.DataFrame | None = None
    whatif: pd.DataFrame | None = None
    model = None
    info: dict = {}
    error: str | None = None


S = State()


@app.on_event("startup")
def startup() -> None:
    try:
        S.info = json.loads((MODELS / "model_info.json").read_text())
        S.series = pd.read_csv(MODELS / "series.csv.gz", dtype={"Store": "int16", "Dept": "int16", "IsHoliday": "int8"})
        S.whatif = pd.read_csv(MODELS / "forecast_features.csv.gz")
        S.model = joblib.load(MODELS / "sales_model.joblib")
        log.info("Loaded %d series rows", len(S.series))
    except FileNotFoundError:
        S.error = "Model files missing. Run `python -m app.train` in backend/."
    except Exception as exc:
        S.error = f"Could not load: {exc}"
        log.exception("startup failed")


def require_ready() -> None:
    if S.series is None:
        raise HTTPException(status_code=503, detail=S.error or "Data not loaded.")


def metrics(actual: np.ndarray, pred: np.ndarray) -> dict | None:
    ok = ~np.isnan(actual) & ~np.isnan(pred)
    if ok.sum() < 3:
        return None
    a, p = actual[ok], pred[ok]
    return {"mae": round(float(np.abs(a - p).mean())),
            "wape": round(float(np.abs(a - p).sum() / max(np.abs(a).sum(), 1)), 4),  # error as a share of sales
            "total_actual": round(float(a.sum())), "total_pred": round(float(p.sum()))}


@app.get("/")
def root():
    return {"name": "SalesCast AI API", "docs": "/docs", "health": "/health"}


@app.get("/health")
@app.get("/api/health")
def health():
    return {"status": "ok", "model_loaded": S.series is not None, "error": S.error}


@app.get("/api/meta")
def meta():
    require_ready()
    depts = S.series.groupby("Store").Dept.unique()
    return {"stores": [{**s, "depts": sorted(int(d) for d in depts.get(s["Store"], []))} for s in S.info["stores"]],
            "periods": S.info["periods"]}


@app.get("/api/model-info")
def model_info():
    require_ready()
    return S.info


@app.get("/api/series")
def series(store: Optional[int] = Query(default=None, ge=1, le=45), dept: Optional[int] = Query(default=None, ge=1, le=99)):
    """Weekly actual sales, 2012 backtest, naive baseline and forecast. Omit dept for the whole store, omit both for all stores."""
    require_ready()
    df = S.series
    if store is not None:
        df = df[df.Store == store]
    if dept is not None:
        df = df[df.Dept == dept]
    if df.empty:
        raise HTTPException(status_code=404, detail="No sales for that store / department.")
    agg = df.groupby("Date").agg(actual=("Weekly_Sales", lambda s: s.sum(min_count=1)),
                                 backtest=("backtest", lambda s: s.sum(min_count=1)),
                                 naive=("naive", lambda s: s.sum(min_count=1)),
                                 forecast=("forecast", lambda s: s.sum(min_count=1)),
                                 holiday=("IsHoliday", "max")).reset_index()
    # backtest metrics only on weeks where every part of the sum has a prediction
    a, b, n = (agg[c].to_numpy(dtype=float) for c in ("actual", "backtest", "naive"))
    clean = lambda v: [None if np.isnan(x) else round(float(x)) for x in v]
    return {
        "store": store, "dept": dept, "dates": agg.Date.tolist(), "holiday": agg.holiday.astype(int).tolist(),
        "actual": clean(a), "backtest": clean(b), "naive": clean(n), "forecast": clean(agg.forecast.to_numpy(dtype=float)),
        "backtest_metrics": {"model": metrics(a, b), "naive": metrics(a, n)},
        "forecast_total": round(float(np.nansum(agg.forecast))) if agg.forecast.notna().any() else None,
    }


class WhatIf(BaseModel):
    store: int = Field(ge=1, le=45)
    dept: int = Field(ge=1, le=99)
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    IsHoliday: Optional[bool] = None
    Temperature: Optional[float] = Field(default=None, ge=-30, le=130)
    Fuel_Price: Optional[float] = Field(default=None, ge=1, le=10)
    CPI: Optional[float] = Field(default=None, ge=100, le=300)
    Unemployment: Optional[float] = Field(default=None, ge=0, le=30)


@app.post("/api/what-if")
def what_if(q: WhatIf):
    """Re-run the model for one forecast week with changed conditions."""
    require_ready()
    row = S.whatif[(S.whatif.Store == q.store) & (S.whatif.Dept == q.dept) & (S.whatif.Date == q.date)]
    if row.empty:
        raise HTTPException(status_code=404, detail="That week is not in the forecast period for this department.")
    feats = S.info["features"]
    base = row[feats].copy()
    changed = base.copy()
    for k in ("IsHoliday", "Temperature", "Fuel_Price", "CPI", "Unemployment"):
        v = getattr(q, k)
        if v is not None:
            changed[k] = int(v) if k == "IsHoliday" else v
    p0, p1 = (float(max(S.model.predict(x)[0], 0)) for x in (base, changed))
    current = {k: (None if pd.isna(base[k].iat[0]) else float(base[k].iat[0])) for k in ("IsHoliday", "Temperature", "Fuel_Price", "CPI", "Unemployment")}
    return {"forecast": round(p0), "what_if": round(p1), "change": round(p1 - p0), "conditions": current,
            "last_year_same_week": None if pd.isna(row["lag52"].iat[0]) else round(float(row["lag52"].iat[0]))}
