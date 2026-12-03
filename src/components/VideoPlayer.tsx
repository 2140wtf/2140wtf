import { useRef, useState, useEffect, useCallback } from 'react';

import { Play, Pause, Volume1, Volume2, VolumeX, Expand, PictureInPicture2, Loader2 } from 'lucide-react';
import type { NostrEvent } from '@nostrify/nostrify';
import { Blurhash } from 'react-blurhash';
import { cn } from '@/lib/utils';
import { isValidBlurhash } from '@/lib/blurhash';
import { sanitizeUrl } from '@/lib/sanitizeUrl';
import { useBlossomFallback } from '@/hooks/useBlossomFallback';
import { useHls } from '@/hooks/useHls';
import { usePlayerControls } from '@/hooks/usePlayerControls';
import { useVideoThumbnail } from '@/hooks/useVideoThumbnail';
import { useAppContext } from '@/hooks/useAppContext';
import { useAudioPlayer } from '@/contexts/audioPlayerContextDef';
import { formatTime } from '@/lib/formatTime';
import { BLANK_POSTER } from '@/lib/blankPoster';
import { TimedCommentLayer } from '@/components/TimedCommentLayer';

interface VideoPlayerProps {
  src: string;
  poster?: string;
  className?: string;
  /** NIP-94 `dim` tag value, e.g. "1280x720". Sets the aspect ratio before metadata loads. */
  dim?: string;
  /** NIP-94 `blurhash` tag value. Shown as a placeholder before the video poster/frame loads. */
  blurhash?: string;
  /** Video title shown in OS media controls. */
  title?: string;
  /** Artist / author name shown in OS media controls. */
  artist?: string;
  /** When true, the video auto-plays muted without requiring a click. */
  autoPlay?: boolean;
  /** Optional time in seconds to start playback at. */
  startTime?: number;
  /** Optional unique identifier for the video track (used for background playback). */
  trackId?: string;
  /**
   * When set, enables SoundCloud-style timed comments anchored to this video
   * post: commenter avatars are drawn along the timeline and a composer posts
   * comments at the current playback position.
   */
  event?: NostrEvent;
}

/** Parses a NIP-94 `dim` string like "1280x720" into `{ width, height }`. */
function parseDim(dim: string | undefined): { width: number; height: number } | undefined {
  if (!dim) return undefined;
  const [w, h] = dim.split('x').map(Number);
  if (!w || !h || isNaN(w) || isNaN(h)) return undefined;
  return { width: w, height: h };
}


