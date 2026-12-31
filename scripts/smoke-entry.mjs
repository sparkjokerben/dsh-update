#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packageDir = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const problems = []

async function readText(name) {
  try {
    return await readFile(join(packageDir, name), 'utf8')
  } catch (error) {
    problems.push(`${name} is missing or unreadable: ${error.message}`)
    return undefined
  }
}

let manifest = {}
try {
  manifest = JSON.parse((await readText('package.json')) ?? '{}')
} catch (error) {
  problems.push(`package.json is invalid: ${error.message}`)
}

if (manifest.name !== '@gooftoken/dsh-update') problems.push(`unexpected package name: ${String(manifest.name)}`)
if (!/^\d+\.\d+\.\d+/.test(manifest.version)) problems.push(`unexpected version: ${String(manifest.version)}`)
if (manifest.license !== 'Apache-2.0') problems.push('license must be Apache-2.0')
if (manifest.engines?.dsh !== '>=0.3.0-rc.4 <0.5.0-0') problems.push('engines.dsh must cover DSH 0.3 and 0.4')
if (manifest.dsh?.bundle?.patch !== './cordis.patch.yml') problems.push('dsh.bundle.patch must be "./cordis.patch.yml"')
if (manifest.dsh?.client?.platform !== 'web') problems.push('dsh.client.platform must be "web"')
for (const required of ['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-plugin-manager']) {
  if (!manifest.dsh?.client?.inject?.includes(required)) problems.push(`dsh.client.inject must include ${required}`)
}
if (manifest.icon !== './assets/icon.svg' || manifest.exports?.['./icon'] !== './assets/icon.svg') problems.push('icon must point at assets/icon.svg')
if (manifest.exports?.['.'] !== './src/index.js') problems.push('the plugin entry must be exported at "."')
if (manifest.exports?.['./client'] !== './client.js') problems.push('the client entry must be exported at "./client"')
for (const required of ['src', 'client.js', 'cordis.patch.yml', 'locale', 'assets', 'README.md', 'LICENSE']) {
  if (!manifest.files?.includes(required)) problems.push(`package files must include ${required}`)
  if (!existsSync(join(packageDir, required))) problems.push(`${required} is missing`)
}

const entry = await readText('src/index.js')
if (entry !== undefined) {
  const plugin = await import(pathToFileURL(join(packageDir, 'src/index.js')).href)
  if (typeof plugin.apply !== 'function') problems.push('Host apply must be exported')
  if (plugin.name !== 'dsh-update') problems.push(`unexpected Host plugin name: ${String(plugin.name)}`)
  if (!Array.isArray(plugin.inject) || plugin.inject.length !== 1 || plugin.inject[0] !== 'pluginManager') problems.push('Host inject must be ["pluginManager"]')
  if (plugin.Config !== undefined) problems.push('this plugin must not expose configuration')
}

const client = await readText('client.js')
if (client !== undefined) {
  if (!client.includes('window.__ModuleLoader__.load(')) problems.push('client.js must register with window.__ModuleLoader__.load')
  if (!client.includes("id: '@gooftoken/dsh-update'")) problems.push('client.js must use the package id')
  if (!client.includes("slots.inject('plugins.tab'")) problems.push('client.js must contribute the plugins.tab slot')
  if (!client.includes('startRequest') || !client.includes('statusRequest')) problems.push('client.js must talk to the Host API')
  if (!client.includes('/api/dsh-update')) problems.push('client.js must use the dsh-update API path')
  if (/from ['"]@deepseek-ai\//.test(client)) problems.push('client.js must not import Harness runtime modules')
}

const patch = await readText('cordis.patch.yml')
if (patch !== undefined && (!patch.includes('id: dsh-update') || !patch.includes("name: '@gooftoken/dsh-update'"))) {
  problems.push('cordis.patch.yml must insert id dsh-update with the package entry')
}

const releaseWorkflow = await readText('.github/workflows/release.yml')
if (releaseWorkflow !== undefined) {
  if (!releaseWorkflow.includes('id-token: write')) problems.push('.github/workflows/release.yml must enable GitHub OIDC')
  if (!releaseWorkflow.includes('npm run test:run') || !releaseWorkflow.includes('npm run test:dist')) problems.push('.github/workflows/release.yml must run tests and dist smoke')
  if (!releaseWorkflow.includes('@gooftoken/dsh-update') || !releaseWorkflow.includes('npm publish --access public')) problems.push('.github/workflows/release.yml must publish this package publicly')
}

for (const locale of ['en', 'zh']) {
  const name = `locale/${locale}.json`
  const text = await readText(name)
  if (text === undefined) continue
  try {
    const meta = JSON.parse(text).meta ?? {}
    if (typeof meta.title !== 'string' || meta.title.trim() === '') problems.push(`${name}: meta.title must be non-empty`)
    if (typeof meta.description !== 'string' || meta.description.trim() === '') problems.push(`${name}: meta.description must be non-empty`)
    if (meta.detail !== undefined) problems.push(`${name}: meta.detail is not used without a feature image`)
  } catch (error) {
    problems.push(`${name} is invalid: ${error.message}`)
  }
}

try {
  const icon = await readFile(join(packageDir, 'assets/icon.svg'))
  const svg = icon.toString('utf8')
  if (icon.length > 256 * 1024) problems.push(`assets/icon.svg is too large: ${icon.length} bytes`)
  if (!svg.startsWith('<svg ') || !svg.trimEnd().endsWith('</svg>')) problems.push('assets/icon.svg must be an SVG document')
  if (!svg.includes('viewBox="0 0 36 36"')) problems.push('assets/icon.svg must use a 36x36 viewBox')
  if (/<(script|style|image|foreignObject)\b|\son\w+=/.test(svg)) problems.push('assets/icon.svg must be self-contained without scripts or embedded images')
} catch (error) {
  problems.push(`assets/icon.svg is missing or unreadable: ${error.message}`)
}

if (problems.length > 0) {
  console.error(`dsh-update dist failed:\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log('dsh-update dist OK')
