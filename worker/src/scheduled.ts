import { dispatchDue } from './cadence'
import type { Env } from './env'
import { errorMessage, USER_AGENT } from './notify'

const GITHUB_TIMEOUT_MS = 10_000

function dispatchUrl(env: Env): string {
  return `https://api.github.com/repos/${env.GH_REPO}/actions/workflows/${env.GH_WORKFLOW}/dispatches`
}

async function dispatchWorkflow(env: Env, now: number): Promise<string | null> {
  if (!env.GH_TOKEN) return 'GH_TOKEN tanımlı değil'
  try {
    const response = await fetch(dispatchUrl(env), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: env.GH_REF, inputs: { dispatched_at: new Date(now).toISOString() } }),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    })
    if (response.ok) return null
    return `HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`
  } catch (error) {
    return errorMessage(error)
  }
}

export async function runScheduled(env: Env, now: number): Promise<void> {
  if (!dispatchDue(now)) return
  const failure = await dispatchWorkflow(env, now)
  if (failure) console.error(`[dispatch] GitHub işi başlatılamadı: ${failure}`)
}
