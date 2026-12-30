import { useEffect, useRef, useState } from 'react';
import { AmbientWaveBackground } from './AmbientWaveBackground';

export type AmbientMediaVariant = 'landing' | 'auth' | 'workspace';

interface AmbientMediaBackgroundProps {
  variant?: AmbientMediaVariant;
  /** Both Dark and Light modes share the same cinematic video source; Light mode transforms it into a daylight silver-pearl treatment. Canvas waves render only as automatic fallback. */
  theme?: 'dark' | 'light';
  fixed?: boolean;
  className?: string;
}

/**
 * Approved ONLY for local/private development preview (Option B) to match the
 * supplied Vesper.ai agent-wave.html visual reference.
 * PRODUCTION NOTICE: Replace via VITE_BG_VIDEO_URL with a licensed, owned asset
 * before any public/production deployment.
 */
export const DEV_PREVIEW_REFERENCE_VIDEO_URL =
  'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260818_072341_50851634-bbc3-4c33-9acc-7647d4db44aa.mp4';

const GRAIN_PATTERN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

export function resolveBackgroundVideoUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_BG_VIDEO_URL === 'string'
      ? import.meta.env.VITE_BG_VIDEO_URL.trim()
      : '';

  if (configured && (/^https:\/\//i.test(configured) || /^\/(?!\/)/.test(configured))) {
    return configured;
  }

  return DEV_PREVIEW_REFERENCE_VIDEO_URL;
}

