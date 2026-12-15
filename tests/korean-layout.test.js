const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

function read(relativePath) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8")
}

function readTree(relativePath) {
  const root = path.join(process.cwd(), relativePath)
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const next = path.join(relativePath, entry.name)
    return entry.isDirectory() ? readTree(next) : entry.name.endsWith(".tsx") ? [read(next)] : []
  })
}

test("global text rules keep Korean phrases together and wrap long strings", () => {
  const css = read("app/globals.css")
  assert.match(css, /word-break:\s*keep-all/)
  assert.match(css, /overflow-wrap:\s*break-word/)
  assert.match(css, /white-space:\s*normal/)
})

test("upload Step3 section headers keep normal Korean wrapping", () => {
  const source = read("app/record/upload/step3/page.tsx")
  const css = read("app/record/upload/step3/analysis.module.css")
  assert.match(css, /word-break:\s*keep-all/)
  assert.match(css, /overflow-wrap:\s*anywhere/)
  assert.match(css, /\.header\s*>\s*div\s*\{\s*min-width:\s*0/)
  assert.doesNotMatch(source + css, /break-all/)
})

test("upload Step3 speaking metrics wrap and empty filler locations do not render", () => {
  const source = read("app/record/upload/step3/page.tsx")
  const speech = source.slice(source.indexOf('id="analysis-panel-speech"'), source.indexOf('id="analysis-panel-nonverbal"'))
  const css = read("app/record/upload/step3/analysis.module.css")
  assert.match(css, /\.metrics\s*\{[^}]*minmax\(0,\s*1fr\)/)
  assert.match(css, /@media\s*\(max-width:\s*640px\)/)
  assert.match(speech, /detectedFillers\.length\s*\?/)
  assert.match(speech, /탐지된 필러가 없습니다/)
  assert.doesNotMatch(speech, /truncate|SpeechLineChart/)
})

test("result cards do not use break-all for ordinary Korean text", () => {
  const resultPages = readTree("app/interview-results").join("\n")
  const nonverbalCards = read("app/components/nonverbal/InterviewAnalyzer.tsx")
  assert.doesNotMatch(resultPages, /break-all/)
  assert.doesNotMatch(nonverbalCards, /break-all/)
  assert.match(nonverbalCards, /\[word-break:keep-all\]/)
})

test("long file names use a scoped emergency-wrap rule", () => {
  const source = read("app/resume/page.tsx")
  assert.doesNotMatch(source, /break-all/)
  assert.match(source, /\[overflow-wrap:anywhere\]/)
  assert.match(source, /min-w-0/)
})

test("main goal copy can wrap instead of forcing a narrow card wider", () => {
  const source = read("app/main/_components/InterviewGoalCard.tsx")
  assert.doesNotMatch(source, /sm:whitespace-nowrap/)
  assert.match(source, /\[word-break:keep-all\]/)
  assert.match(source, /min-w-0/)
})

test("long job tables retain an internal horizontal-scroll container", () => {
  const source = read("app/jobs/_components/JobTable.tsx")
  assert.match(source, /overflow-x-auto/)
  assert.match(source, /min-w-\[960px\]/)
})
