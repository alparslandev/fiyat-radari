import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { handleIngest, MAX_BODY_BYTES } from '../src/ingest'
import type { IngestPayload, Offer } from '../src/payload'
import type { AllTimeLow } from '../src/rule'
import { STATE_KEY, type RadarState } from '../src/state'
import {
  answerEverything,
  bodyOf,
  callsTo,
  ingestRequest,
  offer,
  payloadWith,
  RESEND_URL,
  restoreFetch,
  silenceConsole,
  stubFetch,
  testEnv,
  type ResendBody,
  type TestEnv,
} from './support'

interface IngestResponse {
  deal: boolean
  mailed: boolean
  best: Offer | null
  allTimeLow: AllTimeLow | null
}

const NOW = Date.parse('2026-10-09T10:01:30Z')
const MINUTE = 60_000
const OBSERVED_AT = '2026-10-09T10:00:00.000Z'
const RECORD_AT = Date.parse('2026-10-08T10:49:00Z')

const dealOffer = offer({
  key: 'trendyol:985256847:968',
  color: 'Kozmik Turuncu',
  seller_score: 9.3,
  price: 103_000,
  effective: 101_499,
  basis: 'kupon',
  notes: ['Plus ile 100.999 TL'],
  stock_hint: 'Stokta sadece 6 adet kaldı.',
})
const dealPayload = payloadWith([dealOffer], { amazon: 'engel' })

let restoreConsole: () => void = () => {}

beforeEach(() => {
  restoreConsole = silenceConsole()
})

afterEach(() => {
  restoreFetch()
  restoreConsole()
})

function post(env: TestEnv, payload: IngestPayload | string, now: number = NOW): Promise<Response> {
  return handleIngest(ingestRequest(typeof payload === 'string' ? payload : JSON.stringify(payload)), env, now)
}

function seedLow(env: TestEnv, price: number = 102_222.12): void {
  env.RADAR.seed(STATE_KEY, {
    allTimeLow: { price, site: 'hepsiburada', color: 'Kozmik Turuncu', seller: 'MARTEKNOLOJİ', at: RECORD_AT },
    lastObservedAt: NOW - 16 * MINUTE,
    buckets: { '1': 105_000 },
    notified: {},
  })
}

