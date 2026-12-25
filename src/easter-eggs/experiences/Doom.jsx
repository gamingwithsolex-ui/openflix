import React, { useEffect, useMemo, useState } from 'react';
import { prefersReducedMotion } from '../../hooks/useOverlayLifecycle';
import CinematicTransition from '../components/CinematicTransition';

function createEmbers(count = 20) {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    left: `${((i * 19.7 + 7) % 94).toFixed(1)}%`,
    size: i % 5 === 0 ? 4 : 2.5,
    duration: `${(7 + (i % 6) * 1.4).toFixed(1)}s`,
    delay: `${((i * 0.7) % 5).toFixed(1)}s`,
  }));
}

export default function Doom() {
  const embers = useMemo(() => createEmbers(20), []);
  const [step, setStep] = useState(() => (prefersReducedMotion() ? 4 : 0));

  useEffect(() => {
    if (prefersReducedMotion()) {
      setStep(4);
      return undefined;
    }
    const timers = [
      setTimeout(() => setStep(1), 160),
      setTimeout(() => setStep(2), 950),
      setTimeout(() => setStep(3), 2450),
      setTimeout(() => setStep(4), 3900),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    <div className={`ee-doom ${step === 1 ? 'is-distorting' : ''}`}>
      <div className="ee-doom-bg" aria-hidden="true" />
      <div className="ee-doom-vignette" aria-hidden="true" />
      <div className="ee-doom-embers" aria-hidden="true">
        {embers.map((e) => (
          <span
            key={e.id}
            className="ee-doom-ember"
            style={{
              left: e.left,
              width: `${e.size}px`,
              height: `${e.size}px`,
              animationDuration: e.duration,
              animationDelay: e.delay,
            }}
          />
        ))}
      </div>

      <div className="ee-doom-content">
        <CinematicTransition show={step >= 2}>
          <p className="ee-doom-edict">Your world has been rewritten.</p>
        </CinematicTransition>

        <CinematicTransition show={step >= 3}>
          <div className="ee-doom-crest-wrap" aria-hidden="true">
            <svg viewBox="0 0 120 120" className="ee-doom-crest" fill="none">
              <polygon
                points="60,8 104,34 104,86 60,112 16,86 16,34"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeOpacity="0.6"
              />
              <polygon
                points="60,22 92,40 92,80 60,98 28,80 28,40"
                stroke="currentColor"
                strokeWidth="1"
                strokeOpacity="0.35"
              />
              <path
                d="M42 46 L60 32 L78 46 L74 74 L60 88 L46 74 Z"
                fill="currentColor"
                fillOpacity="0.14"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path d="M46 58 H55 M65 58 H74" stroke="#6ee7b7" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </div>
          <h1 className="ee-doom-title">GOD EMPEROR DOOM</h1>
        </CinematicTransition>

        <CinematicTransition show={step >= 4}>
          <div className="ee-doom-divider" aria-hidden="true" />
          <p className="ee-doom-motto">ORDER THROUGH POWER.</p>
        </CinematicTransition>
      </div>
    </div>
  );
}
