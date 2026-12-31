import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { resolvePublicAssetUrl } from "../asset-url.js";

export const READING_POSTER_SRC = resolvePublicAssetUrl("media/reading-poster-v1.webp");
export const READING_VIDEO_AV1_SRC = resolvePublicAssetUrl("media/reading-loop-v1.av1.mp4");
export const READING_VIDEO_WEBM_SRC = resolvePublicAssetUrl("media/reading-loop-v1.webm");
export const READING_VIDEO_MP4_SRC = resolvePublicAssetUrl("media/reading-loop-v1.mp4");
/** Ambient pace slowed by 50% relative to source 23.976 fps. */
export const READING_VIDEO_PLAYBACK_RATE = 0.5;

export const READING_LQIP_DATA_URI =
  "data:image/webp;base64,UklGRsIAAABXRUJQVlA4ILYAAAAQBgCdASoYACoAPwFsrk8rJiSiKrgN+WAgCWwAqSeWt+DJ+g+C80clCo9vIJzmu3XHYBA9L7KJlAAA/vDd2T69U+WY9fyS56+p9S+wuzvp39BIHV95II0z9WpmDspwhaN9/G4aVSxp9g3tSBsLfbM8fSN+JJPY+uXhJ2U9XuVEvaatqFq6w+RFceLs3u5mdFf7wPI+uqBdr1QRF4bWqLfsqgEIVehEQws8AFKbvPtaFZvCgIAAAA==";

export interface AmbientVideoGateInput {
  readonly isDesktop: boolean;
  readonly prefersReducedMotion: boolean;
  readonly saveData?: boolean | undefined;
  readonly effectiveType?: string | undefined;
}

export function shouldTreatPlayErrorAsFatal(error: unknown): boolean {
  const name =
    error !== null && typeof error === "object" && "name" in error
      ? String((error as { name?: unknown }).name ?? "")
      : "";
  return name === "NotSupportedError";
}

export function shouldEnableAmbientVideo(input: AmbientVideoGateInput): boolean {
  if (!input.isDesktop || input.prefersReducedMotion || input.saveData === true) {
    return false;
  }
  if (input.effectiveType === "slow-2g" || input.effectiveType === "2g") {
    return false;
  }
  return true;
}

interface NetworkInformationLike {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
  addEventListener?(type: "change", listener: () => void): void;
  removeEventListener?(type: "change", listener: () => void): void;
}

function readNetworkInfo(): NetworkInformationLike | undefined {
  if (typeof navigator === "undefined") {
    return undefined;
  }
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
}

export interface ReadingVideoPanelProps {
  readonly className?: string;
}

