import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { runScheduled } from '../src/scheduled'
import { STATE_KEY } from '../src/state'
import {
  answerEverything,
  bodyOf,
  callsTo,
  GITHUB_DISPATCH_URL,
  RESEND_URL,
  restoreFetch,
  silenceConsole,
  stubFetch,
  testEnv,
} from './support'

const turkey = (local: string) => Date.parse(`${local}:00+03:00`)

let restoreConsole: () => void = () => {}

beforeEach(() => {
  restoreConsole = silenceConsole()
})

afterEach(() => {
  restoreFetch()
  restoreConsole()
})

describe('scheduled', () => {
  test('calls GitHub only on due minutes with the right URL, headers and body', async () => {
    const env = testEnv()
    const calls = stubFetch(answerEverything)

    await runScheduled(env, turkey('2026-10-09T10:05'))
    await runScheduled(env, turkey('2026-10-09T10:15'))
    expect(calls).toHaveLength(0)

    await runScheduled(env, turkey('2026-10-09T10:16'))
    expect(calls).toHaveLength(1)
    const call = calls[0]
    expect(call?.url).toBe(GITHUB_DISPATCH_URL)
    expect(call?.method).toBe('POST')
    expect(call?.headers.get('Authorization')).toBe('Bearer ghp_test')
    expect(call?.headers.get('Accept')).toBe('application/vnd.github+json')
    expect(call?.headers.get('X-GitHub-Api-Version')).toBe('2022-11-28')
    expect(call?.headers.get('User-Agent')).toBe('fiyat-radari/1.0')
    expect(bodyOf<Record<string, unknown>>(call)).toEqual({
      ref: 'main',
      inputs: { dispatched_at: '2026-10-09T07:16:00.000Z' },
    })
    expect(env.RADAR.writes).toEqual([])
  })

  test('a failing or impossible dispatch is only logged, never mailed', async () => {
    const env = testEnv()
    const calls = stubFetch((call) =>
      call.url === GITHUB_DISPATCH_URL ? new Response('kapalı', { status: 503 }) : answerEverything(call),
    )
    for (let hour = 10; hour < 20; hour += 1) {
      for (const minute of ['01', '16', '31', '46']) await runScheduled(env, turkey(`2026-10-09T${hour}:${minute}`))
    }
    expect(callsTo(calls, GITHUB_DISPATCH_URL)).toHaveLength(40)

    const tokenless = testEnv({ GH_TOKEN: undefined })
    for (const minute of ['10:01', '10:16', '10:31']) await runScheduled(tokenless, turkey(`2026-10-09T${minute}`))

    expect(callsTo(calls, RESEND_URL)).toHaveLength(0)
    expect(callsTo(calls, GITHUB_DISPATCH_URL)).toHaveLength(40)
  })

  test('no daily summary and no stale-data warning, even after a day without data', async () => {
    const env = testEnv()
    env.RADAR.seed(STATE_KEY, { allTimeLow: null, lastObservedAt: turkey('2026-10-08T09:00') })
    const calls = stubFetch(answerEverything)
    for (const minute of ['09:00', '09:01', '09:02']) await runScheduled(env, turkey(`2026-10-09T${minute}`))
    expect(calls.map((call) => call.url)).toEqual([GITHUB_DISPATCH_URL])
    expect(env.RADAR.writes).toEqual([])
  })
})
