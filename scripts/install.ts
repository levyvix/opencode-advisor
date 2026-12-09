#!/usr/bin/env bun
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "fs"
import { dirname, join } from "path"
import { fileURLToPath } from "url"

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const PKG = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"))
const VERSION = PKG.version
const OPENCODE_DIR = join(process.env.HOME!, ".config", "opencode")
const PLUGINS_DIR = join(OPENCODE_DIR, "plugins")

// V2 discovers local plugins as directories containing `index.ts` (or `server.ts`).
type Target = {
  id: string
  src: string
  dir: string
}

const TARGETS: Target[] = [
  { id: "advisor", src: join(ROOT, "src", "advisor.ts"), dir: join(PLUGINS_DIR, "advisor") },
]

function dest(target: Target) {
  return join(target.dir, "index.ts")
}

function ensureDir(path: string) {
  if (!existsSync(path)) mkdirSync(path, { recursive: true })
}

function checkStatus(target: Target) {
  const file = dest(target)
  if (!existsSync(file)) return "missing"
  const installed = readFileSync(file, "utf-8")
  const source = readFileSync(target.src, "utf-8")
  return installed === source ? "current" : "stale"
}

function showStatus() {
  const header = `Plugin          Status     Version`
  console.log(header)
  console.log("─".repeat(header.length))
  for (const target of TARGETS) {
    const status = checkStatus(target)
    const label = status === "missing" ? "not installed" : status === "current" ? "current ✓" : "outdated !"
    console.log(`${target.id.padEnd(16)} ${label.padEnd(10)} ${VERSION}`)
  }
}

function install(target: Target) {
  ensureDir(target.dir)
  console.log(`Installing ${target.id} v${VERSION}...`)
  copyFileSync(target.src, dest(target))
  console.log(`  ${target.id} → ${dest(target)}`)
}

function remove(target: Target) {
  const file = dest(target)
  if (existsSync(file)) {
    unlinkSync(file)
    console.log(`  removed ${file}`)
  }
}

function ask(question: string): Promise<boolean> {
  return new Promise((resolve) => {
    process.stdout.write(`${question} [y/N] `)
    const onData = (data: Buffer) => {
      process.stdin.off("data", onData)
      process.stdin.pause()
      const answer = data.toString().trim().toLowerCase()
      resolve(answer === "y" || answer === "yes")
    }
    process.stdin.resume()
    process.stdin.once("data", onData)
  })
}

async function interactive() {
  console.log(`\nOpenCode Plugins Installer v${VERSION}\n`)

  showStatus()
  console.log()

  for (const target of TARGETS) {
    const status = checkStatus(target)
    if (status === "missing") {
      if (await ask(`Install ${target.id}?`)) install(target)
    } else if (status === "stale") {
      if (await ask(`Upgrade ${target.id} (source has changed)?`)) install(target)
    } else {
      console.log(`${target.id}: up to date`)
    }
  }

  console.log("\nDone.")
}

const args = process.argv.slice(2)

if (args.includes("--help")) {
  console.log(`
Usage: bun run setup [flags] [plugin]

Flags:
  (no args)          Interactive mode — shows status, prompts for actions
  <plugin>           Install/upgrade a specific plugin (advisor | btw)
  --all              Install/upgrade all plugins
  --remove <plugin>  Remove a plugin
  --status           Show installed plugin status
  --help             Show this help
`)
  process.exit(0)
}

if (args.includes("--status")) {
  showStatus()
  process.exit(0)
}

const removeIdx = args.indexOf("--remove")
if (removeIdx >= 0) {
  const id = args[removeIdx + 1]
  const target = TARGETS.find((x) => x.id === id)
  if (!target) {
    console.error(`Unknown plugin: ${id}`)
    process.exit(1)
  }
  remove(target)
  process.exit(0)
}

if (args.includes("--all")) {
  for (const target of TARGETS) install(target)
  process.exit(0)
}

const named = args.filter((a) => !a.startsWith("--"))
if (named.length > 0) {
  for (const id of named) {
    const target = TARGETS.find((x) => x.id === id)
    if (!target) {
      console.error(`Unknown plugin: ${id}`)
      process.exit(1)
    }
    install(target)
  }
  process.exit(0)
}

await interactive()
