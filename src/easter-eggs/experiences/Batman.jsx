import React, { useEffect, useMemo, useState } from 'react';
import { prefersReducedMotion } from '../../hooks/useOverlayLifecycle';
import CinematicTransition from '../components/CinematicTransition';

function createRainDrops(count = 36) {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    left: `${((i * 11.3 + 2) % 100).toFixed(1)}%`,
    height: `${52 + (i % 5) * 18}px`,
    duration: `${(0.75 + (i % 4) * 0.18).toFixed(2)}s`,
    delay: `${((i * 0.19) % 1.4).toFixed(2)}s`,
    opacity: (0.14 + (i % 4) * 0.05).toFixed(2),
  }));
}

const CITY_WINDOWS = [
  [124, 240], [136, 240], [130, 260], [148, 250], [218, 210], [232, 224],
  [280, 180], [294, 198], [308, 174], [380, 232], [392, 248], [462, 200],
  [478, 216], [560, 246], [574, 230], [662, 188], [678, 208], [692, 224],
  [782, 228], [798, 246], [890, 202], [906, 222], [1004, 242], [1018, 260],
  [1112, 218], [1128, 234], [1220, 236], [1234, 252], [1328, 246],
];

export default function Batman() {
  const rain = useMemo(() => createRainDrops(36), []);
  const [step, setStep] = useState(() => (prefersReducedMotion() ? 4 : 0));
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setStep(4);
      return undefined;
    }
    const timers = [
      setTimeout(() => setStep(1), 250),
      setTimeout(() => setStep(2), 1100),
      setTimeout(() => {
        setFlash(true);
        setTimeout(() => setFlash(false), 180);
      }, 2100),
      setTimeout(() => setStep(3), 2350),
      setTimeout(() => setStep(4), 3900),
    ];

    const lightningInterval = setInterval(() => {
      setFlash(true);
      setTimeout(() => setFlash(false), 150);
    }, 9500);

    return () => {
      timers.forEach(clearTimeout);
      clearInterval(lightningInterval);
    };
  }, []);

  return (
    <div className="ee-batman">
      <div className="ee-gotham-sky" aria-hidden="true" />
      <div className={`ee-gotham-lightning ${flash ? 'is-flashing' : ''}`} aria-hidden="true" />
      <div className="ee-gotham-fog" aria-hidden="true" />

      {/* Bat-Signal projection beam */}
      <div className={`ee-batsignal-wrap ${step >= 2 ? 'is-visible' : ''}`} aria-hidden="true">
        <div className="ee-batsignal-beam" />
        <div className="ee-batsignal-disc">
          <svg viewBox="0 0 160 80" className="ee-batsignal-emblem" fill="currentColor">
            <path d="M80 62 C68 48 56 46 44 54 C40 42 28 38 14 42 C24 30 34 24 44 26 C52 28 58 26 64 20 L68 30 L74 16 L80 28 L86 16 L92 30 L96 20 C102 26 108 28 116 26 C126 24 136 30 146 42 C132 38 120 42 116 54 C104 46 92 48 80 62 Z" />
          </svg>
        </div>
      </div>

      {/* Original SVG Gotham skyline silhouette */}
      <svg
        viewBox="0 0 1440 340"
        preserveAspectRatio="xMidYMax slice"
        className="ee-gotham-skyline"
        aria-hidden="true"
      >
        <path
          d="M0 340 L0 265 L44 265 L44 220 L86 220 L86 250 L114 250 L114 195 L164 195 L164 235 L202 235 L202 150 L248 150 L248 182 L268 182 L268 120 L294 92 L320 120 L320 190 L362 190 L362 214 L416 214 L416 175 L448 175 L448 142 L498 142 L498 228 L544 228 L544 208 L596 208 L596 248 L644 248 L644 135 L682 108 L718 135 L718 195 L766 195 L766 218 L820 218 L820 184 L872 184 L872 146 L926 146 L926 226 L986 226 L986 200 L1042 200 L1042 246 L1096 246 L1096 168 L1152 168 L1152 218 L1200 218 L1200 190 L1258 190 L1258 242 L1312 242 L1312 160 L1366 160 L1366 228 L1440 228 L1440 340 Z"
          fill="#07080a"
        />
        <g className={`ee-gotham-lights ${step >= 1 ? 'is-visible' : ''}`}>
          {CITY_WINDOWS.map(([x, y], i) => (
            <rect key={i} x={x} y={y} width="4" height="6" rx="1" fill="#d9b95b" opacity={0.45 + (i % 3) * 0.16} />
          ))}
        </g>
      </svg>

      {/* CSS rain overlay */}
      <div className={`ee-rain ${step >= 1 ? 'is-visible' : ''}`} aria-hidden="true">
        {rain.map((d) => (
          <span
            key={d.id}
            className="ee-raindrop"
            style={{
              left: d.left,
              height: d.height,
              animationDuration: d.duration,
              animationDelay: d.delay,
              opacity: d.opacity,
            }}
          />
        ))}
      </div>

      <div className="ee-batman-content">
        <CinematicTransition show={step >= 3}>
          <p className="ee-batman-callout">GOTHAM NEEDS YOU.</p>
        </CinematicTransition>
        <CinematicTransition show={step >= 4}>
          <h1 className="ee-batman-title">THE DARK KNIGHT</h1>
        </CinematicTransition>
      </div>
    </div>
  );
}
