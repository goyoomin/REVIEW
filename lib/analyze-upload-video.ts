import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
import type { NonverbalAnalysisSummary, NonverbalVoiceSignals } from "@/lib/nonverbal/metrics";

let browserBundle: Promise<string> | undefined;

function getBrowserBundle() {
  browserBundle ??= build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { createAnalyzers, ensureVideoReady, ensureFiniteVideoDuration, ensureVideoSeekable, analyzeNonverbalSignals } from "./lib/nonverbal/browser-analyzer";
        globalThis.analyzeUploadVideo = async (voice) => {
          const video = document.querySelector("video");
          await ensureVideoReady(video);
          await ensureFiniteVideoDuration(video);
          await ensureVideoSeekable(video);
          const analyzers = await createAnalyzers({ delegate: "CPU" });
          return await analyzeNonverbalSignals(video, analyzers, voice);
        };
      `,
    },
    bundle: true,
    platform: "browser",
    write: false,
    define: {
      "process.env.NEXT_PUBLIC_MEDIAPIPE_TASKS_VERSION": JSON.stringify(process.env.NEXT_PUBLIC_MEDIAPIPE_TASKS_VERSION ?? ""),
      "process.env.NEXT_PUBLIC_MEDIAPIPE_WASM_ROOT": JSON.stringify("/wasm"),
      "process.env.NEXT_PUBLIC_MEDIAPIPE_MODEL_BASE_PATH": JSON.stringify("/models"),
    },
  }).then(result => result.outputFiles[0].text).catch(error => {
    browserBundle = undefined;
    throw error;
  });
  return browserBundle;
}

export async function analyzeUploadVideo(
  buffer: Buffer, contentType: string, voice: NonverbalVoiceSignals, signal: AbortSignal,
): Promise<NonverbalAnalysisSummary> {
  const bundle = await getBrowserBundle();
  signal.throwIfAborted();
  const browser = await chromium.launch({ headless: true, timeout: 30_000 });
  const abort = () => { void browser.close().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    const page = await browser.newPage();
    const origin = "http://127.0.0.1:27183";
    await page.route("**/*", async route => {
      if (new URL(route.request().url()).origin !== origin) return route.abort();
      if (route.request().url() === `${origin}/`) {
        return route.fulfill({ contentType: "text/html", body: '<video src="/video" preload="auto" muted></video>' });
      }
      const asset = new URL(route.request().url()).pathname.match(/^\/models\/(face_landmarker|pose_landmarker|gesture_recognizer)\.task$/);
      if (asset) return route.fulfill({ path: resolve("public", "models", asset[1] + ".task"), contentType: "application/octet-stream" });
      const wasm = new URL(route.request().url()).pathname.match(/^\/wasm\/(vision_wasm_(?:[a-z]+_)?internal\.(?:js|wasm))$/);
      if (wasm) return route.fulfill({
        path: resolve("node_modules", "@mediapipe", "tasks-vision", "wasm", wasm[1]),
        contentType: wasm[1].endsWith(".wasm") ? "application/wasm" : "text/javascript",
      });
      if (route.request().url() !== `${origin}/video`) return route.abort();
      const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? "");
      if (!range) return route.fulfill({ contentType, body: buffer, headers: { "accept-ranges": "bytes" } });
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : buffer.length - 1, buffer.length - 1);
      if (start > end) return route.fulfill({ status: 416, headers: { "content-range": `bytes */${buffer.length}` } });
      return route.fulfill({
        status: 206, contentType, body: buffer.subarray(start, end + 1),
        headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${buffer.length}` },
      });
    });
    await page.goto(`${origin}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.addScriptTag({ content: bundle });
    return await page.evaluate(input => {
      const browserScope = globalThis as unknown as {
        analyzeUploadVideo: (voice: NonverbalVoiceSignals) => Promise<NonverbalAnalysisSummary>;
      };
      return browserScope.analyzeUploadVideo(input);
    }, voice);
  } finally {
    signal.removeEventListener("abort", abort);
    await browser.close();
  }
}
