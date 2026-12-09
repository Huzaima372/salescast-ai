"""Train the Walmart weekly-sales model, backtest it on 2012 and forecast to mid-2013.

    python -m app.train          # from backend/ (needs data/train.csv, features.csv, stores.csv; ≈1 min)

Setup
  * Forecast horizon is up to one year, so every feature for a week uses only sales from
    before the start of that forecasting period (no peeking at recent weeks).
  * Training rows: 2011 (features from 2010 history). Backtest: Jan–Oct 2012 (features from
    data before 2012), the same period the original notebook used.
  * Baselines: the store-department average, and "same week last year" (seasonal naive).
  * Final model: trained on 2011 + 2012 rows, then forecasts Nov 2012 – Jul 2013, the weeks
    that features.csv still covers (holidays, temperature, fuel price, CPI, unemployment).
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

BASE = Path(__file__).resolve().parents[1]
DATA, MODELS = BASE / "data", BASE / "models"
SEED = 42
FEATURES = ["Store", "Dept", "IsHoliday", "Temperature", "Fuel_Price", "CPI", "Unemployment", "Type", "Size",
            "week", "month", "lag51", "lag52", "lag53", "lag52s", "sd_mean", "sd_median", "recent_level",
            "dept_week_factor", "ref"]
ORIGINAL = ["Store", "Dept", "IsHoliday", "Temperature", "Fuel_Price", "CPI", "Unemployment", "Type", "Size", "year", "month", "day"]


def calendar(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["Date"] = pd.to_datetime(df["Date"])
    df["year"], df["month"], df["day"] = df.Date.dt.year, df.Date.dt.month, df.Date.dt.day
    df["week"] = df.Date.dt.isocalendar().week.astype(int)
    df["IsHoliday"] = df["IsHoliday"].astype(int)
    df["Type"] = df["Type"].map({"A": 0, "B": 1, "C": 2})
    return df


def load():
    sales, feats, stores = (pd.read_csv(DATA / f) for f in ("train.csv", "features.csv", "stores.csv"))
    feats = feats.drop(columns=[c for c in feats if c.startswith("MarkDown")])
    df = sales.merge(feats, how="left", on=["Store", "Date", "IsHoliday"]).merge(stores, how="left", on="Store")
    df = calendar(df[df.Weekly_Sales > 0])
    future_weeks = feats[pd.to_datetime(feats.Date) > pd.to_datetime(sales.Date).max()]
    return df.reset_index(drop=True), future_weeks.merge(stores, on="Store"), stores


def add_features(rows: pd.DataFrame, history: pd.DataFrame, cutoff: pd.Timestamp) -> pd.DataFrame:
    """Features for `rows` built only from sales dated before `cutoff`."""
    h = history[history.Date < cutoff]
    s = h.set_index(["Store", "Dept", "Date"]).Weekly_Sales
    out = rows.copy()
    for k in (51, 52, 53):
        out[f"lag{k}"] = s.reindex(pd.MultiIndex.from_arrays([out.Store, out.Dept, out.Date - pd.Timedelta(weeks=k)])).to_numpy()
    out["lag52s"] = out[["lag51", "lag52", "lag53"]].mean(axis=1)
    g = h.groupby(["Store", "Dept"]).Weekly_Sales
    sd = pd.MultiIndex.from_arrays([out.Store, out.Dept])
    out["sd_mean"], out["sd_median"] = g.mean().reindex(sd).to_numpy(), g.median().reindex(sd).to_numpy()
    recent = h[h.Date > h.Date.max() - pd.Timedelta(weeks=8)].groupby(["Store", "Dept"]).Weekly_Sales.mean()
    out["recent_level"] = (recent / g.mean()).reindex(sd).to_numpy()
    dw = h.groupby(["Dept", "week"]).Weekly_Sales.mean() / h.groupby("Dept").Weekly_Sales.mean()
    out["dept_week_factor"] = dw.reindex(pd.MultiIndex.from_arrays([out.Dept, out.week])).to_numpy()
    out["ref"] = out["lag52"].fillna(out["lag52s"]).fillna(out["sd_median"])
    return out


def model() -> HistGradientBoostingRegressor:
    return HistGradientBoostingRegressor(loss="absolute_error", max_iter=600, learning_rate=0.05, max_leaf_nodes=127,
                                         min_samples_leaf=40, random_state=SEED)


def scores(y, p, holiday) -> dict:
    w = np.where(holiday == 1, 5, 1)  # Kaggle competition metric: holiday weeks count 5x
    return {"mae": round(float(mean_absolute_error(y, p))), "rmse": round(float(np.sqrt(mean_squared_error(y, p)))),
            "r2": round(float(r2_score(y, p)), 4), "wmae": round(float(np.sum(w * np.abs(y - p)) / np.sum(w)))}


def train() -> dict:
    t0 = time.time()
    df, future, stores = load()
    y11, y12 = pd.Timestamp("2011-01-01"), pd.Timestamp("2012-01-01")
    tr = add_features(df[(df.Date >= y11) & (df.Date < y12)], df, y11)
    te = add_features(df[df.Date >= y12], df, y12)
    fill = df[df.Date < y12].Weekly_Sales.median()
    y, hol = te.Weekly_Sales.to_numpy(), te.IsHoliday.to_numpy()

    m = model().fit(tr[FEATURES], tr.Weekly_Sales)
    pred = m.predict(te[FEATURES])
    naive = te["ref"].fillna(fill).to_numpy()
    old = df[df.Date < y12]
    lin = LinearRegression().fit(old[ORIGINAL], old.Weekly_Sales).predict(te[ORIGINAL])
    orig = HistGradientBoostingRegressor(max_iter=500, learning_rate=0.05, max_leaf_nodes=255, random_state=SEED) \
        .fit(old[ORIGINAL], old.Weekly_Sales).predict(te[ORIGINAL])
    results = {
        "model": {"name": "Gradient boosting + last-year features (this app)", **scores(y, pred, hol)},
        "seasonal_naive": {"name": "Baseline: same week last year", **scores(y, naive, hol)},
        "store_dept_mean": {"name": "Baseline: store-department average", **scores(y, te["sd_mean"].fillna(fill).to_numpy(), hol)},
        "original_features": {"name": "Boosting with the notebook's features", **scores(y, orig, hol)},
        "linear": {"name": "Linear regression (same time split)", **scores(y, lin, hol)},
    }
    imp_rows = te.sample(20000, random_state=SEED)
    pi = permutation_importance(m, imp_rows[FEATURES], imp_rows.Weekly_Sales, n_repeats=3, random_state=SEED,
                                scoring="neg_mean_absolute_error")
    importance = sorted(({"feature": f, "value": round(float(v), 1)} for f, v in zip(FEATURES, pi.importances_mean)),
                        key=lambda d: -d["value"])[:12]

    # ---- final model on 2011 + 2012, forecast the weeks features.csv still covers ----
    final = model().fit(pd.concat([tr, te])[FEATURES], pd.concat([tr, te]).Weekly_Sales)
    last = df.Date.max()
    pairs = df[df.Date >= last - pd.Timedelta(weeks=26)][["Store", "Dept"]].drop_duplicates()  # still-active departments
    fut = calendar(future).merge(pairs, on="Store")
    fut = add_features(fut, df, last + pd.Timedelta(days=1))
    fut["forecast"] = np.clip(final.predict(fut[FEATURES]), 0, None)

    # ---- compact series table for the API ----
    series = df[["Store", "Dept", "Date", "Weekly_Sales", "IsHoliday"]].copy()
    bt = te[["Store", "Dept", "Date"]].assign(backtest=np.clip(pred, 0, None), naive=naive)
    series = series.merge(bt, on=["Store", "Dept", "Date"], how="left")
    fcast = fut[["Store", "Dept", "Date", "IsHoliday", "forecast"]]
    table = pd.concat([series, fcast], ignore_index=True).sort_values(["Store", "Dept", "Date"])
    table["Date"] = table.Date.dt.strftime("%Y-%m-%d")
    for c in ("Weekly_Sales", "backtest", "naive", "forecast"):
        table[c] = table[c].round(0)
    MODELS.mkdir(parents=True, exist_ok=True)
    table.to_csv(MODELS / "series.csv.gz", index=False, compression="gzip")
    whatif = fut[["Store", "Dept", "Date"] + FEATURES].copy()
    whatif["Date"] = whatif.Date.dt.strftime("%Y-%m-%d")
    whatif.to_csv(MODELS / "forecast_features.csv.gz", index=False, compression="gzip")
    joblib.dump(final, MODELS / "sales_model.joblib", compress=3)

    by_type = {t: scores(y[te.Type == i], pred[te.Type == i], hol[te.Type == i]) for i, t in enumerate("ABC")}
    hol_mask = hol == 1
    info = {
        "results": results, "importance": importance,
        "by_store_type": by_type,
        "holiday_weeks": {"model": scores(y[hol_mask], pred[hol_mask], hol[hol_mask]),
                          "seasonal_naive": scores(y[hol_mask], naive[hol_mask], hol[hol_mask])},
        "original_notebook": {"linear_random_split": {"mae": 14523, "r2": 0.0904}, "xgboost_time_split": {"mae": 2703, "r2": 0.9549}},
        "periods": {"history": [str(df.Date.min().date()), str(last.date())], "backtest": [str(te.Date.min().date()), str(te.Date.max().date())],
                    "forecast": [str(fut.Date.min().date()), str(fut.Date.max().date())]},
        "stores": stores.assign(Type=stores.Type).to_dict("records"),
        "counts": {"rows": int(len(df)), "series": int(df.groupby(["Store", "Dept"]).ngroups), "forecast_rows": int(len(fut))},
        "features": FEATURES, "sklearn_version": sklearn.__version__,
        "trained_at": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()), "trained_in_seconds": round(time.time() - t0),
    }
    (MODELS / "model_info.json").write_text(json.dumps(info, indent=2, default=int))
    for r in results.values():
        print(f"{r['name']:52s} MAE {r['mae']:7,}  RMSE {r['rmse']:7,}  R2 {r['r2']:.4f}  WMAE {r['wmae']:7,}")
    print("forecast:", info["periods"]["forecast"], len(fut), "rows | top features:", [i["feature"] for i in importance[:6]])
    return info


if __name__ == "__main__":
    train()
