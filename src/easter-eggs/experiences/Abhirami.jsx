import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { prefersReducedMotion } from '../../hooks/useOverlayLifecycle';
import CinematicTransition from '../components/CinematicTransition';

// Non-obvious asset path to the untouched uploaded portrait wheelie-bin MP4 (720×1280, ~16.6s)
const REEL_ASSET_PATH = '/assets/m-06-reel.mp4';

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function Abhirami({ onClose }) {
  // scene: 'intro' -> 'pause' -> 'video' -> 'outro'
  const [scene, setScene] = useState(() => (prefersReducedMotion() ? 'video' : 'intro'));
  const [titleVisible, setTitleVisible] = useState(false);
  const [loadVideoSrc, setLoadVideoSrc] = useState(() => prefersReducedMotion());
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const videoRef = useRef(null);

  // Scene 1 -> Scene 2 -> Scene 3 deliberate indie-film pacing
  useEffect(() => {
    if (prefersReducedMotion()) {
      setLoadVideoSrc(true);
      setScene('video');
      return undefined;
    }

    const t1 = setTimeout(() => setTitleVisible(true), 450);
    const t2 = setTimeout(() => {
      setTitleVisible(false);
      setScene('pause');
      setLoadVideoSrc(true); // begin lazy-loading MP4 only during transition
    }, 3150);
    const t3 = setTimeout(() => setScene('video'), 4350);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, []);

  // Attempt safe muted autoplay once Scene 3 arrives (never forces audio autoplay)
  useEffect(() => {
    if (scene !== 'video' || !loadVideoSrc) return;
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = true;
    setIsMuted(true);
    const playPromise = vid.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          setIsPlaying(true);
          setNeedsTapToPlay(false);
        })
        .catch(() => {
          setIsPlaying(false);
          setNeedsTapToPlay(true);
        });
    }
  }, [scene, loadVideoSrc]);

  // Release media resources strictly on unmount
  useEffect(() => {
    return () => {
      const vid = videoRef.current;
      if (vid) {
        try {
          vid.pause();
          vid.removeAttribute('src');
          vid.load();
        } catch {
          // Ignore teardown errors
        }
      }
    };
  }, []);

  const togglePlay = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().then(() => {
        setIsPlaying(true);
        setNeedsTapToPlay(false);
      }).catch(() => {
        setNeedsTapToPlay(true);
      });
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  }, []);

  const toggleMute = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const nextMuted = !vid.muted;
    vid.muted = nextMuted;
    setIsMuted(nextMuted);
  }, []);

  const handleSeek = useCallback((e) => {
    const vid = videoRef.current;
    if (!vid || !Number.isFinite(vid.duration) || vid.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    vid.currentTime = ratio * vid.duration;
    setCurrentTime(vid.currentTime);
  }, []);

  const handleReplay = useCallback(() => {
    const vid = videoRef.current;
    setVideoError(false);
    setScene('video');
    if (vid) {
      vid.currentTime = 0;
      vid.play().then(() => {
        setIsPlaying(true);
        setNeedsTapToPlay(false);
      }).catch(() => {
        setNeedsTapToPlay(true);
      });
    }
  }, []);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="ee-abhirami">
      <div className="ee-abhirami-warmth" aria-hidden="true" />
      <div className="ee-abhirami-grain" aria-hidden="true" />

      {/* Scene 1: Minimal Indie-Film Introduction */}
      {(scene === 'intro' || scene === 'pause') && (
        <div className="ee-abhirami-center">
          <CinematicTransition show={titleVisible}>
            <h1 className="ee-abhirami-title">Some moments stay.</h1>
          </CinematicTransition>
        </div>
      )}

      {/* Scene 3: Exact Uploaded Portrait Video (kept mounted during pause so it preloads cleanly) */}
      <div
        className={`ee-abhirami-player-wrap ${scene === 'video' ? 'is-visible' : ''}`}
        aria-hidden={scene !== 'video'}
      >
        {videoError ? (
          <div className="ee-abhirami-fallback">
            <p className="text-sm text-[#e8dfd1]/85 mb-4">Unable to play video right now.</p>
            <button type="button" onClick={handleReplay} className="ee-abhirami-return-btn">
              Try again
            </button>
          </div>
        ) : (
          <div className="ee-abhirami-frame">
            <video
              ref={videoRef}
              src={loadVideoSrc ? REEL_ASSET_PATH : undefined}
              playsInline
              preload={loadVideoSrc ? 'auto' : 'none'}
              muted={isMuted}
              onClick={togglePlay}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
              onPlay={() => {
                setIsPlaying(true);
                setNeedsTapToPlay(false);
              }}
              onPause={() => setIsPlaying(false)}
              onEnded={() => {
                setIsPlaying(false);
                setScene('outro');
              }}
              onError={() => {
                if (loadVideoSrc) setVideoError(true);
              }}
              className="ee-abhirami-video"
            />

            {needsTapToPlay && scene === 'video' && (
              <button
                type="button"
                onClick={togglePlay}
                aria-label="Play video"
                className="ee-abhirami-tap-play"
              >
                <Play className="w-7 h-7 fill-current ml-0.5" />
              </button>
            )}

            <div className="ee-abhirami-controls">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="ee-abhirami-icon-btn"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>

              <div
                role="slider"
                tabIndex={0}
                aria-label="Playback progress"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(currentTime)}
                onClick={handleSeek}
                onKeyDown={(e) => {
                  const vid = videoRef.current;
                  if (!vid || !duration) return;
                  if (e.key === 'ArrowRight') vid.currentTime = Math.min(duration, vid.currentTime + 2);
                  if (e.key === 'ArrowLeft') vid.currentTime = Math.max(0, vid.currentTime - 2);
                }}
                className="ee-abhirami-progress"
              >
                <div className="ee-abhirami-progress-fill" style={{ width: `${progressPct}%` }} />
              </div>

              <span className="ee-abhirami-time">{formatClock(currentTime)}</span>

              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                className="ee-abhirami-icon-btn"
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Scene 4: Minimal Closing Screen */}
      {scene === 'outro' && (
        <div className="ee-abhirami-center ee-abhirami-outro">
          <p className="ee-abhirami-outro-text">Anyway.</p>
          <div className="ee-abhirami-outro-actions">
            <button type="button" onClick={handleReplay} className="ee-abhirami-ghost-btn">
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Replay</span>
            </button>
            <button type="button" onClick={onClose} className="ee-abhirami-return-btn">
              Return
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
