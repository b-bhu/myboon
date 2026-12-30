import { appendFileSync, readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const team = 'team_MmINWoVMxhsoQTqCxvHN4Xxs'
const project = 'prj_0bvJb0HVKRRKtsoetVly5VNfvuEC'
const { GITHUB_EVENT_PATH, GITHUB_STEP_SUMMARY, VERCEL_TOKEN } = process.env
if (!VERCEL_TOKEN) throw new Error('Set the VERCEL_TOKEN Actions secret for myboon-web')

const event = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8'))
const pr = event.pull_request
const production = !pr && event.ref === 'refs/heads/main'
if (!production && pr?.head.repo.id !== event.repository.id) {
  throw new Error('Only main and same-repository previews may deploy')
}

async function request(path, body) {
  const response = await fetch(`https://api.vercel.com/v13/deployments${path}?teamId=${team}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + VERCEL_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Vercel HTTP ${response.status}: ${data.error?.message}`)
  return data
}

// Vercel checks out the commit and uses the project's existing root and build settings.
let deployment = await request('', {
  name: 'myboon-web',
  project,
  gitSource: {
    type: 'github',
    repoId: event.repository.id,
    ref: production ? 'main' : pr.head.ref,
    sha: production ? event.after : pr.head.sha,
  },
  ...(production && { target: 'production' }),
})
if (!deployment.id) throw new Error('Vercel did not return a deployment ID')
console.log('Deployment:', deployment.id)
while (['INITIALIZING', 'QUEUED', 'BUILDING', 'PENDING'].includes(deployment.readyState)) {
  await sleep(10000)
  deployment = await request('/' + deployment.id)
}
if (deployment.readyState !== 'READY') {
  throw new Error(`Deployment ${deployment.readyState}: ${deployment.errorMessage ?? deployment.id}`)
}
const link = `[${production ? 'Production' : 'Preview'}](https://${deployment.url})`
console.log(link)
appendFileSync(GITHUB_STEP_SUMMARY, link + '\n')
