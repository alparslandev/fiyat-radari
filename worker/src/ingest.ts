import type { Env } from './env'
import { dealMail } from './messages'
import { sendMail } from './notify'
import { parsePayload, type IngestPayload } from './payload'
import { decide, type Deal } from './rule'
import { parseRadarState, STATE_KEY, type RadarState } from './state'

export const MAX_BODY_BYTES = 256 * 1024

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000
const BEARER = /^Bearer\s+(\S+)\s*$/i

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

async function sameSecret(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)])
  let difference = 0
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index]
  return difference === 0
}

async function authorized(request: Request, token: string | undefined): Promise<boolean> {
  if (!token) {
    console.error('[ingest] INGEST_TOKEN tanımlı değil, istek reddedildi')
    return false
  }
  const match = BEARER.exec(request.headers.get('Authorization') ?? '')
  return match ? sameSecret(match[1], token) : false
}

async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get('Content-Length') ?? 0)
  if (declared > MAX_BODY_BYTES) return null
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > MAX_BODY_BYTES) return null
  return new TextDecoder().decode(bytes)
}

function sendDeal(env: Env, deal: Deal, payload: IngestPayload): Promise<boolean> {
  return sendMail(env, {
    ...dealMail(deal, payload.run_url),
    idempotencyKey: `deal:${deal.best.key}:${deal.best.effective}:${Date.parse(payload.observed_at)}`,
  })
}

export async function handleIngest(request: Request, env: Env, now: number): Promise<Response> {
  if (!(await authorized(request, env.INGEST_TOKEN))) return json(401, { error: 'yetkisiz' })
  const body = await readBody(request)
  if (body === null) return json(413, { error: 'gövde çok büyük', limit: MAX_BODY_BYTES })
  const parsed = parsePayload(body)
  if (!parsed.ok) return json(400, { error: 'geçersiz veri', field: parsed.field })
  const payload = parsed.payload
  const observedAt = Date.parse(payload.observed_at)
  if (observedAt > now + MAX_CLOCK_SKEW_MS) return json(400, { error: 'geçersiz veri', field: 'observed_at' })

  const previous = parseRadarState(await env.RADAR.get(STATE_KEY))
  if (previous.lastObservedAt !== null && observedAt <= previous.lastObservedAt) return json(200, { ignored: 'eski' })

  const decision = decide(previous, payload, now)
  const mailed = decision.deal ? await sendDeal(env, decision.deal, payload) : false
  if (decision.deal && !mailed) console.error('[ingest] yeni en düşük fiyat maili gönderilemedi, sonraki turda yeniden denenecek')
  const next: RadarState = {
    allTimeLow: decision.deal && !mailed ? previous.allTimeLow : decision.state.allTimeLow,
    lastObservedAt: observedAt,
  }
  await env.RADAR.put(STATE_KEY, JSON.stringify(next))

  return json(200, { deal: decision.deal !== null, mailed, best: decision.best, allTimeLow: next.allTimeLow })
}
