import React, { Suspense, lazy } from 'react';
import { useOverlayPresence } from '../hooks/useOverlayLifecycle';
import { EASTER_EGG_REGISTRY } from './registry';
import ExperienceShell from './components/ExperienceShell';
import './styles/easter-eggs.css';

const EXPERIENCE_COMPONENTS = {
  whoami: lazy(() => import('./experiences/Whoami')),
  answer42: lazy(() => import('./experiences/Answer42')),
  doom: lazy(() => import('./experiences/Doom')),
  batman: lazy(() => import('./experiences/Batman')),
  marvel: lazy(() => import('./experiences/Marvel')),
  abhirami: lazy(() => import('./experiences/Abhirami')),
};

/**
 * Lazy-loaded host mounted once at app root.
 * Only imports the active experience bundle when a visitor discovers a secret trigger.
 */
export default function EasterEggHost({
  activeId,
  onClose,
  onOpenMovie,
  onContinueRegularSearch,
}) {
  const presence = useOverlayPresence(activeId, { exitMs: 320 });
  const id = presence.value;
  if (!presence.mounted || !id) return null;

  const meta = EASTER_EGG_REGISTRY[id];
  const Component = EXPERIENCE_COMPONENTS[id];
  if (!meta || !Component) return null;

  return (
    <ExperienceShell
      id={meta.id}
      title={meta.title}
      theme={meta.theme}
      open={presence.open}
      phase={presence.phase}
      hasAmbientAudio={meta.hasAmbientAudio}
      onClose={onClose}
    >
      <Suspense fallback={<div className="ee-loading" aria-hidden="true" />}>
        <Component
          onClose={onClose}
          onOpenMovie={onOpenMovie}
          onContinueRegularSearch={onContinueRegularSearch}
        />
      </Suspense>
    </ExperienceShell>
  );
}
