import React, { useEffect, useState } from 'react';
import { prefersReducedMotion } from '../../hooks/useOverlayLifecycle';
import CinematicTransition from '../components/CinematicTransition';

export default function Whoami() {
  const [step, setStep] = useState(() => (prefersReducedMotion() ? 5 : 0));

  useEffect(() => {
    if (prefersReducedMotion()) {
      setStep(5);
      return undefined;
    }
    const timers = [
      setTimeout(() => setStep(1), 220),
      setTimeout(() => setStep(2), 950),
      setTimeout(() => setStep(3), 1850),
      setTimeout(() => setStep(4), 2750),
      setTimeout(() => setStep(5), 3550),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    <div className="ee-whoami">
      <div className="ee-whoami-keylight" aria-hidden="true" />
      <div className="ee-whoami-content">
        <CinematicTransition show={step >= 1}>
          <p className="ee-whoami-prompt">
            <span className="ee-whoami-cursor" aria-hidden="true">&gt;</span>
            <span>whoami</span>
          </p>
        </CinematicTransition>

        <CinematicTransition show={step >= 2}>
          <h1 className="ee-whoami-name">Amal Joe.</h1>
        </CinematicTransition>

        <CinematicTransition show={step >= 3}>
          <div className="ee-whoami-roles" aria-label="Developer. Builder. Creator.">
            <span>Developer.</span>
            <span>Builder.</span>
            <span>Creator.</span>
          </div>
        </CinematicTransition>

        <CinematicTransition show={step >= 4}>
          <div className="ee-whoami-rule" aria-hidden="true" />
        </CinematicTransition>

        <CinematicTransition show={step >= 5}>
          <p className="ee-whoami-motto">Acta non verba.</p>
          <p className="ee-whoami-signature">AMAL42</p>
        </CinematicTransition>
      </div>
    </div>
  );
}
