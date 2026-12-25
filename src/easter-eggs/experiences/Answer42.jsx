import React, { useEffect, useMemo, useState } from 'react';
import { prefersReducedMotion } from '../../hooks/useOverlayLifecycle';
import CinematicTransition from '../components/CinematicTransition';

// Deterministic starfield (no runtime Math.random drift or layout jitter)
function createStars(count = 72) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const seed = (i * 9301 + 49297) % 233280;
    const x = ((i * 73.13 + (seed % 97)) % 100).toFixed(2);
    const y = ((i * 41.77 + ((seed >> 3) % 89)) % 100).toFixed(2);
    const size = i % 11 === 0 ? 2.4 : i % 4 === 0 ? 1.8 : 1.15;
    const delay = ((i * 0.37) % 4).toFixed(2);
    const opacity = (0.35 + ((seed % 60) / 100)).toFixed(2);
    out.push({ id: i, x: `${x}%`, y: `${y}%`, size, delay: `${delay}s`, opacity });
  }
  return out;
}

export default function Answer42() {
  const stars = useMemo(() => createStars(72), []);
  const [step, setStep] = useState(() => (prefersReducedMotion() ? 4 : 0));

  useEffect(() => {
    if (prefersReducedMotion()) {
      setStep(4);
      return undefined;
    }
    const timers = [
      setTimeout(() => setStep(1), 280),
      setTimeout(() => setStep(2), 1100),
      setTimeout(() => setStep(3), 3050),
      setTimeout(() => setStep(4), 4550),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    <div className="ee-answer42">
      <div className="ee-space-bg" aria-hidden="true" />
      <div
        className={`ee-starfield ${step >= 1 ? 'is-visible' : ''}`}
        aria-hidden="true"
      >
        {stars.map((s) => (
          <span
            key={s.id}
            className="ee-star"
            style={{
              left: s.x,
              top: s.y,
              width: `${s.size}px`,
              height: `${s.size}px`,
              opacity: s.opacity,
              animationDelay: s.delay,
            }}
          />
        ))}
      </div>

      <div className="ee-answer42-content">
        <CinematicTransition show={step >= 2}>
          <p className="ee-answer42-question">
            What is the answer to life, the universe, and everything?
          </p>
        </CinematicTransition>

        <CinematicTransition show={step >= 3}>
          <div className="ee-answer42-number-wrap">
            <span className="ee-answer42-halo" aria-hidden="true" />
            <h1 className="ee-answer42-number">42</h1>
          </div>
        </CinematicTransition>

        <CinematicTransition show={step >= 4}>
          <p className="ee-answer42-coda">
            The answer was never the difficult part.
          </p>
        </CinematicTransition>
      </div>
    </div>
  );
}
