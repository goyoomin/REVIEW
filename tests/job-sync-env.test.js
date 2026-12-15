const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { execFileSync } = require("node:child_process")

// Each child gets an isolated environment and temporary project directory.
// Only the env loader is real: sync and mongoose are stubs, so no DB is accessed.
function runScriptFixture() {
  const assert = require("node:assert/strict")
  const fs = require("node:fs")
  const vm = require("node:vm")
  const [root, fixtureJson] = process.argv.slice(1)
  const fixture = JSON.parse(fixtureJson)
  const ts = require(root + "/node_modules/typescript")
  const source = fs.readFileSync(root + "/scripts/sync-company-jobs.ts", "utf8")
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText
  const scriptProcess = { env: process.env, cwd: () => process.cwd(), exitCode: 0 }
  const errors = []
  let syncLoaded = false
  let syncCalled = false
  let disconnected = false
  const completion = vm.runInNewContext(compiled, {
    exports: {},
    process: scriptProcess,
    console: { log() {}, error: (message) => errors.push(JSON.parse(message)) },
    require(name) {
      if (name === "@next/env") return require(root + "/node_modules/@next/env")
      if (name === "mongoose") return { disconnect: async () => { disconnected = true } }
      if (name === "@/lib/jobs/sync/syncAllCompanies") {
        syncLoaded = true
        return { syncAllCompanyJobs: async () => {
          syncCalled = true
          assert.equal(process.env.MONGODB_URI, fixture.expectedUri)
          assert.equal(process.env.MONGODB_DB_NAME, fixture.expectedDb)
          return { status: "SUCCESS" }
        } }
      }
      throw new Error("Unexpected module: " + name)
    },
  })
  completion.then(() => {
    assert.equal(disconnected, true)
    assert.equal(syncLoaded, !fixture.missing)
    assert.equal(syncCalled, !fixture.missing)
    assert.equal(scriptProcess.exitCode, fixture.missing ? 1 : 0)
    if (fixture.missing) {
      assert.equal(errors.length, 1)
      assert.deepEqual(errors[0], {
        status: "FAILED",
        error: "MONGODB_URI is required. Set the GitHub Actions repository secret or local .env.local.",
      })
    } else {
      assert.deepEqual(errors, [])
    }
  }).catch(() => {
    // Keep even fixture connection strings out of test output on failure.
    console.error("Environment fixture assertions failed")
    process.exitCode = 1
  })
}

function checkFixture(fixture) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "job-sync-env-"))
  try {
    if (fixture.local) fs.writeFileSync(path.join(directory, ".env.local"), fixture.local)
    execFileSync(process.execPath, [
      "-e", `(${runScriptFixture.toString()})()`,
      path.resolve(__dirname, ".."), JSON.stringify(fixture),
    ], {
      cwd: directory,
      env: { SystemRoot: process.env.SystemRoot, NODE_ENV: "production", ...fixture.env },
      stdio: "pipe",
    })
  } finally {
    assert.equal(path.dirname(directory), os.tmpdir())
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

test("job sync accepts Actions environment variables without an env file", () => {
  checkFixture({
    env: { MONGODB_URI: "mongodb://ci.invalid/fixture", MONGODB_DB_NAME: "ci_fixture" },
    expectedUri: "mongodb://ci.invalid/fixture", expectedDb: "ci_fixture",
  })
})

test("job sync keeps injected variables ahead of local env files", () => {
  checkFixture({
    env: { MONGODB_URI: "mongodb://ci.invalid/fixture", MONGODB_DB_NAME: "ci_fixture" },
    local: "MONGODB_URI=mongodb://local.invalid/fixture\nMONGODB_DB_NAME=local_fixture\n",
    expectedUri: "mongodb://ci.invalid/fixture", expectedDb: "ci_fixture",
  })
})

test("job sync still loads local env files when variables are not injected", () => {
  checkFixture({
    local: "MONGODB_URI=mongodb://local.invalid/fixture\nMONGODB_DB_NAME=local_fixture\n",
    expectedUri: "mongodb://local.invalid/fixture", expectedDb: "local_fixture",
  })
})

test("job sync reports missing configuration before loading sync code", () => {
  checkFixture({ missing: true })
})

test("job sync rejects an empty or whitespace-only Actions secret", () => {
  checkFixture({ env: { MONGODB_URI: "" }, missing: true })
  checkFixture({ env: { MONGODB_URI: "   " }, missing: true })
})
