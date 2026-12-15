const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")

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

const { extractJsonLdJobPostings } = require("@/lib/jobs/collectors/jsonLd")

test("extractJsonLdJobPostings converts JobPosting JSON-LD into normalized jobs", () => {
  const html = `
    <html>
      <head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "JobPosting",
            "title": "Backend Engineer",
            "datePosted": "2026-07-01",
            "validThrough": "2026-08-31T23:59:59+09:00",
            "employmentType": "FULL_TIME",
            "description": "<p>Build APIs with TypeScript.</p>",
            "hiringOrganization": {
              "@type": "Organization",
              "name": "Example Co",
              "sameAs": "https://example.com"
            },
            "jobLocation": {
              "@type": "Place",
              "address": {
                "addressLocality": "Seoul",
                "addressCountry": "KR"
              }
            },
            "identifier": {
              "@type": "PropertyValue",
              "value": "backend-1"
            }
          }
        </script>
      </head>
      <body></body>
    </html>
  `

  const jobs = extractJsonLdJobPostings(html, {
    companyName: "Fallback Co",
    companyDomain: "example.com",
    careerPageUrl: "https://example.com/careers/backend",
  }, "https://example.com/careers/backend")

  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].provider, "JSON_LD")
  assert.equal(jobs[0].companyName, "Example Co")
  assert.equal(jobs[0].title, "Backend Engineer")
  assert.equal(jobs[0].externalId, "backend-1")
  assert.equal(jobs[0].location, "Seoul")
  assert.equal(jobs[0].country, "KR")
  assert.match(jobs[0].descriptionText, /Build APIs/)
})
