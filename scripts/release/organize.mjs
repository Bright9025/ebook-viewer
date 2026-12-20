import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve('release')
const pkg = JSON.parse(await fs.readFile(resolve('package.json'), 'utf8'))
const version = String(pkg.version)
const target = join(root, `v${version}`)

if (!(await fs.stat(root).catch(() => null))) {
  console.log('[release] release directory does not exist, nothing to organize')
  process.exit(0)
}

await fs.mkdir(target, { recursive: true })

const wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms))

async function retry(action, label) {
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    try {
      return await action()
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error?.code) || attempt === 20) throw error
      console.log(`[release] ${label} locked (attempt ${attempt}), retrying...`)
      await wait(500)
    }
  }
}

const entries = await fs.readdir(root, { withFileTypes: true })
const isCurrentArtifact = (name) =>
  name === 'win-unpacked' ||
  name === 'builder-debug.yml' ||
  name === 'latest.yml' ||
  name.includes(`-${version}-`) ||
  name.includes(`-v${version}-`)

for (const entry of entries) {
  const name = entry.name
  if (/^v\d+\.\d+\.\d+/.test(name) && entry.isDirectory()) continue
  if (!isCurrentArtifact(name)) continue
  const from = join(root, name)
  const to = join(target, name)
  await retry(() => fs.rm(to, { recursive: true, force: true }), `remove old v${version}/${name}`)
  await retry(() => fs.rename(from, to), `move ${name}`)
  console.log(`[release] moved ${name} -> v${version}/${name}`)
}

console.log(`[release] current version artifacts are in ${target}`)
