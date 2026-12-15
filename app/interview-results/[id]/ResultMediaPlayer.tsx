"use client"

import { useEffect, useRef, useState } from "react"

import { getAudioBlobForRecord, getLatestAudioBlob } from "@/lib/client-audio-store"
import { resolveMediaDuration } from "@/lib/client/media-duration"
import {
  isAudioMediaSource,
  isRemoteHttpUrl,
  isVideoMediaSource,
  MEDIA_MIME_PREFIX,
} from "@/lib/config/media"

const STORAGE_KEY = "record:latest_stt"
const STORAGE_KEY_FALLBACK = "record:latest_stt_backup"

type SavedStt = {
  fileName?: string
  recordId?: string | null
}

export default function ResultMediaPlayer({
  recordId,
  fileName,
  fileUrl,
  seekToSeconds,
  seekRequestId = 0,
  onPlaybackTime,
}: {
  recordId: string
  fileName: string
  fileUrl: string
  seekToSeconds?: number | null
  seekRequestId?: number
  onPlaybackTime?: (seconds: number) => void
}) {
  const normalizedFileUrl = fileUrl.trim()
  const [fallbackUrl, setFallbackUrl] = useState("")
  const [fallbackMimeType, setFallbackMimeType] = useState("")
  const [isLoadingFallback, setIsLoadingFallback] = useState(() => !fileUrl.trim())
  const [playbackError, setPlaybackError] = useState("")
  const [useFallbackSource, setUseFallbackSource] = useState(false)
  const mediaRef = useRef<HTMLMediaElement | null>(null)
  const [isPreparingTimeline, setIsPreparingTimeline] = useState(true)

  useEffect(() => {
    setUseFallbackSource(false)
  }, [recordId, fileName, normalizedFileUrl])

  useEffect(() => {
    let objectUrl = ""
    let ignore = false

    setFallbackUrl("")
    setFallbackMimeType("")
    setPlaybackError("")

    if (normalizedFileUrl) {
      setIsLoadingFallback(false)
      return
    }

    const load = async () => {
      setIsLoadingFallback(true)

      try {
        const normalizedRecordId = recordId.trim()
        let blob = normalizedRecordId ? await getAudioBlobForRecord(normalizedRecordId) : null

        if (!blob) {
          const raw =
            sessionStorage.getItem(STORAGE_KEY) || localStorage.getItem(STORAGE_KEY_FALLBACK)
          const saved = raw ? (JSON.parse(raw) as SavedStt) : null
          const savedRecordId = (saved?.recordId ?? "").trim()
          const canUseLatestFallback =
            Boolean(savedRecordId && normalizedRecordId && savedRecordId === normalizedRecordId)

          if (!canUseLatestFallback) {
            return
          }

          blob = await getLatestAudioBlob()
        }

        const mimeType = blob?.type || ""
        const looksPlayable =
          mimeType.startsWith(MEDIA_MIME_PREFIX.video) ||
          mimeType.startsWith(MEDIA_MIME_PREFIX.audio) ||
          isVideoMediaSource(fileName) ||
          isAudioMediaSource(fileName)

        if (!blob || !looksPlayable) {
          return
        }

        objectUrl = URL.createObjectURL(blob)
        if (!ignore) {
          setFallbackUrl(objectUrl)
          setFallbackMimeType(mimeType)
        }
      } catch (error) {
        console.warn("[ResultMediaPlayer] IndexedDB fallback load failed", error)
      } finally {
        if (!ignore) {
          setIsLoadingFallback(false)
        }
      }
    }

    void load()

    return () => {
      ignore = true
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [recordId, fileName, normalizedFileUrl])

  const resolvedUrl =
    normalizedFileUrl && !useFallbackSource ? normalizedFileUrl : fallbackUrl || normalizedFileUrl
  const isRemoteMedia = isRemoteHttpUrl(resolvedUrl)
  const isVideo =
    isVideoMediaSource(fileName, resolvedUrl) || fallbackMimeType.startsWith(MEDIA_MIME_PREFIX.video)
  const isAudio =
    isAudioMediaSource(fileName, resolvedUrl) || fallbackMimeType.startsWith(MEDIA_MIME_PREFIX.audio)
  const placeholderIsAudio = isAudioMediaSource(fileName, normalizedFileUrl)

  useEffect(() => {
    const media = mediaRef.current
    if (!media || !resolvedUrl || playbackError) return
    const controller = new AbortController()
    setIsPreparingTimeline(true)
    void resolveMediaDuration(media, controller.signal).catch(() => {
      // Keep native playback available if metadata cannot be recovered.
    }).finally(() => {
      if (!controller.signal.aborted) setIsPreparingTimeline(false)
    })
    return () => controller.abort()
  }, [resolvedUrl, playbackError])

  useEffect(() => {
    if (isPreparingTimeline) return
    if (typeof seekToSeconds !== "number" || !Number.isFinite(seekToSeconds)) {
      return
    }

    const media = mediaRef.current
    if (!media) {
      return
    }

    try {
      media.currentTime = Math.max(0, seekToSeconds)
    } catch (error) {
      console.warn("[ResultMediaPlayer] seek failed", { recordId, seekToSeconds, error })
    }
  }, [recordId, resolvedUrl, seekToSeconds, seekRequestId, isPreparingTimeline])

  const handlePlaybackError = (message: string) => {
    if (process.env.NODE_ENV !== "production") {
      console.error("[ResultMediaPlayer] playback error", {
        recordId,
        fileName,
        fileUrl: normalizedFileUrl,
        fallbackUrl,
        message,
      })
    }

    if (normalizedFileUrl && fallbackUrl && !useFallbackSource) {
      setUseFallbackSource(true)
      return
    }

    setPlaybackError(message)
  }

  const retryPlayback = () => {
    setPlaybackError("")
    setUseFallbackSource(false)
  }

  const renderPlaceholder = (
    title: string,
    description: string,
    label: string,
    showRetry?: boolean
  ) => (
    <div className="flex aspect-video flex-col justify-between bg-[linear-gradient(145deg,#0D1512_0%,#18241E_55%,#24332A_100%)] p-6 text-white">
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 rounded-full bg-[#FF6B6B]" />
        <span className="h-3 w-3 rounded-full bg-[#FFD166]" />
        <span className="h-3 w-3 rounded-full bg-[#4DDBA0]" />
      </div>

      <div>
        <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/55">{label}</p>
        <h2 className="mt-3 text-[24px] font-bold tracking-[-0.03em]">{title}</h2>
        <p className="mt-3 max-w-[560px] text-[13px] leading-6 text-white/65">{description}</p>
        {showRetry ? (
          <button
            type="button"
            onClick={retryPlayback}
            className="mt-4 inline-flex rounded-[10px] border border-action-secondary bg-action-secondary px-3 py-2 text-[12px] font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80"
          >
            다시 시도
          </button>
        ) : null}
      </div>
    </div>
  )

  if (resolvedUrl && playbackError) {
    return renderPlaceholder(
      "저장된 면접 영상을 불러오지 못했습니다.",
      playbackError,
      "Playback Error",
      true
    )
  }

  if (resolvedUrl) {
    if (isAudio && !isVideo) {
      return (<>
        {isPreparingTimeline ? <p role="status" className="p-3 text-[13px] text-white">음성을 재생할 준비를 하고 있습니다.</p> : null}
        <audio
          onTimeUpdate={event => onPlaybackTime?.(event.currentTarget.currentTime)}
          ref={(node) => {
            mediaRef.current = node
          }}
          controls={!isPreparingTimeline}
          aria-busy={isPreparingTimeline}
          preload="metadata"
          crossOrigin={isRemoteMedia ? "anonymous" : undefined}
          onError={() => {
            handlePlaybackError("오디오 파일에 접근할 수 없습니다.")
          }}
          className="w-full"
          src={resolvedUrl}
        /></>
      )
    }

    return (<>
      {isPreparingTimeline ? <p role="status" className="p-3 text-[13px] text-white">영상을 재생할 준비를 하고 있습니다.</p> : null}
      <video
        onTimeUpdate={event => onPlaybackTime?.(event.currentTarget.currentTime)}
        ref={(node) => {
          mediaRef.current = node
        }}
        controls={!isPreparingTimeline}
        aria-busy={isPreparingTimeline}
        preload="metadata"
        playsInline
        crossOrigin={isRemoteMedia ? "anonymous" : undefined}
        onError={() => {
          handlePlaybackError(
            "영상을 재생할 수 없습니다. 연결 상태를 확인하고 다시 시도해 주세요. 답변 원문은 계속 확인할 수 있습니다."
          )
        }}
        className="aspect-video w-full bg-black object-contain"
        src={resolvedUrl}
      >
        Your browser does not support the video tag.
      </video></>
    )
  }

  if (isLoadingFallback) {
    return renderPlaceholder(
      "저장된 면접 영상을 확인하고 있습니다.",
      "이 브라우저에 보관된 원본 파일을 확인하고 있습니다.",
      placeholderIsAudio ? "Audio Loading" : "Video Loading"
    )
  }

  return renderPlaceholder(
    placeholderIsAudio ? "저장된 면접 오디오를 불러오지 못했습니다." : "영상 URL이 저장되지 않았습니다.",
    "이 기록에서 재생할 원본 파일을 찾지 못했습니다. 질문별 답변 원문으로 복습할 수 있습니다.",
    placeholderIsAudio ? "Audio Missing" : "Video Missing",
    true
  )
}
