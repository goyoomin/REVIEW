export const MEDIAPIPE_TASKS_VERSION =
  process.env.NEXT_PUBLIC_MEDIAPIPE_TASKS_VERSION?.trim() || "0.10.34";

export const MEDIAPIPE_WASM_ROOT =
  process.env.NEXT_PUBLIC_MEDIAPIPE_WASM_ROOT?.trim() ||
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_TASKS_VERSION}/wasm`;

const MEDIAPIPE_MODEL_BASE_PATH = (
  process.env.NEXT_PUBLIC_MEDIAPIPE_MODEL_BASE_PATH?.trim() || "/models"
).replace(/\/+$/, "");

export const MEDIAPIPE_MODEL_PATHS = {
  face: `${MEDIAPIPE_MODEL_BASE_PATH}/face_landmarker.task`,
  pose: `${MEDIAPIPE_MODEL_BASE_PATH}/pose_landmarker.task`,
  gesture: `${MEDIAPIPE_MODEL_BASE_PATH}/gesture_recognizer.task`,
} as const;
