const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")

process.env.MONGODB_URI ||= "mongodb://127.0.0.1:27017/REVIEW_TEST"

function installTsSupport() {
  if (global.__reviewTsSupportInstalled) return
  global.__reviewTsSupportInstalled = true

  const originalResolveFilename = Module._resolveFilename
  Module._resolveFilename = function resolveFilename(request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      const basePath = path.join(process.cwd(), request.slice(2))
      for (const suffix of ["", ".ts", ".tsx", ".js"]) {
        const candidate = `${basePath}${suffix}`
        if (fs.existsSync(candidate)) return candidate
      }
    }

    return originalResolveFilename.call(this, request, parent, isMain, options)
  }

  require.extensions[".ts"] = function compileTs(mod, filename) {
    const source = fs.readFileSync(filename, "utf8")
    const output = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
      fileName: filename,
    }).outputText

    mod._compile(output, filename)
  }
}

installTsSupport()

const { validateJobPosting } = require("@/lib/jobs/normalization/validateJob")
const { buildJobDuplicateQuery } = require("@/lib/jobs/persistence/upsertJob")

test("validateJobPosting normalizes official company job payload", () => {
  const result = validateJobPosting({
    provider: "GREENHOUSE",
    sourceName: "Greenhouse",
    sourceUrl: "https://boards.greenhouse.io/example/jobs/123?utm_source=x",
    externalId: "123",
    companyName: "Example Co",
    companyDomain: "Example.COM",
    title: " Backend Engineer ",
    jobCategory: "Engineering",
    employmentType: "Full-time",
    experienceLevel: "Junior",
    recruitmentType: "",
    location: "Seoul",
    responsibilities: [" Build APIs ", "", "Own services"],
    requirements: ["TypeScript", "Node.js"],
    preferredQualifications: [],
    skills: ["TypeScript", "MongoDB"],
    descriptionText: "<p>Build reliable APIs.</p>",
    postedAt: "2026-07-01",
    deadline: "2026-08-31",
    status: "ACTIVE",
    applicationUrl: "https://boards.greenhouse.io/example/jobs/123?gh_src=test",
  })

  assert.equal(result.ok, true)
  assert.equal(result.job.companyDomain, "example.com")
  assert.equal(result.job.normalizedSourceUrl, "https://boards.greenhouse.io/example/jobs/123")
  assert.equal(result.job.applicationUrl, "https://boards.greenhouse.io/example/jobs/123")
  assert.deepEqual(result.job.responsibilities, ["Build APIs", "Own services"])
  assert.match(result.job.contentHash, /^[a-f0-9]{64}$/)
})

test("validateJobPosting rejects missing official source URL", () => {
  const result = validateJobPosting({
    provider: "GREENHOUSE",
    sourceName: "Greenhouse",
    sourceUrl: "",
    companyName: "Example Co",
    title: "Backend Engineer",
    responsibilities: [],
    requirements: [],
    preferredQualifications: [],
    skills: [],
    status: "ACTIVE",
  })

  assert.equal(result.ok, false)
  assert.ok(result.errors.includes("sourceUrl is invalid"))
})

test("buildJobDuplicateQuery prefers provider external id and keeps URL fallback", () => {
  const query = buildJobDuplicateQuery({
    provider: "LEVER",
    externalId: "abc",
    normalizedSourceUrl: "https://jobs.lever.co/example/abc",
  })

  assert.deepEqual(query, {
    $or: [
      { provider: "LEVER", externalId: "abc" },
      { normalizedSourceUrl: "https://jobs.lever.co/example/abc" },
    ],
  })
})

test("buildJobDuplicateQuery uses normalized URL when external id is absent", () => {
  const query = buildJobDuplicateQuery({
    provider: "HTML",
    externalId: "",
    normalizedSourceUrl: "https://example.com/careers/backend",
  })

  assert.deepEqual(query, {
    normalizedSourceUrl: "https://example.com/careers/backend",
  })
})