describe('handleIngest', () => {
  test('rejects a missing or wrong token with 401 and touches nothing', async () => {
    const env = testEnv()
    const calls = stubFetch(answerEverything)
    const body = JSON.stringify(payloadWith([offer()]))

    expect((await handleIngest(ingestRequest(body, 'Bearer yanlis'), env, NOW)).status).toBe(401)
    expect((await handleIngest(ingestRequest(body, null), env, NOW)).status).toBe(401)
    expect((await handleIngest(ingestRequest(body, 'Basic gizli-anahtar'), env, NOW)).status).toBe(401)
    expect((await handleIngest(ingestRequest(body), testEnv({ INGEST_TOKEN: undefined }), NOW)).status).toBe(401)
    expect(calls).toHaveLength(0)
    expect(env.RADAR.writes).toEqual([])

    expect((await handleIngest(ingestRequest(body, 'bearer gizli-anahtar'), env, NOW)).status).toBe(200)
  })

  test('rejects a body over 256 KB with 413', async () => {
    const env = testEnv()
    stubFetch(answerEverything)
    const padded = JSON.stringify({ ...payloadWith([]), padding: 'x'.repeat(MAX_BODY_BYTES) })

    const response = await post(env, padded)
    expect(response.status).toBe(413)
    expect(env.RADAR.writes).toEqual([])
  })

  test('rejects malformed JSON and a wrong shape with 400', async () => {
    const env = testEnv()
    stubFetch(answerEverything)
    const priced = JSON.stringify(payloadWith([offer({ effective: 101_499 })]))
    const cases: [string, string][] = [
      ['{bozuk', 'json'],
      ['[]', 'body'],
      [JSON.stringify({ ...payloadWith([]), version: 2 }), 'version'],
      [JSON.stringify(payloadWith([], {}, { observed_at: 'dün' })), 'observed_at'],
      [priced.replace('"effective":101499', '"effective":"pahalı"'), 'sites.trendyol.offers[0].effective'],
      [priced.replace('"qualifies":true', '"qualifies":"evet"'), 'sites.trendyol.offers[0].qualifies'],
      [priced.replace('"basis":"liste"', '"basis":"indirim"'), 'sites.trendyol.offers[0].basis'],
      [priced.replace('"site":"trendyol"', '"site":"amazon"'), 'sites.trendyol.offers[0].site'],
      [JSON.stringify(payloadWith([offer({ url: 'javascript:alert(1)' })])), 'sites.trendyol.offers[0].url'],
      [priced.replace('"status":"ok"', '"status":"bilinmiyor"'), 'sites.trendyol.status'],
      [JSON.stringify(payloadWith([], {}, { observed_at: new Date(NOW + 10 * MINUTE).toISOString() })), 'observed_at'],
    ]

    for (const [body, field] of cases) {
      const response = await post(env, body)
      expect(response.status).toBe(400)
      expect(await response.json<Record<string, unknown>>()).toEqual({ error: 'geçersiz veri', field })
    }
    expect(env.RADAR.writes).toEqual([])
  })

  test('ignores a payload whose observed_at is not newer than the last one', async () => {
    const env = testEnv()
    const calls = stubFetch(answerEverything)
    const first = await post(env, payloadWith([offer()]))
    expect(await first.json<IngestResponse>()).toMatchObject({ deal: false, mailed: false })

    const same = await post(env, payloadWith([offer()]), NOW + MINUTE)
    const older = await post(env, payloadWith([offer()], {}, { observed_at: '2026-10-09T09:59:00.000Z' }), NOW + MINUTE)
    expect(same.status).toBe(200)
    expect(await same.json<Record<string, unknown>>()).toEqual({ ignored: 'eski' })
    expect(await older.json<Record<string, unknown>>()).toEqual({ ignored: 'eski' })
    expect(env.RADAR.writes).toEqual([STATE_KEY])
    expect(calls).toHaveLength(0)
  })

  test('the very first offer only records the low and sends nothing', async () => {
    const env = testEnv()
    const calls = stubFetch(answerEverything)
    const result = await (await post(env, payloadWith([offer({ effective: 104_699 })]))).json<IngestResponse>()
    expect(result).toMatchObject({ deal: false, mailed: false, allTimeLow: { price: 104_699 } })
    expect(calls).toHaveLength(0)
  })

  test('a price at or above the all-time low sends nothing and keeps the low', async () => {
    const env = testEnv()
    seedLow(env)
    const calls = stubFetch(answerEverything)
    await post(env, payloadWith([offer({ effective: 104_699 })]))
    await post(env, payloadWith([offer({ effective: 102_222.12 })], {}, { observed_at: '2026-10-09T10:15:00.000Z' }), NOW + 15 * MINUTE)
    expect(calls).toHaveLength(0)
    expect(env.RADAR.read<RadarState>(STATE_KEY).allTimeLow?.price).toBe(102_222.12)
  })

  test('a new all-time low sends exactly one mail with Turkish text intact and becomes the bar', async () => {
    const env = testEnv()
    seedLow(env)
    const calls = stubFetch(answerEverything)

    const response = await post(env, dealPayload)
    expect(response.status).toBe(200)
    const result = await response.json<IngestResponse>()
    expect(result).toMatchObject({ deal: true, mailed: true, best: { key: dealOffer.key } })

    const mails = callsTo(calls, RESEND_URL)
    expect(mails).toHaveLength(1)
    const mail = bodyOf<ResendBody>(mails[0])
    expect(mail.subject).toBe('iPhone 17 Pro 256 GB: 101.499 TL, yeni en düşük fiyat (Trendyol, Kozmik Turuncu)')
    expect(mail.text.split('\n')[0]).toBe(dealOffer.url)
    expect(mail.text).toContain('Önceki en düşük: 102.222,12 TL, Hepsiburada, Kozmik Turuncu, satıcı MARTEKNOLOJİ (8 Eki 13:49)')
    expect(mail.text).toContain('Fark: 723,12 TL daha ucuz')
    expect(mail.text).toContain('Bu turda veri gelmeyen siteler: Amazon')
    expect(mails[0]?.headers.get('Idempotency-Key')).toBe(`deal:trendyol:985256847:968:101499:${Date.parse(OBSERVED_AT)}`)

    expect(env.RADAR.writes).toEqual([STATE_KEY])
    expect(env.RADAR.read<RadarState>(STATE_KEY)).toEqual({
      allTimeLow: { price: 101_499, site: 'trendyol', color: 'Kozmik Turuncu', seller: 'Trendyol', at: NOW },
      lastObservedAt: Date.parse(OBSERVED_AT),
    })

    const again = await post(env, payloadWith([dealOffer], {}, { observed_at: '2026-10-09T10:15:00.000Z' }), NOW + 15 * MINUTE)
    expect((await again.json<IngestResponse>()).deal).toBe(false)
    expect(callsTo(calls, RESEND_URL)).toHaveLength(1)
  })

  test('a mail that could not be sent keeps the old low so the next run tries again', async () => {
    const env = testEnv()
    seedLow(env)
    stubFetch(() => new Response('hata', { status: 500, headers: { 'Retry-After': '0' } }))
    const failed = await post(env, dealPayload)
    expect(failed.status).toBe(200)
    expect(await failed.json<IngestResponse>()).toMatchObject({ deal: true, mailed: false, allTimeLow: { price: 102_222.12 } })

    const calls = stubFetch(answerEverything)
    const retried = await post(env, payloadWith([dealOffer], {}, { observed_at: '2026-10-09T10:15:00.000Z' }), NOW + 15 * MINUTE)
    expect(await retried.json<IngestResponse>()).toMatchObject({ deal: true, mailed: true, allTimeLow: { price: 101_499 } })
    expect(callsTo(calls, RESEND_URL)).toHaveLength(1)
  })

  test('a site missing from the payload counts as no data, never as a mail of its own', async () => {
    const env = testEnv()
    const calls = stubFetch(answerEverything)
    const raw = JSON.parse(JSON.stringify(payloadWith([offer()])))
    delete raw.sites.amazon

    for (let run = 0; run < 20; run += 1) {
      const observed = new Date(Date.parse(OBSERVED_AT) + run * 15 * MINUTE).toISOString()
      const response = await post(env, JSON.stringify({ ...raw, observed_at: observed }), NOW + run * 15 * MINUTE)
      expect(response.status).toBe(200)
    }
    expect(calls).toHaveLength(0)
  })
})
