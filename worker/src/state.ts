import type { AllTimeLow, RuleState } from './rule'

export const STATE_KEY = 'state'

export interface RadarState extends RuleState {
  lastObservedAt: number | null
}

function objectOrEmpty(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function parseJsonObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {}
  try {
    return objectOrEmpty(JSON.parse(raw))
  } catch {
    console.error('[state] KV kaydı çözümlenemedi, boş durumla devam ediliyor')
    return {}
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function parseAllTimeLow(value: unknown): AllTimeLow | null {
  const low = objectOrEmpty(value)
  const price = numberOrNull(low.price)
  const at = numberOrNull(low.at)
  if (price === null || at === null) return null
  return {
    price,
    site: typeof low.site === 'string' ? low.site : '',
    color: typeof low.color === 'string' ? low.color : '',
    seller: typeof low.seller === 'string' ? low.seller : '',
    at,
  }
}

export function parseRadarState(raw: string | null): RadarState {
  const parsed = parseJsonObject(raw)
  return {
    allTimeLow: parseAllTimeLow(parsed.allTimeLow),
    lastObservedAt: numberOrNull(parsed.lastObservedAt),
  }
}