interface ConnectionLike {
  saveData?: boolean;
  effectiveType?: string;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

function readEnvironmentConstraints(): {
  reducedMotion: boolean;
  isMobile: boolean;
  saveData: boolean;
} {
  if (typeof window === 'undefined') {
    return { reducedMotion: false, isMobile: false, saveData: false };
  }

  const reducedMotion =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

  const isMobile =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false;

  const nav = navigator as Navigator & { connection?: ConnectionLike };
  const conn = nav.connection;
  const saveData =
    Boolean(conn?.saveData) ||
    conn?.effectiveType === 'slow-2g' ||
    conn?.effectiveType === '2g';

  return { reducedMotion, isMobile, saveData };
}

export function AmbientMediaBackground({
  variant = 'landing',
  theme = 'dark',
  fixed = true,
  className = '',
}: AmbientMediaBackgroundProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [envFlags, setEnvFlags] = useState(readEnvironmentConstraints);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  const videoSrc = resolveBackgroundVideoUrl();

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const syncFlags = () => setEnvFlags(readEnvironmentConstraints());
    syncFlags();

    const motionMql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const mobileMql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(max-width: 767px)')
        : null;
    const nav = navigator as Navigator & { connection?: ConnectionLike };

    motionMql?.addEventListener('change', syncFlags);
    mobileMql?.addEventListener('change', syncFlags);
    nav.connection?.addEventListener?.('change', syncFlags);

    return () => {
      motionMql?.removeEventListener('change', syncFlags);
      mobileMql?.removeEventListener('change', syncFlags);
      nav.connection?.removeEventListener?.('change', syncFlags);
    };
  }, []);

  const isLight = theme === 'light';

  // Same video source & lifecycle across both Light and Dark themes;
  // only disabled when accessibility, mobile viewport, Data Saver, or playback constraints apply.
  const shouldEnableVideo =
    Boolean(videoSrc) &&
    !envFlags.reducedMotion &&
    !envFlags.isMobile &&
    !envFlags.saveData &&
    !videoFailed;

  // Reset ready flag if playback conditions disable video
  useEffect(() => {
    if (!shouldEnableVideo) {
      setVideoReady(false);
    }
  }, [shouldEnableVideo]);

  // Manage safe autoplay, tab-visibility pause/resume, and autoplay rejection fallback
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!shouldEnableVideo) {
      video.pause();
      return;
    }

    let cancelled = false;

    const attemptPlay = () => {
      if (cancelled || document.hidden) return;
      try {
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch((err: unknown) => {
            if (cancelled) return;
            const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : '';
            // Ignore AbortError caused by quick unmount/pause; fall back cleanly on autoplay denial
            if (name !== 'AbortError') {
              setVideoFailed(true);
            }
          });
        }
      } catch {
        setVideoFailed(true);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        video.pause();
      } else {
        attemptPlay();
      }
    };

    if (video.readyState >= 2) {
      setVideoReady(true);
    }
    attemptPlay();

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      video.pause();
    };
  }, [shouldEnableVideo]);

  // Fallback canvas renders ONLY when video is disabled (reduced-motion/mobile/Data Saver/error)
  // or while the video stream is still buffering.
  const showFallbackCanvas = !shouldEnableVideo || !videoReady;

  const targetVideoOpacity = isLight
    ? variant === 'workspace'
      ? 0.26
      : variant === 'auth'
        ? 0.34
        : 0.38
    : variant === 'workspace'
      ? 0.42
      : variant === 'auth'
        ? 0.82
        : 1;

  const videoFilter = isLight
    ? variant === 'workspace'
      ? 'invert(1) saturate(0.16) contrast(1.14) brightness(1.06)'
      : 'invert(1) saturate(0.18) contrast(1.18) brightness(1.05)'
    : variant === 'workspace'
      ? 'brightness(0.72) contrast(1.08)'
      : 'none';

  const scrimStyle = isLight
    ? variant === 'workspace'
      ? {
          backgroundImage:
            'radial-gradient(ellipse 82% 58% at 50% 44%, rgba(255, 255, 255, 0.28) 0%, rgba(238, 242, 248, 0) 72%), linear-gradient(180deg, rgba(255, 255, 255, 0.42) 0%, rgba(246, 248, 252, 0.16) 46%, rgba(232, 238, 248, 0.44) 100%)',
        }
      : {
          backgroundImage:
            'radial-gradient(ellipse 80% 56% at 50% 44%, rgba(255, 255, 255, 0.22) 0%, rgba(238, 242, 248, 0) 72%), linear-gradient(180deg, rgba(255, 255, 255, 0.32) 0%, rgba(246, 248, 252, 0.10) 50%, rgba(232, 238, 248, 0.36) 100%)',
        }
    : variant === 'workspace'
      ? {
          backgroundImage:
            'linear-gradient(180deg, rgba(7, 9, 14, 0.56) 0%, rgba(7, 9, 14, 0.64) 55%, rgba(5, 6, 10, 0.78) 100%)',
        }
      : variant === 'auth'
        ? {
            backgroundImage:
              'radial-gradient(circle at 50% 45%, rgba(6, 8, 13, 0.44) 0%, rgba(0, 0, 0, 0.82) 100%)',
          }
        : {
            backgroundImage:
              'linear-gradient(180deg, rgba(0, 0, 0, 0.24) 0%, rgba(0, 0, 0, 0.06) 48%, rgba(0, 0, 0, 0.52) 100%)',
          };

  const grainOpacityClass = isLight
    ? 'opacity-[0.015]'
    : variant === 'workspace'
      ? 'opacity-[0.025]'
      : 'opacity-[0.048]';

  const modeAttr =
    shouldEnableVideo && videoReady
      ? 'video'
      : envFlags.reducedMotion
        ? 'reduced-motion-fallback'
        : 'fallback-canvas';

  return (
    <div
      aria-hidden="true"
      data-ambient-variant={variant}
      data-ambient-theme={theme}
      data-ambient-mode={modeAttr}
      data-ambient-video-enabled={shouldEnableVideo ? 'true' : 'false'}
      className={`${fixed ? 'fixed' : 'absolute'} inset-0 z-0 overflow-hidden pointer-events-none select-none transition-colors duration-300 ease-out ${
        isLight ? 'bg-[#eef2f8]' : 'bg-black'
      } ${className}`}
    >
      {showFallbackCanvas && (
        <AmbientWaveBackground
          fixed={false}
          theme={theme}
          className={
            isLight
              ? variant === 'workspace'
                ? 'opacity-90'
                : 'opacity-100'
              : variant === 'workspace'
                ? 'opacity-40'
                : variant === 'auth'
                  ? 'opacity-85'
                  : 'opacity-100'
          }
        />
      )}

      {shouldEnableVideo && (
        <video
          ref={videoRef}
          src={videoSrc}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          tabIndex={-1}
          disablePictureInPicture
          aria-hidden="true"
          onLoadedData={() => setVideoReady(true)}
          onCanPlay={() => setVideoReady(true)}
          onError={() => setVideoFailed(true)}
          style={{
            opacity: videoReady ? targetVideoOpacity : 0,
            filter: videoFilter,
          }}
          className="absolute inset-0 h-full w-full object-cover transition-[opacity,filter] duration-500 ease-out"
        />
      )}

      <div
        className="absolute inset-0 transition-opacity duration-300 ease-out"
        style={scrimStyle}
      />

      <div
        className={`absolute inset-0 transition-opacity duration-300 ease-out ${grainOpacityClass}`}
        style={{ backgroundImage: GRAIN_PATTERN }}
      />
    </div>
  );
}
