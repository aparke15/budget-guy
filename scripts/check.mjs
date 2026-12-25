// Typechecks, lints and tests what a change can break, all at once, and prints only what failed.
//
//   node scripts/check.mjs                  what this branch changed since main, committed or not
//   node scripts/check.mjs --all            everything, the old app included
//   node scripts/check.mjs @kit/auth        only the packages named
//   node scripts/check.mjs --no-test        typecheck and lint only
//
// It runs the same scripts as `pnpm -r run`, which CI still uses, but starts them itself: through
// `npx pnpm` each one waits seconds to start. Lint is one ESLint process for every package, with a
// cache, because starting ESLint takes longer than linting a package does.
import { execFileSync, spawn } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const OLD_APP = 'old app'
// Files at the root that no check reads.
const UNCHECKED = /^(docs\/|\.github\/|\.gitignore$|scripts\/|[^/]+\.md$)/
const OLD_APP_FILES = /^(src\/|public\/|index\.html$|vite\.config\.ts$|eslint\.config\.js$|tsconfig(\.app|\.node)?\.json$)/

const args = process.argv.slice(2)
const flags = args.filter((arg) => arg.startsWith('--'))
const named = args.filter((arg) => !arg.startsWith('--'))
const unknown = flags.filter((flag) => !['--all', '--no-test'].includes(flag))
if (unknown.length > 0) stop(`no such option: ${unknown.join(', ')}`)

const packages = new Map(
  globSync(['apps/*/package.json', 'packages/*/package.json', 'supabase/package.json'], { cwd: ROOT }).map((file) => {
    const manifest = JSON.parse(readFileSync(join(ROOT, file), 'utf8'))
    const uses = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies })
    return [manifest.name, { dir: dirname(file).replaceAll('\\', '/'), scripts: manifest.scripts, uses }]
  }),
)
const oldApp = { dir: '.', scripts: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts, uses: [] }

/** The names to lint, and the names to typecheck and test: those and everything that uses them. */
const { changed, affected } = choose()
if (affected.size === 0) {
  console.log('nothing to check: no package changed since main. --all checks everything.')
  process.exit(0)
}

const tasks = []
const lintDirs = [...changed].filter((name) => name !== OLD_APP).map((name) => packages.get(name).dir)
if (lintDirs.length > 0) {
  const eslint = 'eslint --flag v10_config_lookup_from_file --cache --cache-location node_modules/.cache/eslint-check/'
  tasks.push({ label: 'lint', command: `${eslint} ${lintDirs.join(' ')}`, dir: '.' })
}
if (changed.has(OLD_APP)) tasks.push({ label: `lint ${OLD_APP}`, command: oldApp.scripts.lint, dir: '.' })
for (const name of affected) {
  const { dir, scripts } = name === OLD_APP ? oldApp : packages.get(name)
  tasks.push({ label: `typecheck ${name}`, command: scripts.typecheck, dir })
  if (!flags.includes('--no-test')) {
    tasks.push({ label: `test ${name}`, command: name === OLD_APP ? scripts['test:run'] : scripts.test, dir, test: true })
  }
}

const started = performance.now()
const failed = await runAll(tasks)
const seconds = ((performance.now() - started) / 1000).toFixed(1)
console.log(`${failed.length === 0 ? 'ok' : `FAILED: ${failed.join(', ')}`} (${tasks.length} checks, ${seconds}s): ${[...affected].join(', ')}`)
process.exit(failed.length === 0 ? 0 : 1)

function choose() {
  const everything = new Set([OLD_APP, ...packages.keys()])
  if (flags.includes('--all')) return { changed: everything, affected: everything }
  if (named.length > 0) {
    const missing = named.filter((name) => !packages.has(name))
    if (missing.length > 0) stop(`no such package: ${missing.join(', ')}. There's ${[...packages.keys()].join(', ')}.`)
    return { changed: new Set(named), affected: new Set(named) }
  }

  const changed = new Set()
  for (const file of changedFiles()) {
    const owner = [...packages].find(([, { dir }]) => file.startsWith(`${dir}/`))?.[0]
    if (owner) changed.add(owner)
    // Two that a package.json doesn't say: @kit/testing runs the migrations, and the database's tests
    // read the setup guide.
    if (file.startsWith('supabase/migrations/')) changed.add('@kit/testing')
    if (file === 'docs/supabase-sync-setup.md') changed.add('@budget/database')
    if (owner || UNCHECKED.test(file)) continue
    if (OLD_APP_FILES.test(file)) changed.add(OLD_APP)
    // The lockfile, the shared configs, or something new: it could change any of them.
    else return { changed: everything, affected: everything }
  }

  const affected = new Set(changed)
  for (const name of affected) {
    // A Set visits what's added while it's being walked, so this reaches users of users too.
    for (const [user, { uses }] of packages) if (uses.includes(name)) affected.add(user)
  }
  return { changed, affected }
}

function changedFiles() {
  const git = (...rest) => execFileSync('git', rest, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  let base
  for (const main of ['origin/main', 'main']) {
    try {
      base = git('merge-base', main, 'HEAD').trim()
      break
    } catch {
      // Not in this clone.
    }
  }
  if (!base) stop("there's no main here to compare with. use --all, or name the packages.")
  const files = [git('diff', '--name-only', '--no-renames', '-z', base), git('ls-files', '--others', '--exclude-standard', '-z')]
  return files.join('').split('\0').filter(Boolean)
}

/** Runs them side by side and resolves to the labels of the ones that failed. */
async function runAll(all) {
  // Each test run starts workers of its own, so only a few of those at once, as `pnpm -r` does.
  const limits = { all: Math.min(8, availableParallelism()), test: Math.min(4, availableParallelism()) }
  const failed = []
  const running = new Set()
  const waiting = [...all]
  while (waiting.length > 0 || running.size > 0) {
    const tests = [...running].filter(({ task }) => task.test).length
    const next = running.size < limits.all ? waiting.findIndex((task) => !task.test || tests < limits.test) : -1
    if (next !== -1) {
      const [task] = waiting.splice(next, 1)
      const entry = { task }
      entry.done = run(task).then(({ code, output }) => {
        running.delete(entry)
        if (code === 0) return
        failed.push(task.label)
        console.log(`--- ${task.label} failed (in ${task.dir}: ${task.command})\n${output.trim()}\n`)
      })
      running.add(entry)
    } else {
      await Promise.race([...running].map(({ done }) => done))
    }
  }
  return failed
}

/** Runs a package.json script the way pnpm does: in a shell, with the package's tools on the PATH. */
function run({ command, dir }) {
  const cwd = join(ROOT, dir)
  const env = { ...process.env, NO_COLOR: '1' }
  // Windows may call it Path. Two spellings in one environment would leave it to chance which is used.
  const pathName = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
  env[pathName] = [join(cwd, 'node_modules/.bin'), join(ROOT, 'node_modules/.bin'), env[pathName]].join(delimiter)
  return new Promise((done) => {
    let output = ''
    const child = spawn(command, { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', (data) => (output += data))
    child.stderr.on('data', (data) => (output += data))
    child.on('error', (error) => done({ code: 1, output: String(error) }))
    child.on('close', (code) => done({ code: code ?? 1, output }))
  })
}

function stop(message) {
  console.error(message)
  process.exit(2)
}
