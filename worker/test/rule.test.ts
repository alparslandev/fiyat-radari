import { describe, expect, test } from 'bun:test'
import type { Offer, Site, SiteStatus } from '../src/payload'
import { decide, type Decision, type RuleState } from '../src/rule'
import { deepFreeze, lowState, offer, payloadWith } from './support'

const T0 = Date.parse('2026-10-09T10:00:00Z')
const MINUTE = 60_000

function timeline(initial: RuleState) {
  let current = initial
  const step = (now: number, offers: Offer[], statuses: Partial<Record<Site, SiteStatus>> = {}): Decision => {
    const decision = decide(current, payloadWith(offers, statuses), now)
    current = decision.state
    return decision
  }
  return { step, state: () => current }
}

const trendyolA = (effective: number) => offer({ key: 'trendyol:a:1', site: 'trendyol', effective })
const amazonB = (effective: number) => offer({ key: 'amazon:b:1', site: 'amazon', effective, seller_score: null })

describe('decide', () => {
  test('with no recorded low the first offer becomes the low and nothing is mailed', () => {
    const decision = decide({ allTimeLow: null }, payloadWith([trendyolA(104_000)]), T0)
    expect(decision.deal).toBeNull()
    expect(decision.state.allTimeLow).toEqual({ price: 104_000, site: 'trendyol', color: 'Gümüş', seller: 'Trendyol', at: T0 })
  })

  test('only an offer strictly below the all-time low fires, however small the drop', () => {
    const state = lowState(104_000, T0 - MINUTE)
    expect(decide(state, payloadWith([trendyolA(104_000)]), T0).deal).toBeNull()
    expect(decide(state, payloadWith([trendyolA(104_500)]), T0).deal).toBeNull()
    const cheaper = decide(state, payloadWith([trendyolA(103_999)]), T0)
    expect(cheaper.deal?.best.effective).toBe(103_999)
    expect(cheaper.deal?.previousLow.price).toBe(104_000)
    expect(cheaper.state.allTimeLow?.price).toBe(103_999)
  })

  test('after a mail the new price is the bar: the same price or a bounce back to it stays quiet', () => {
    const { step } = timeline(lowState(104_000, T0 - MINUTE))
    expect(step(T0, [trendyolA(103_000)]).deal).not.toBeNull()
    expect(step(T0 + 15 * MINUTE, [trendyolA(103_000)]).deal).toBeNull()
    expect(step(T0 + 30 * MINUTE, [trendyolA(105_000)]).deal).toBeNull()
    expect(step(T0 + 45 * MINUTE, [trendyolA(103_000)]).deal).toBeNull()
    expect(step(T0 + 60 * MINUTE, [amazonB(102_999)]).deal?.best.key).toBe('amazon:b:1')
  })

  test('offers that cannot be bought and offers from failed sites never fire and never move the low', () => {
    const { step, state } = timeline(lowState(104_000, T0 - MINUTE))
    expect(step(T0, [offer({ key: 'trendyol:x:1', effective: 90_000, qualifies: false, why_not: 'garanti yok' })]).deal).toBeNull()
    expect(step(T0 + MINUTE, [amazonB(90_000)], { amazon: 'engel' }).deal).toBeNull()
    expect(step(T0 + 2 * MINUTE, []).deal).toBeNull()
    expect(state().allTimeLow?.price).toBe(104_000)
  })

  test('a low recorded on a site no longer tracked still sets the bar', () => {
    const state = lowState(102_222.12, T0 - MINUTE, 'hepsiburada')
    expect(decide(state, payloadWith([trendyolA(102_500)]), T0).deal).toBeNull()
    expect(decide(state, payloadWith([trendyolA(102_222)]), T0).deal?.previousLow.site).toBe('hepsiburada')
  })

  test('does not mutate the input state', () => {
    const input = deepFreeze<RuleState>(lowState(103_000, T0 - MINUTE))
    const snapshot = structuredClone(input)

    decide(input, payloadWith([trendyolA(102_000), amazonB(101_000)]), T0)
    decide(input, payloadWith([trendyolA(104_500)]), T0 + MINUTE)
    decide(input, payloadWith([], { trendyol: 'engel' }), T0 + 2 * MINUTE)

    expect(input).toEqual(snapshot)
  })

  test('ranks by price, then seller score with missing last, then site, then key', () => {
    const state = lowState(105_000, T0)
    const pick = (offers: Offer[]) => decide(state, payloadWith(offers), T0).best?.key

    expect(
      pick([
        offer({ key: 'trendyol:p:1', site: 'trendyol', effective: 104_000, seller_score: null }),
        offer({ key: 'amazon:p:1', site: 'amazon', effective: 104_000, seller_score: 9 }),
        offer({ key: 'trendyol:p:2', site: 'trendyol', effective: 104_000, seller_score: 9.5 }),
      ]),
    ).toBe('trendyol:p:2')
    expect(
      pick([
        offer({ key: 'trendyol:p:1', site: 'trendyol', effective: 104_000, seller_score: null }),
        offer({ key: 'amazon:p:1', site: 'amazon', effective: 104_000, seller_score: null }),
      ]),
    ).toBe('amazon:p:1')
    expect(
      pick([
        offer({ key: 'trendyol:p:2', site: 'trendyol', effective: 104_000 }),
        offer({ key: 'trendyol:p:1', site: 'trendyol', effective: 104_000 }),
      ]),
    ).toBe('trendyol:p:1')
  })

  test('a deal carries the top three, the previous low and the missing sites', () => {
    const third = offer({ key: 'trendyol:c:1', site: 'trendyol', effective: 104_200, color: 'Lacivert' })
    const extra = offer({ key: 'trendyol:d:1', site: 'trendyol', effective: 104_900, color: 'Kozmik Turuncu' })
    const previous = lowState(103_500, T0 - MINUTE)
    const decision = decide(previous, payloadWith([extra, third, amazonB(102_000), trendyolA(103_000)], { amazon: 'engel' }), T0)

    expect(decision.deal?.best.key).toBe('trendyol:a:1')
    expect(decision.deal?.previousLow).toEqual(previous.allTimeLow as NonNullable<RuleState['allTimeLow']>)
    expect(decision.deal?.top.map((item) => item.key)).toEqual(['trendyol:a:1', 'trendyol:c:1', 'trendyol:d:1'])
    expect(decision.deal?.missingSites).toEqual(['amazon'])
  })
})
