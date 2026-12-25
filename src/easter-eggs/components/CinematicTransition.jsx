import React from 'react';

/**
 * Declarative opacity/transform reveal wrapper tied to central motion tokens.
 * Honors `prefers-reduced-motion` via `.ee-reveal` CSS rules.
 */
export default function CinematicTransition({
  show = true,
  className = '',
  children,
}) {
  return (
    <div
      className={`ee-reveal ${show ? 'is-visible' : ''} ${className}`.trim()}
      aria-hidden={!show}
    >
      {children}
    </div>
  );
}