export function ReadingVideoPanel({ className = "" }: ReadingVideoPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [posterLoaded, setPosterLoaded] = useState(false);
  const [videoAllowed, setVideoAllowed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [userPaused, setUserPaused] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const desktopMq = window.matchMedia("(min-width: 1024px)");
    const motionMq = window.matchMedia("(prefers-reduced-motion: reduce)");

    const evaluate = () => {
      const conn = readNetworkInfo();
      setVideoAllowed(
        shouldEnableAmbientVideo({
          isDesktop: desktopMq.matches,
          prefersReducedMotion: motionMq.matches,
          saveData: conn?.saveData,
          effectiveType: conn?.effectiveType,
        }),
      );
    };

    evaluate();
    const conn = readNetworkInfo();
    desktopMq.addEventListener("change", evaluate);
    motionMq.addEventListener("change", evaluate);
    conn?.addEventListener?.("change", evaluate);
    return () => {
      desktopMq.removeEventListener("change", evaluate);
      motionMq.removeEventListener("change", evaluate);
      conn?.removeEventListener?.("change", evaluate);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoAllowed || videoFailed) {
      return;
    }

    const applyPlaybackRate = () => {
      video.defaultPlaybackRate = READING_VIDEO_PLAYBACK_RATE;
      video.playbackRate = READING_VIDEO_PLAYBACK_RATE;
    };

    const syncPlayback = () => {
      applyPlaybackRate();
      video.defaultMuted = true;
      video.muted = true;
      if (document.hidden || userPaused) {
        video.pause();
        return;
      }
      if (!video.paused) {
        if (video.readyState >= 2) {
          setVideoReady(true);
        }
        return;
      }
      const playPromise = video.play();
      if (playPromise && typeof playPromise.then === "function") {
        void playPromise
          .then(() => {
            if (!video.paused) {
              setVideoReady(true);
            }
          })
          .catch((error: unknown) => {
            if (shouldTreatPlayErrorAsFatal(error)) {
              setVideoFailed(true);
            }
          });
      }
    };

    syncPlayback();
    video.addEventListener("loadedmetadata", applyPlaybackRate);
    video.addEventListener("loadeddata", syncPlayback);
    video.addEventListener("canplay", syncPlayback);
    document.addEventListener("visibilitychange", syncPlayback);
    window.addEventListener("focus", syncPlayback);
    return () => {
      video.removeEventListener("loadedmetadata", applyPlaybackRate);
      video.removeEventListener("loadeddata", syncPlayback);
      video.removeEventListener("canplay", syncPlayback);
      document.removeEventListener("visibilitychange", syncPlayback);
      window.removeEventListener("focus", syncPlayback);
    };
  }, [userPaused, videoAllowed, videoFailed]);

  const showVideo = videoAllowed && !videoFailed;

  return (
    <div
      className={`relative h-full w-full overflow-hidden rounded-[24px] bg-[#0a2359] ${className}`}
    >
      {/* Layer 1: Instant inline LQIP blur-up (0 network latency) */}
      <div
        aria-hidden="true"
        className="absolute inset-0 scale-105 bg-cover blur-xl transition-opacity duration-500"
        style={{
          backgroundImage: `url("${READING_LQIP_DATA_URI}")`,
          backgroundPosition: "50% 78%",
          opacity: posterLoaded || videoReady ? 0 : 1,
        }}
      />

      {/* Layer 2: Crisp WebP poster (always available for fast paint & fallbacks) */}
      <img
        src={READING_POSTER_SRC}
        alt=""
        aria-hidden="true"
        fetchPriority="high"
        decoding="async"
        onLoad={() => setPosterLoaded(true)}
        className="absolute inset-0 h-full w-full object-cover object-[50%_78%] transition-opacity duration-500"
        style={{ opacity: posterLoaded || videoReady ? 1 : 0 }}
      />

      {/* Layer 3: Progressive multi-codec video (AV1 -> VP9 -> H.264) */}
      {showVideo && (
        <video
          ref={videoRef}
          aria-hidden="true"
          tabIndex={-1}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          poster={READING_POSTER_SRC}
          disablePictureInPicture
          disableRemotePlayback
          onPlaying={() => setVideoReady(true)}
          onError={(event) => {
            if (event.currentTarget.error !== null) {
              setVideoFailed(true);
            }
          }}
          className="absolute inset-0 h-full w-full object-cover object-[50%_78%] transition-opacity duration-700 ease-out"
          style={{ opacity: videoReady ? 1 : 0 }}
        >
          <source src={READING_VIDEO_AV1_SRC} type='video/mp4; codecs="av01.0.05M.08"' />
          <source src={READING_VIDEO_WEBM_SRC} type='video/webm; codecs="vp09.00.31.08"' />
          <source src={READING_VIDEO_MP4_SRC} type='video/mp4; codecs="avc1.42c01f"' />
        </video>
      )}

      {/* Layer 4: Subtle WCAG 2.2.2 pause/play micro-control for >5s looping media */}
      {showVideo && videoReady && (
        <button
          type="button"
          aria-label={userPaused ? "Play background video" : "Pause background video"}
          onClick={() => setUserPaused((paused) => !paused)}
          className="touch-hit lector-video-control absolute right-4 bottom-4 z-10 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full backdrop-blur-sm"
        >
          {userPaused ? (
            <Play size={14} aria-hidden="true" />
          ) : (
            <Pause size={14} aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}
