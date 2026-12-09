export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:8000').trim().replace(/\/+$/, '')
export const GITHUB_URL = (import.meta.env.VITE_GITHUB_URL || 'https://github.com/Huzaima372').trim()

export async function request(path, { method = 'GET', json, timeout = 75000 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  let res
  try {
    res = await fetch(`${API_URL}${path}`, {
      method, signal: controller.signal,
      headers: json ? { 'Content-Type': 'application/json' } : undefined,
      body: json ? JSON.stringify(json) : undefined,
    })
  } catch (err) {
    throw new Error(err.name === 'AbortError'
      ? 'The server took too long to respond. It may be waking up, please try again.'
      : `Cannot reach the API at ${API_URL}. On Render's free plan it can take up to a minute to wake up.`)
  } finally {
    clearTimeout(timer)
  }
  let data = {}
  try { data = await res.json() } catch { /* empty */ }
  if (!res.ok) {
    const d = data.detail
    throw new Error(typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => `${x.loc?.at(-1) ?? ''}: ${x.msg}`).join('; ') : `Request failed (${res.status}).`)
  }
  return data
}

export function readStore(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback } catch { return fallback }
}
export function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* ignore */ }
}
export const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`
export const money = (x) => (x == null ? '–' : `${x < 0 ? '−' : ''}$${Math.abs(Math.round(x)).toLocaleString('en-US')}`)
export const moneyShort = (x) => {
  if (x == null) return '–'
  const a = Math.abs(x), s = x < 0 ? '−' : ''
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(1)}k` : `${s}$${Math.round(a)}`
}