export function VideoPlayer({ src: originalSrc, poster, className, dim, blurhash, title, artist, autoPlay, startTime, trackId, event }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const startTimeApplied = useRef(false);
  const frameNudged = useRef(false);
  const autoplayAttempted = useRef(false);
  const progressRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const safeOriginalSrc = sanitizeUrl(originalSrc) ?? '';
  const safePoster = sanitizeUrl(poster) ?? undefined;
  const { src, onError: onBlossomError } = useBlossomFallback(safeOriginalSrc);
  const { isHls } = useHls(videoRef, src);
  const { config } = useAppContext();
  const audioPlayer = useAudioPlayer();
  const shouldAutoPlay = autoPlay ?? config.autoplayVideos;

  const generatedPoster = useVideoThumbnail(src, safePoster);

  useEffect(() => {
    setPosterFailed(false);
    setPosterLoaded(false);
  }, [generatedPoster]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hasStarted, setHasStarted] = useState(false);
  // True once the video element has decoded its first frame.
  const [videoReady, setVideoReady] = useState(false);
  // True once the poster <img> overlay has actually finished loading. We render
  // the poster as a separate image (not the native `poster` attribute) because
  // Android WebView paints a big stretched gray play-circle placeholder while a
  // poster-bearing <video> loads, and that shows through behind our controls.
  const [posterLoaded, setPosterLoaded] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  // True when every Blossom candidate (and the original URL) has error'd.
  const [loadFailed, setLoadFailed] = useState(false);
  // Aspect ratio discovered at runtime when the note has no NIP-94 `dim` tag —
  // from the thumbnail image's natural size, or failing that the video's own
  // metadata once it loads. Until something real is known we default to 16:9
  // (most videos are landscape) so the player never renders as a square.
  const [discoveredAspect, setDiscoveredAspect] = useState<string | undefined>(undefined);

  const dimensions = parseDim(dim);
  const aspectRatio = dimensions
    ? `${dimensions.width} / ${dimensions.height}`
    : (discoveredAspect ?? '16 / 9');

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  // New source (including a Blossom fallback hop): forget the previous
  // element's ready/error/nudge state so a 404'd first URL cannot poison the retry.
  useEffect(() => {
    setLoadFailed(false);
    setVideoReady(false);
    setHasStarted(false);
    setIsPlaying(false);
    frameNudged.current = false;
    autoplayAttempted.current = false;
    startTimeApplied.current = false;
  }, [src]);

  // `loadeddata` can fire before React attaches its listener (cached videos,
  // fast local blobs, remounts), which left the element permanently
  // transparent: on a post with no thumbnail that is an unexplained black box.
  // Read readyState directly as well, and keep the events as the fast path.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const sync = () => {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) setVideoReady(true);
    };
    sync();
    video.addEventListener('loadeddata', sync);
    video.addEventListener('loadedmetadata', sync);
    video.addEventListener('canplay', sync);
    return () => {
      video.removeEventListener('loadeddata', sync);
      video.removeEventListener('loadedmetadata', sync);
      video.removeEventListener('canplay', sync);
    };
  }, [src]);

  // A remote poster URL that 404s used to skip this nudge forever (we treated
  // "poster prop is set" as "poster is on screen"), which left a black box
  // with no play button. Only skip once a poster has actually painted.
  useEffect(() => {
    if (posterLoaded || hasStarted || startTime) return;
    const video = videoRef.current;
    if (!video || frameNudged.current) return;
    const nudge = () => {
      if (frameNudged.current) return;
      if (video.readyState < HTMLMediaElement.HAVE_METADATA) return;
      frameNudged.current = true;
      try {
        video.currentTime = 0.1;
      } catch {
        // Some engines reject a seek before the first frame; the readyState
        // sync above still reveals whatever the element can paint.
      }
    };
    nudge();
    video.addEventListener('loadedmetadata', nudge, { once: true });
    return () => video.removeEventListener('loadedmetadata', nudge);
  }, [posterLoaded, hasStarted, startTime, src]);

  const { showControls, revealControls, scheduleHide, isMuted, volume, toggleMute, handleVolumeChange } = usePlayerControls({
    mediaRef: videoRef,
    containerRef,
    isPlaying,
  });

  // Autoplay: start muted when enabled via prop or global setting.
  // Uses onLoadedData to ensure the element is ready before calling play().
  useEffect(() => {
    if (!shouldAutoPlay) return;
    autoplayAttempted.current = false;

    const video = videoRef.current;
    if (!video) return;

    const attemptPlay = () => {
      if (autoplayAttempted.current) return;
      autoplayAttempted.current = true;
      video.muted = true;
      video.play().catch(() => {
        // Autoplay blocked by browser — leave paused, user can click to play
      });
    };

    // If the element already has data, play immediately; otherwise wait.
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      attemptPlay();
    } else {
      video.addEventListener('loadeddata', attemptPlay, { once: true });
      return () => video.removeEventListener('loadeddata', attemptPlay);
    }
  }, [shouldAutoPlay, src]);

  // Apply optional start time once the video is ready.
  useEffect(() => {
    if (startTimeApplied.current) return;
    const video = videoRef.current;
    if (!video || !startTime || startTime <= 0) return;

    const apply = () => {
      if (startTimeApplied.current) return;
      startTimeApplied.current = true;
      video.currentTime = startTime;
    };

    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      apply();
    } else {
      video.addEventListener('loadedmetadata', apply, { once: true });
      return () => video.removeEventListener('loadedmetadata', apply);
    }
  }, [startTime]);

  // Media Session API — registers OS lock-screen / notification controls
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    if (!hasStarted) return;
    const video = videoRef.current;
    if (!video) return;

    const artwork: MediaImage[] = (generatedPoster || safePoster)
      ? [{ src: (generatedPoster || safePoster)!, sizes: '512x512', type: 'image/jpeg' }]
      : [];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: title || 'Video',
      artist: artist || '',
      artwork,
    });

    navigator.mediaSession.setActionHandler('play', () => video.play().catch(() => {}));
    navigator.mediaSession.setActionHandler('pause', () => video.pause());
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime != null) video.currentTime = details.seekTime;
    });
    navigator.mediaSession.setActionHandler('previoustrack', null);
    navigator.mediaSession.setActionHandler('nexttrack', null);

    return () => {
      if (!('mediaSession' in navigator)) return;
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.setActionHandler('play', null);
      navigator.mediaSession.setActionHandler('pause', null);
      navigator.mediaSession.setActionHandler('seekto', null);
    };
  }, [hasStarted, title, artist, safePoster, generatedPoster]);

  // Keep OS playback state in sync
  useEffect(() => {
    if (!('mediaSession' in navigator) || !hasStarted) return;
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
  }, [isPlaying, hasStarted]);

  // Keep OS position/scrubber in sync
  useEffect(() => {
    if (!('mediaSession' in navigator) || !hasStarted || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: videoRef.current?.playbackRate ?? 1,
        position: Math.min(currentTime, duration),
      });
    } catch { /* setPositionState may throw on some browsers */ }
  }, [currentTime, duration, hasStarted]);

  const togglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play();
    } else {
      video.pause();
    }
  };

  const handleFullscreen = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    if (video.requestFullscreen) {
      video.requestFullscreen();
    }
  };

  const handleBackgroundPlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;

    audioPlayer.playVideoTrack({
      id: trackId ?? src,
      title: title || 'Video',
      artist: artist || '',
      url: src,
      artwork: safePoster ?? generatedPoster,
      poster: safePoster ?? generatedPoster,
      type: 'video',
      duration: duration > 0 ? duration : undefined,
    });
    video.pause();
  };

  const handleSeek = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    const bar = progressRef.current;
    if (!video || !bar || !duration) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    video.currentTime = ratio * duration;
  };

  /** Seek the video element to an absolute position in seconds. */
  const seekTo = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, seconds);
  }, []);

  const handleVideoClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!hasStarted) {
      const video = videoRef.current;
      if (video) video.play();
      return;
    }
    togglePlay(e);
    revealControls();
  };

  return (
    <div className={cn('mt-3 rounded-2xl overflow-hidden border border-border bg-black', className)}>
      <div
        ref={containerRef}
        className="relative group w-full"
        style={{ aspectRatio }}
        onMouseMove={revealControls}
        onMouseLeave={() => { if (isPlaying) scheduleHide(); }}
        onClick={(e) => e.stopPropagation()}
      >
      {/* Blurhash placeholder — shown until a thumbnail or playback frame appears */}
      {isValidBlurhash(blurhash) && !hasStarted && !(generatedPoster && posterLoaded) && (
        <Blurhash
          hash={blurhash}
          width="100%"
          height="100%"
          resolutionX={32}
          resolutionY={32}
          punch={1}
          style={{ position: 'absolute', inset: 0 }}
        />
      )}

      <video
        ref={videoRef}
        src={isHls ? undefined : src}
        data-no-native-poster=""
        poster={BLANK_POSTER}
        className={cn(
          'w-full cursor-pointer',
          // The container always carries an aspect ratio now (real dim, the
          // thumbnail's natural size, or a 16:9 default), so the video just
          // fills it.
          'absolute inset-0 h-full object-cover',
          // In fullscreen the video element fills the whole screen, so object-cover
          // would crop it. Contain it instead, and reset the positioning/size
          // constraints from normal layout so the frame centers within the viewport.
          'fullscreen:object-contain fullscreen:static fullscreen:max-h-none fullscreen:h-full fullscreen:w-full',
          // The element shows a transparent poster until playback, so keep it
          // hidden behind the thumbnail <img> overlay (which sits on top) and
          // reveal it as soon as it has decoded a frame — with or without a
          // thumbnail, so a poster-less post shows its first frame instead of a
          // black box.
          'transition-opacity duration-150',
          (hasStarted || videoReady) ? 'opacity-100' : 'opacity-0',
        )}
        playsInline
        preload="metadata"
        {...({ 'webkit-playsinline': 'true' } as React.HTMLAttributes<HTMLVideoElement>)}
        {...({ 'x-webkit-airplay': 'allow' } as React.HTMLAttributes<HTMLVideoElement>)}
        onClick={handleVideoClick}
        onPlay={() => { setIsPlaying(true); setHasStarted(true); }}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={() => setCurrentTime(videoRef.current?.currentTime ?? 0)}
        onLoadedMetadata={() => {
          const video = videoRef.current;
          if (!video) return;
          setDuration(video.duration ?? 0);
          // Use the video's real dimensions when the note carried no dim tag and
          // no thumbnail told us the aspect first.
          if (!dimensions && video.videoWidth > 0 && video.videoHeight > 0) {
            setDiscoveredAspect((prev) => prev ?? `${video.videoWidth} / ${video.videoHeight}`);
          }
        }}
        onDurationChange={() => setDuration(videoRef.current?.duration ?? 0)}
        onLoadedData={() => setVideoReady(true)}
        onError={() => {
          if (!onBlossomError()) setLoadFailed(true);
        }}
      />

      {/* Poster/thumbnail overlay — rendered as a plain <img> so it never
          triggers WebView's native video placeholder. Stays visible until the
          user actually starts playback (the <video> shows a transparent poster
          until then, so we can't rely on it painting a frame on its own). */}
      {generatedPoster && !posterFailed && !hasStarted && (
        <img
          src={generatedPoster}
          alt=""
          aria-hidden
          className={cn(
            'absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity duration-150',
            posterLoaded ? 'opacity-100' : 'opacity-0',
          )}
          onLoad={(e) => {
            setPosterLoaded(true);
            const img = e.currentTarget;
            if (!dimensions && img.naturalWidth > 0 && img.naturalHeight > 0) {
              setDiscoveredAspect((prev) => prev ?? `${img.naturalWidth} / ${img.naturalHeight}`);
            }
          }}
          onError={() => {
            setPosterFailed(true);
            setPosterLoaded(false);
          }}
        />
      )}

      {/* Always offer a play control before first play. Gating this on a decoded
          frame or loaded poster left an unexplained black box whenever the
          remote blob was slow, missing Range support, or 404'd — including in
          the compose Preview tab, where the user cannot play the video they
          just uploaded. */}
      {!hasStarted && !loadFailed && (
        <button
          type="button"
          aria-label="Play"
          className="absolute inset-0 flex items-center justify-center bg-black/30 cursor-pointer"
          onClick={handleVideoClick}
        >
          <div className="size-16 rounded-full bg-black/60 flex items-center justify-center backdrop-blur-sm">
            {videoReady || posterLoaded ? (
              <Play className="size-8 text-white ml-1" fill="white" />
            ) : (
              <Loader2 className="size-8 animate-spin text-white/80" />
            )}
          </div>
        </button>
      )}

      {loadFailed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center bg-black/70">
          <p className="text-sm text-white/90">Video could not be loaded</p>
          <p className="text-[11px] text-white/60">
            This browser may not support the video's codec (for example HEVC).
          </p>
          {safeOriginalSrc && (
            <a
              href={safeOriginalSrc}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-primary hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              Open in new tab
            </a>
          )}
        </div>
      )}

      {/* Bottom control bar */}
      {hasStarted && (
        <div
          className={cn(
            'absolute bottom-0 left-0 right-0 transition-opacity duration-200',
            'bg-gradient-to-t from-black/80 via-black/40 to-transparent pt-8 pb-2 px-3',
            showControls ? 'opacity-100' : 'opacity-0 pointer-events-none',
          )}
        >
          {/* Progress bar */}
          <div
            ref={progressRef}
            className="w-full h-1 bg-white/30 rounded-full cursor-pointer mb-2 group/progress"
            onClick={handleSeek}
          >
            <div
              className="h-full bg-primary rounded-full relative"
              style={{ width: `${progress}%` }}
            >
              <div className="absolute right-0 top-1/2 -translate-y-1/2 size-3 bg-primary rounded-full opacity-0 group-hover/progress:opacity-100 transition-opacity" />
            </div>
          </div>

          {/* Controls row */}
          <div className="flex items-center gap-3">
            {/* Play/Pause */}
            <button
              onClick={togglePlay}
              className="text-white hover:text-white/80 transition-colors"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="size-5" fill="white" /> : <Play className="size-5 ml-0.5" fill="white" />}
            </button>

            {/* Volume: icon toggles mute, slider sets level */}
            <div className="flex items-center gap-1.5 group/vol">
              <button
                onClick={toggleMute}
                className="text-white hover:text-white/80 transition-colors shrink-0"
                aria-label={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted || volume === 0
                  ? <VolumeX className="size-5" />
                  : volume < 0.5
                    ? <Volume1 className="size-5" />
                    : <Volume2 className="size-5" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={isMuted ? 0 : volume}
                onChange={handleVolumeChange}
                onClick={(e) => e.stopPropagation()}
                aria-label="Volume"
                className={cn(
                  'w-0 opacity-0 group-hover/vol:w-16 group-hover/vol:opacity-100 group-focus-within/vol:w-16 group-focus-within/vol:opacity-100',
                  'transition-all duration-200 cursor-pointer accent-white h-1',
                )}
              />
            </div>

            {/* Time */}
            <span className="text-white text-xs tabular-nums min-w-0">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>

            <div className="flex-1" />

            {/* Fullscreen */}
            {/* Background play */}
            <button
              onClick={handleBackgroundPlay}
              className="text-white hover:text-white/80 transition-colors"
              aria-label="Play in background"
              title="Play in background"
            >
              <PictureInPicture2 className="size-[18px]" />
            </button>

            {/* Fullscreen */}
            <button
              onClick={handleFullscreen}
              className="text-white hover:text-white/80 transition-colors"
              aria-label="Fullscreen"
            >
              <Expand className="size-[18px]" />
            </button>
          </div>
        </div>
      )}
      </div>

      {event && (
        <TimedCommentLayer
          event={event}
          currentTime={currentTime}
          duration={duration}
          onSeek={seekTo}
        />
      )}
    </div>
  );
}
