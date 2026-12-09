import { useEffect, useMemo, useRef, useState } from 'react'
import { API_URL, GITHUB_URL, money, moneyShort, pct, readStore, request, writeStore } from './api.js'
import { ArrowIcon, BulbIcon, GitHubIcon, InfoIcon, Logo } from './icons.jsx'

const ROUTES = { explore: 'Forecast', model: 'Model', about: 'About' }
const SEL_KEY = 'salescast.selection'
const TYPE_NAME = { A: 'Type A (large)', B: 'Type B (medium)', C: 'Type C (small)' }

function useRoute() {
  const read = () => { const r = window.location.hash.replace(/^#\/?/, ''); return ROUTES[r] ? r : 'explore' }
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

function useApi() {
  const [status, setStatus] = useState({ state: 'connecting' })
  const [meta, setMeta] = useState(null)
  useEffect(() => {
    let alive = true, tries = 0
    async function check() {
      try {
        const h = await request('/health')
        if (!alive) return
        setStatus(h.model_loaded ? { state: 'online' } : { state: 'offline', detail: h.error })
        if (h.model_loaded) request('/api/meta').then((m) => alive && setMeta(m)).catch(() => {})
      } catch (e) {
        if (!alive) return
        tries += 1
        setStatus({ state: tries < 6 ? 'connecting' : 'offline', detail: e.message })
        if (tries < 6) setTimeout(check, 5000)
      }
    }
    check()
    return () => { alive = false }
  }, [])
  return { status, meta }
}

function GitHubButton({ className = '', label = 'GitHub' }) {
  return <a className={`github-btn ${className}`} href={GITHUB_URL} target="_blank" rel="noreferrer" aria-label="View the project on GitHub"><GitHubIcon size={17} /><span>{label}</span></a>
}
function StatusBadge({ status }) {
  const text = { online: 'Model online', connecting: 'Connecting…', offline: 'API offline' }[status.state]
  return <span className={`badge ${status.state}`} title={status.detail || API_URL}><i />{text}</span>
}

// --------------------------------------------------------------------------- //
// Chart
// --------------------------------------------------------------------------- //
function SalesChart({ data, periods, showNaive }) {
  const W = 1000, H = 340, P = { l: 64, r: 16, t: 16, b: 34 }
  const [hover, setHover] = useState(null)
  const ref = useRef(null)
  const n = data.dates.length
  const vals = [...data.actual, ...data.backtest, ...data.forecast, ...(showNaive ? data.naive : [])].filter((v) => v != null)
  const max = Math.max(...vals) * 1.05, min = Math.min(0, ...vals)
  const x = (i) => P.l + (i / (n - 1)) * (W - P.l - P.r)
  const y = (v) => P.t + (1 - (v - min) / (max - min || 1)) * (H - P.t - P.b)
  const path = (arr) => {
    let d = '', pen = false
    arr.forEach((v, i) => {
      if (v == null) { pen = false; return }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)} `
      pen = true
    })
    return d
  }
  const idx = (date) => data.dates.findIndex((d) => d >= date)
  const bt0 = idx(periods.backtest[0]), bt1 = idx(periods.backtest[1]), fc0 = idx(periods.forecast[0])
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4)
  const years = data.dates.map((d, i) => [d.slice(0, 4), i]).filter(([yv, i]) => i === 0 || data.dates[i - 1].slice(0, 4) !== yv)

  function move(e) {
    const r = ref.current.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const i = Math.round(((px - P.l) / (W - P.l - P.r)) * (n - 1))
    setHover(i >= 0 && i < n ? i : null)
  }
  const h = hover != null ? hover : null
  return (
    <div className="chart-wrap">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="sales-chart" onMouseMove={move} onMouseLeave={() => setHover(null)} role="img" aria-label="Weekly sales chart">
        {bt0 >= 0 && <rect x={x(bt0)} y={P.t} width={x(bt1) - x(bt0)} height={H - P.t - P.b} className="zone-bt" />}
        {fc0 >= 0 && <rect x={x(fc0)} y={P.t} width={x(n - 1) - x(fc0)} height={H - P.t - P.b} className="zone-fc" />}
        {bt0 >= 0 && <text x={x(bt0) + 6} y={P.t + 14} className="zone-label">2012 backtest</text>}
        {fc0 >= 0 && <text x={x(fc0) + 6} y={P.t + 14} className="zone-label">forecast</text>}
        {ticks.map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} className="grid" /><text x={P.l - 8} y={y(t) + 4} textAnchor="end" className="axis">{moneyShort(t)}</text></g>)}
        {years.map(([yv, i]) => <text key={yv} x={x(i)} y={H - 10} className="axis">{yv}</text>)}
        {data.holiday.map((hv, i) => hv ? <line key={i} x1={x(i)} x2={x(i)} y1={H - P.b} y2={H - P.b + 6} className="holiday" /> : null)}
        {showNaive && <path d={path(data.naive)} className="l-naive" />}
        <path d={path(data.actual)} className="l-actual" />
        <path d={path(data.backtest)} className="l-backtest" />
        <path d={path(data.forecast)} className="l-forecast" />
        {h != null && <line x1={x(h)} x2={x(h)} y1={P.t} y2={H - P.b} className="cross" />}
      </svg>
      {h != null && (
        <div className="tooltip" style={{ left: `${(x(h) / W) * 100}%` }}>
          <b>Week of {data.dates[h]}{data.holiday[h] ? ' · holiday' : ''}</b>
          {data.actual[h] != null && <span><i className="k-actual" />Actual {money(data.actual[h])}</span>}
          {data.backtest[h] != null && <span><i className="k-backtest" />Model {money(data.backtest[h])}</span>}
          {showNaive && data.naive[h] != null && <span><i className="k-naive" />Last year {money(data.naive[h])}</span>}
          {data.forecast[h] != null && <span><i className="k-forecast" />Forecast {money(data.forecast[h])}</span>}
        </div>
      )}
      <div className="legend">
        <span><i className="k-actual" />Actual</span><span><i className="k-backtest" />Model (2012 backtest)</span>
        <span><i className="k-forecast" />Forecast</span>{showNaive && <span><i className="k-naive" />Same week last year</span>}
        <span><i className="k-holiday" />Holiday week</span>
      </div>
    </div>
  )
}

// --------------------------------------------------------------------------- //
// What-if
// --------------------------------------------------------------------------- //
function WhatIf({ store, dept, dates }) {
  const weeks = dates
  const [date, setDate] = useState(weeks.find((d) => d.startsWith('2012-12')) || weeks[0])
  const [base, setBase] = useState(null)
  const [cond, setCond] = useState(null)
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!weeks.includes(date)) setDate(weeks[0])
  }, [weeks]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setRes(null); setError('')
    request('/api/what-if', { method: 'POST', json: { store, dept, date } })
      .then((r) => { setBase(r); setCond({ ...r.conditions, IsHoliday: !!r.conditions.IsHoliday }) })
      .catch((e) => setError(e.message))
  }, [store, dept, date])

  async function run() {
    try {
      const body = { store, dept, date, IsHoliday: cond.IsHoliday, Temperature: cond.Temperature, Fuel_Price: cond.Fuel_Price }
      if (cond.CPI != null) body.CPI = cond.CPI
      if (cond.Unemployment != null) body.Unemployment = cond.Unemployment
      setRes(await request('/api/what-if', { method: 'POST', json: body }))
    } catch (e) { setError(e.message) }
  }

  const sl = (k, label, min, max, step, unit) => cond[k] == null ? null : (
    <label className="slider">
      <span className="slider-top"><span>{label}</span><b>{Number(cond[k]).toFixed(step < 1 ? 2 : 0)}{unit}</b></span>
      <input type="range" min={min} max={max} step={step} value={cond[k]} onChange={(e) => setCond((c) => ({ ...c, [k]: Number(e.target.value) }))} />
    </label>
  )
  return (
    <div className="card whatif">
      <h2><BulbIcon size={18} /> What if…?</h2>
      <p className="tiny">Change one forecast week's conditions and re-run the model for Store {store}, Dept {dept}.</p>
      <label className="field"><span className="field-label">Forecast week</span>
        <select value={date} onChange={(e) => setDate(e.target.value)}>{weeks.map((d) => <option key={d} value={d}>{d}</option>)}</select>
      </label>
      {error && <div className="alert">{error}</div>}
      {cond && base && (
        <>
          <div className="wi-grid">
            {sl('Temperature', 'Temperature', 0, 110, 1, ' °F')}
            {sl('Fuel_Price', 'Fuel price', 2, 5, 0.05, ' $/gal')}
            {sl('CPI', 'Consumer price index', 120, 240, 0.5, '')}
            {sl('Unemployment', 'Unemployment', 3, 15, 0.1, ' %')}
          </div>
          <label className="check"><input type="checkbox" checked={cond.IsHoliday} onChange={(e) => setCond((c) => ({ ...c, IsHoliday: e.target.checked }))} /> Holiday week</label>
          <div className="wi-foot">
            <button className="btn ghost" onClick={() => { setCond({ ...base.conditions, IsHoliday: !!base.conditions.IsHoliday }); setRes(null) }}>Reset</button>
            <button className="btn primary" onClick={run}>Re-forecast</button>
          </div>
          <div className="wi-result">
            <div><span>Model forecast</span><b>{money(base.forecast)}</b></div>
            <div><span>Same week last year</span><b>{money(base.last_year_same_week)}</b></div>
            {res && <div className="hl"><span>With your changes</span><b>{money(res.what_if)} <em className={res.change >= 0 ? 'up' : 'down'}>{res.change >= 0 ? '+' : ''}{money(res.change)}</em></b></div>}
          </div>
          <p className="tiny">Last year's sales for this department dominate the forecast, so weather and economic changes usually move it only a little. That is a finding in itself.</p>
        </>
      )}
    </div>
  )
}

// --------------------------------------------------------------------------- //
// Explorer page
// --------------------------------------------------------------------------- //
function ExplorePage({ status, meta }) {
  const saved = readStore(SEL_KEY, { store: '1', dept: '' })
  const [store, setStore] = useState(saved.store)
  const [dept, setDept] = useState(saved.dept)
  const [naive, setNaive] = useState(true)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const storeInfo = meta?.stores.find((s) => String(s.Store) === store)
  useEffect(() => { writeStore(SEL_KEY, { store, dept }) }, [store, dept])
  useEffect(() => {
    if (!meta) return
    if (storeInfo && dept && !storeInfo.depts.includes(Number(dept))) { setDept(''); return }
    setLoading(true); setError('')
    const q = new URLSearchParams()
    if (store) q.set('store', store)
    if (store && dept) q.set('dept', dept)
    request(`/api/series?${q}`).then(setData).catch((e) => setError(e.message)).finally(() => setLoading(false))
  }, [meta, store, dept]) // eslint-disable-line react-hooks/exhaustive-deps

  const fcDates = useMemo(() => data ? data.dates.filter((d, i) => data.forecast[i] != null) : [], [data])
  const bm = data?.backtest_metrics
  const lastYear = useMemo(() => {
    if (!data || !fcDates.length) return null
    // actual sales in the same calendar months one year earlier
    const set = new Set(fcDates.map((d) => `${Number(d.slice(0, 4)) - 1}${d.slice(4, 7)}`))
    return data.dates.reduce((s, d, i) => (set.has(d.slice(0, 7)) && data.actual[i] != null ? s + data.actual[i] : s), 0)
  }, [data, fcDates])
  const scope = !store ? 'All 45 stores' : dept ? `Store ${store} · Dept ${dept}` : `Store ${store} · all departments`

  return (
    <>
      <section className="hero">
        <div>
          <span className="kicker">Task 7 · Time-series forecasting</span>
          <h1>Walmart weekly sales: history, backtest and forecast</h1>
          <p>Pick any of 45 stores and their departments. See how the model would have predicted 2012, compared with simply repeating last year, and its forecast to July 2013.</p>
        </div>
        <GitHubButton className="lg" label="View source on GitHub" />
      </section>

      {!meta ? <div className="card muted">{status.state === 'offline' ? `The API is not reachable at ${API_URL}.` : 'Connecting to the model… (the free server can take up to a minute to wake up)'}</div> : (
        <div className="stack">
          <div className="card">
            <div className="controls-row">
              <label className="field"><span className="field-label">Store</span>
                <select value={store} onChange={(e) => setStore(e.target.value)}>
                  <option value="">All stores (company total)</option>
                  {meta.stores.map((s) => <option key={s.Store} value={s.Store}>Store {s.Store} · {TYPE_NAME[s.Type]} · {Math.round(s.Size / 1000)}k sq ft</option>)}
                </select>
              </label>
              <label className="field"><span className="field-label">Department</span>
                <select value={dept} onChange={(e) => setDept(e.target.value)} disabled={!store}>
                  <option value="">All departments</option>
                  {storeInfo?.depts.map((d) => <option key={d} value={d}>Department {d}</option>)}
                </select>
              </label>
              <label className="check"><input type="checkbox" checked={naive} onChange={(e) => setNaive(e.target.checked)} /> Show "same week last year"</label>
            </div>
            {error && <div className="alert">{error}</div>}
            {data && (
              <div className={loading ? 'updating' : ''}>
                <div className="stats">
                  <div><b>{bm.model ? pct(bm.model.wape) : '–'}</b><span>model error in 2012 ({bm.model ? money(bm.model.mae) : '–'} / week)</span></div>
                  <div><b>{bm.naive ? pct(bm.naive.wape) : '–'}</b><span>"same week last year" error ({bm.naive ? money(bm.naive.mae) : '–'} / week)</span></div>
                  <div><b>{moneyShort(data.forecast_total)}</b><span>forecast {meta.periods.forecast[0].slice(0, 7)} → {meta.periods.forecast[1].slice(0, 7)}</span></div>
                  <div><b>{lastYear ? `${data.forecast_total >= lastYear ? '+' : ''}${pct(data.forecast_total / lastYear - 1)}` : '–'}</b><span>vs the same months a year earlier</span></div>
                </div>
                {bm.model && bm.naive && (
                  <p className={`verdict-line ${bm.model.mae <= bm.naive.mae ? 'good' : 'meh'}`}>
                    <InfoIcon size={15} /> {scope}: in the 2012 backtest the model was {bm.model.mae <= bm.naive.mae ? <b>better</b> : <b>worse</b>} than repeating last year
                    (error {pct(bm.model.wape)} vs {pct(bm.naive.wape)} of sales).
                  </p>
                )}
                <SalesChart data={data} periods={meta.periods} showNaive={naive} />
              </div>
            )}
          </div>
          {store && dept && fcDates.length > 0 && <WhatIf store={Number(store)} dept={Number(dept)} dates={fcDates} />}
        </div>
      )}
    </>
  )
}

// --------------------------------------------------------------------------- //
const FEATURE_LABELS = {
  ref: 'Sales same week last year', sd_median: 'Store-dept typical (median) sales', lag52s: 'Last year, ±1 week average',
  sd_mean: 'Store-dept average sales', lag53: 'Sales 53 weeks ago', lag51: 'Sales 51 weeks ago', lag52: 'Sales 52 weeks ago',
  dept_week_factor: 'Department seasonality for the week', recent_level: 'Recent level vs average', Dept: 'Department', Store: 'Store',
  week: 'Week of year', Size: 'Store size', Temperature: 'Temperature', CPI: 'CPI', Unemployment: 'Unemployment', Fuel_Price: 'Fuel price',
  IsHoliday: 'Holiday week', month: 'Month', Type: 'Store type',
}

function ModelPage() {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { request('/api/model-info').then(setInfo).catch((e) => setError(e.message)) }, [])
  if (error) return <div className="card"><div className="alert">{error}</div></div>
  if (!info) return <div className="card muted">Loading…</div>
  const R = info.results
  const order = ['model', 'seasonal_naive', 'original_features', 'store_dept_mean', 'linear']
  const maxImp = Math.max(...info.importance.map((i) => i.value))
  return (
    <div className="stack">
      <div className="card">
        <h1>How good is the forecast?</h1>
        <p className="lead">
          Backtest: the model only sees sales up to Dec 2011 and predicts every department's weekly sales from <b>{info.periods.backtest[0]}</b> to <b>{info.periods.backtest[1]}</b> (the same 2012 test period as the original notebook).
          The key comparison is the simple baseline <b>"same week last year"</b>.
        </p>
        <div className="stats">
          <div><b>{money(R.model.mae)}</b><span>average error per dept-week (MAE)</span></div>
          <div><b>{pct(1 - R.model.mae / R.seasonal_naive.mae)}</b><span>lower error than "same week last year"</span></div>
          <div><b>{pct(1 - R.model.mae / info.original_notebook.xgboost_time_split.mae)}</b><span>lower error than the notebook's XGBoost</span></div>
          <div><b>{R.model.r2.toFixed(3)}</b><span>R²</span></div>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Model (2012 backtest)</th><th>MAE</th><th>WMAE*</th><th>RMSE</th><th>R²</th></tr></thead>
            <tbody>
              {order.map((k) => <tr key={k} className={k === 'model' ? 'hl' : ''}><td>{R[k].name}</td><td>{money(R[k].mae)}</td><td>{money(R[k].wmae)}</td><td>{money(R[k].rmse)}</td><td>{R[k].r2.toFixed(4)}</td></tr>)}
              <tr className="muted-row"><td>Original notebook: XGBoost (reported)</td><td>{money(info.original_notebook.xgboost_time_split.mae)}</td><td>–</td><td>–</td><td>{info.original_notebook.xgboost_time_split.r2}</td></tr>
              <tr className="muted-row"><td>Original notebook: linear regression (random split)</td><td>{money(info.original_notebook.linear_random_split.mae)}</td><td>–</td><td>–</td><td>{info.original_notebook.linear_random_split.r2}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="tiny">*WMAE: the Kaggle competition metric, where holiday weeks count 5×. An R² of 0.94 is reached just by predicting each department's average, so R² alone says little here.</p>
      </div>
      <div className="two">
        <div className="card">
          <h2>What the model relies on</h2>
          <p className="tiny">Increase in error when each input is shuffled (permutation importance, $ per dept-week).</p>
          <ul className="features">
            {info.importance.slice(0, 10).map((i) => (
              <li key={i.feature}><span className="f-label">{FEATURE_LABELS[i.feature] || i.feature}</span><span className="f-bar"><span style={{ width: `${(i.value / maxImp) * 100}%` }} /></span><span className="f-val">{moneyShort(i.value)}</span></li>
            ))}
          </ul>
        </div>
        <div className="card">
          <h2>Where it does well</h2>
          <table className="mini">
            <thead><tr><th /><th>MAE</th><th>R²</th></tr></thead>
            <tbody>
              {Object.entries(info.by_store_type).map(([t, s]) => <tr key={t}><td>{TYPE_NAME[t]}</td><td>{money(s.mae)}</td><td>{s.r2.toFixed(3)}</td></tr>)}
              <tr><td>Holiday weeks · model</td><td>{money(info.holiday_weeks.model.mae)}</td><td>{info.holiday_weeks.model.r2.toFixed(3)}</td></tr>
              <tr><td>Holiday weeks · last year</td><td>{money(info.holiday_weeks.seasonal_naive.mae)}</td><td>{info.holiday_weeks.seasonal_naive.r2.toFixed(3)}</td></tr>
            </tbody>
          </table>
          <p className="tiny">Large stores sell more, so their errors in dollars are larger.</p>
        </div>
      </div>
      <p className="tiny center">{info.counts.rows.toLocaleString()} weekly records · {info.counts.series.toLocaleString()} store-department series · trained {info.trained_at}</p>
    </div>
  )
}

function AboutPage() {
  return (
    <div className="card prose">
      <h1>About SalesCast AI</h1>
      <p>SalesCast AI is Task 7 of a machine-learning internship: forecasting weekly sales for 45 Walmart stores and about 80 departments each, using Kaggle's Walmart sales data (Feb 2010 – Oct 2012).</p>
      <h2>How it works</h2>
      <ol>
        <li><b>Data:</b> weekly sales per store and department, joined with store type and size, holidays, temperature, fuel price, CPI and unemployment. Markdown columns are dropped, as in the original notebook.</li>
        <li><b>Honest setup:</b> forecasts are made up to a year ahead, so every input uses only sales from before the forecast period. Nothing from the weeks being predicted leaks in.</li>
        <li><b>Features:</b> sales in the same week last year (±1 week, to handle shifting holidays), each department's typical level and seasonality, and recent level, plus the external factors.</li>
        <li><b>Model:</b> gradient boosting with an absolute-error loss, which is robust to the occasional huge week.</li>
        <li><b>Forecast:</b> <code>features.csv</code> covers weeks up to July 2013, so the final model forecasts November 2012 – July 2013.</li>
      </ol>
      <h2>Fixes from the first version</h2>
      <ul>
        <li>Linear regression (R² 0.09) was tested on a random split and XGBoost on a time split, so the two weren't comparable. Both now use the same 2012 test period.</li>
        <li>There was no baseline. Repeating last year's sales already scores R² 0.97, better than the reported XGBoost (0.955). This model beats that baseline.</li>
        <li>Calendar columns (year, month, day) don't tell the model what each department sold last year. Adding last-year and seasonality features cut the error by about a third.</li>
      </ul>
      <h2>Limitations</h2>
      <p>Weather and economic inputs barely change the forecast. Each department's own history explains almost everything. Departments with little history, and the late-2012 holiday season (beyond the data), are the least certain.</p>
      <div className="about-actions">
        <GitHubButton label="View source on GitHub" className="lg" />
        <a className="btn ghost" href={`${API_URL}/docs`} target="_blank" rel="noreferrer">API docs <ArrowIcon size={15} /></a>
      </div>
    </div>
  )
}

export default function App() {
  const route = useRoute()
  const { status, meta } = useApi()
  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/explore"><Logo size={30} /><span>SalesCast <b>AI</b></span></a>
          <nav>{Object.entries(ROUTES).map(([k, l]) => <a key={k} href={`#/${k}`} className={route === k ? 'active' : ''}>{l}</a>)}</nav>
          <div className="top-actions"><StatusBadge status={status} /><GitHubButton /></div>
        </div>
      </header>
      <main className="container">
        {route === 'explore' && <ExplorePage status={status} meta={meta} />}
        {route === 'model' && <ModelPage />}
        {route === 'about' && <AboutPage />}
      </main>
      <footer className="footer"><span>SalesCast AI · Educational project</span><a href={GITHUB_URL} target="_blank" rel="noreferrer"><GitHubIcon size={14} /> Source code</a></footer>
    </div>
  )
}
