// For CI: whether a pull request can leave out a check, because nothing it changes can affect it.
//
//   node scripts/can-skip.mjs old-app      the old app, at the root
//   node scripts/can-skip.mjs apps/budget  a workspace package, with everything it's made of
//
// Prints "skip" when every changed file is known to be of no use to it, and otherwise "run" and why.
// A file that isn't known, such as the lockfile, a shared config, a script or something new, means
// run. So does anything unexpected, and so does main.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const TARGETS = {
  'old-app': { dir: '.', ignores: /^(docs\/|[^/]+\.md$|\.github\/workflows\/iphone\.yml$)/ },
  'apps/budget': { dir: 'apps/budget', ignores: /^(src\/|public\/|index\.html$|docs\/|[^/]+\.md$|\.github\/workflows\/iphone\.yml$)/ },
}
// What a package reads without its package.json saying so: @kit/testing runs the migrations.
const ALSO_USES = { '@kit/testing': ['@budget/database'] }

console.log(decide(process.argv[2]))

function decide(name) {
  const target = TARGETS[name]
  if (!target) throw new Error(`no such check: ${name}`)
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') return 'run: not a pull request'

  const { packages, uses } = readPackages()
  const madeOf = new Set(uses(target.dir))
  // A Set visits what's added while it's being walked, so this reaches what they use too.
  for (const used of madeOf) if (packages.has(used)) uses(packages.get(used)).forEach((dependency) => madeOf.add(dependency))

  const files = changedFiles()
  if (files.length === 0) return 'run: no changes found'
  for (const file of files) {
    const owner = [...packages].find(([, dir]) => file.startsWith(`${dir}/`))
    if (owner ? madeOf.has(owner[0]) || owner[1] === target.dir : !target.ignores.test(file)) return `run: ${JSON.stringify(file)} changed`
  }
  return 'skip'
}

function readPackages() {
  const manifest = (dir) => JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'))
  const folders = ['apps', 'packages'].flatMap((parent) => readdirSync(join(ROOT, parent)).map((name) => `${parent}/${name}`))
  const dirs = [...folders, 'supabase'].filter((dir) => existsSync(join(ROOT, dir, 'package.json')))
  const packages = new Map(dirs.map((dir) => [manifest(dir).name, dir]))
  const uses = (dir) => {
    const { name, dependencies, devDependencies, peerDependencies, optionalDependencies } = manifest(dir)
    return [...Object.keys({ ...dependencies, ...devDependencies, ...peerDependencies, ...optionalDependencies }), ...(ALSO_USES[name] ?? [])]
  }
  return { packages, uses }
}

/**
 * CI checks out a merge of the pull request, whose first parent is the branch it goes into. It takes
 * a `fetch-depth` of 2. Without --no-renames, a file moved out of the app would only count where it went.
 */
function changedFiles() {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  git('rev-parse', '--verify', 'HEAD^2')
  return git('diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD').split('\0').filter(Boolean)
}
