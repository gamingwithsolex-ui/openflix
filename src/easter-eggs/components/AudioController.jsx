import React, { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';

/**
 * Lightweight, zero-dependency Web Audio synthesizer for subtle ambient soundscapes.
 *
 * Strictly opt-in (starts muted) so browser autoplay policies are never violated
 * and users always stay in control. Releases its AudioContext cleanly on unmount.
 */
function buildSoundscape(ctx, theme) {
  const master = ctx.createGain();
  master.gain.value = 0.0;
  master.connect(ctx.destination);

  const nodes = [];
  const register = (n) => {
    nodes.push(n);
    return n;
  };

  if (theme === 'whoami') {
    const osc = register(ctx.createOscillator());
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 110;
    gain.gain.value = 0.045;
    osc.connect(gain).connect(master);
    osc.start();
  } else if (theme === 'answer42') {
    [55, 82.41, 110].forEach((freq, i) => {
      const osc = register(ctx.createOscillator());
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.value = 0.025 / (i + 1);
      osc.connect(gain).connect(master);
      osc.start();
    });
  } else if (theme === 'doom') {
    const osc1 = register(ctx.createOscillator());
    const osc2 = register(ctx.createOscillator());
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 46.25;
    osc2.type = 'triangle';
    osc2.frequency.value = 69.3;
    filter.type = 'lowpass';
    filter.frequency.value = 180;
    gain.gain.value = 0.05;
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain).connect(master);
    osc1.start();
    osc2.start();
  } else if (theme === 'batman') {
    // Filtered soft rain noise + low distant drone
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    const noise = register(ctx.createBufferSource());
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 950;
    filter.Q.value = 0.5;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.035;

    const drone = register(ctx.createOscillator());
    const droneGain = ctx.createGain();
    drone.type = 'sine';
    drone.frequency.value = 51.91;
    droneGain.gain.value = 0.025;

    noise.connect(filter).connect(noiseGain).connect(master);
    drone.connect(droneGain).connect(master);
    noise.start();
    drone.start();
  }

  return {
    master,
    cleanup() {
      for (const n of nodes) {
        try {
          n.stop?.();
        } catch {
          // Ignore already-stopped nodes
        }
        try {
          n.disconnect?.();
        } catch {
          // Ignore disconnect errors
        }
      }
      try {
        master.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    },
  };
}

export default function AudioController({ theme, active = true }) {
  const [enabled, setEnabled] = useState(false);
  const ctxRef = useRef(null);
  const graphRef = useRef(null);

  const stopAudio = () => {
    const graph = graphRef.current;
    const ctx = ctxRef.current;
    graphRef.current = null;
    ctxRef.current = null;
    if (graph) graph.cleanup();
    if (ctx && typeof ctx.close === 'function') {
      ctx.close().catch(() => {});
    }
  };

  useEffect(() => {
    if (!active) stopAudio();
    return () => stopAudio();
  }, [active]);

  const toggleSound = () => {
    if (enabled) {
      if (graphRef.current && ctxRef.current) {
        try {
          graphRef.current.master.gain.setTargetAtTime(0, ctxRef.current.currentTime, 0.08);
        } catch {
          // Ignore ramp failure
        }
      }
      setEnabled(false);
      return;
    }

    const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AudioCtx) return;

    try {
      if (!ctxRef.current) {
        const ctx = new AudioCtx();
        const graph = buildSoundscape(ctx, theme);
        ctxRef.current = ctx;
        graphRef.current = graph;
      }
      if (ctxRef.current.state === 'suspended') {
        ctxRef.current.resume().catch(() => {});
      }
      graphRef.current.master.gain.setTargetAtTime(0.85, ctxRef.current.currentTime, 0.25);
      setEnabled(true);
    } catch {
      setEnabled(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggleSound}
      aria-label={enabled ? 'Mute ambient sound' : 'Enable ambient sound'}
      aria-pressed={enabled}
      className="ee-control-btn"
    >
      {enabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
      <span className="hidden sm:inline">{enabled ? 'Sound on' : 'Sound'}</span>
    </button>
  );
}
