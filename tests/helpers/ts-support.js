const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")

module.exports = function installTsSupport() {
  if (global.__reviewTsSupportInstalled) return
  global.__reviewTsSupportInstalled = true

  const originalResolveFilename = Module._resolveFilename
  Module._resolveFilename = function resolveFilename(request, parent, isMain, options) {
    if (request === "server-only") {
      return path.join(__dirname, "server-only-stub.js")
    }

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
