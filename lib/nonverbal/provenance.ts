import { ANALYSIS_VERSIONS } from "@/lib/analysis/versions";
import {
  MEDIAPIPE_MODEL_PATHS, MEDIAPIPE_TASKS_VERSION, MEDIAPIPE_WASM_ROOT,
  NONVERBAL_ANALYSIS_VERSION, NONVERBAL_SAMPLING_POLICY, NONVERBAL_CONFIG,
  MEDIAPIPE_DEFAULT_DELEGATE,
} from "@/lib/nonverbal/constants";

async function sha256(value: string) {
  try {
    if (!globalThis.crypto?.subtle) return "unknown";
    const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  } catch { return "unknown"; }
}

async function assetId(value: string) {
  try {
    const remote = /^https?:\/\//i.test(value);
    const url = new URL(value, "https://local.invalid");
    // Credentials, signatures and query parameters must never enter diagnostics.
    const safeLocator = (remote ? url.origin : "") + url.pathname;
    return { location: remote ? "remote" : "local", locatorSha256: await sha256(safeLocator), binaryVersion: "unknown" };
  } catch { return { location: "unknown", locatorSha256: "unknown", binaryVersion: "unknown" }; }
}

/** Small configuration hashes only; the video is never hashed/copied in the browser.
 * Reports the browser bundle's configuration, not a server-verified model binary.
 */
export async function nonverbalClientProvenance() {
  const assets = Object.fromEntries(await Promise.all(Object.entries({ ...MEDIAPIPE_MODEL_PATHS, wasm: MEDIAPIPE_WASM_ROOT })
    .map(async ([key, path]) => [key, await assetId(path)])));
  return {
    codeVersion: NONVERBAL_ANALYSIS_VERSION, tasksVersion: MEDIAPIPE_TASKS_VERSION,
    tasksVersionSource: "configured_wasm_tasks_version", javascriptPackageVersion: "unknown",
    samplingVersion: ANALYSIS_VERSIONS.sampling,
    samplingPolicy: NONVERBAL_SAMPLING_POLICY, samplingConfig: NONVERBAL_CONFIG.sampling,
    configSha256: await sha256(JSON.stringify({ policy: NONVERBAL_SAMPLING_POLICY, analysis: NONVERBAL_CONFIG })),
    delegate: MEDIAPIPE_DEFAULT_DELEGATE, runningMode: "VIDEO", assets,
  };
}
