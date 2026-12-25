import { useCallback, useEffect, useRef, useState } from 'react';
import { matchEasterEggId, normalizeTriggerQuery } from '../engine.js';

const HISTORY_KEY = 'cinovaEasterEgg';

/**
 * Manages active hidden Easter egg state, history stack integration (Back closes it),
 * and duplicate-suppression so closing an experience leaves the query safely in search
 * without immediately re-opening it.
 */
export function useEasterEgg() {
  const [activeId, setActiveId] = useState(null);
  const [triggerQuery, setTriggerQuery] = useState('');
  const activeIdRef = useRef(null);
  const dismissedNormalizedRef = useRef('');
  const pushedHistoryRef = useRef(false);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const closeEasterEgg = useCallback(({ fromPopState = false } = {}) => {
    const currentId = activeIdRef.current;
    if (!currentId) return;

    activeIdRef.current = null;
    setActiveId(null);

    if (fromPopState) {
      pushedHistoryRef.current = false;
      return;
    }

    if (
      pushedHistoryRef.current &&
      typeof window !== 'undefined' &&
      window.history?.state?.[HISTORY_KEY] === currentId
    ) {
      pushedHistoryRef.current = false;
      window.history.back();
    } else {
      pushedHistoryRef.current = false;
    }
  }, []);

  const tryTrigger = useCallback((rawQuery, { force = false } = {}) => {
    const normalized = normalizeTriggerQuery(rawQuery);
    if (!normalized) {
      dismissedNormalizedRef.current = '';
      return false;
    }

    const matchedId = matchEasterEggId(normalized);
    if (!matchedId) {
      // User moved on to a different search term; clear prior dismissal lock
      dismissedNormalizedRef.current = '';
      return false;
    }

    if (!force && dismissedNormalizedRef.current === normalized) {
      return false;
    }

    if (activeIdRef.current === matchedId) {
      return true;
    }

    dismissedNormalizedRef.current = normalized;
    activeIdRef.current = matchedId;
    setTriggerQuery(String(rawQuery || '').trim());
    setActiveId(matchedId);

    if (typeof window !== 'undefined' && window.history?.pushState) {
      const nextState = {
        ...(window.history.state && typeof window.history.state === 'object'
          ? window.history.state
          : {}),
        [HISTORY_KEY]: matchedId,
      };
      window.history.pushState(nextState, '', window.location.href);
      pushedHistoryRef.current = true;
    }

    return true;
  }, []);

  const clearDismissal = useCallback(() => {
    dismissedNormalizedRef.current = '';
  }, []);

  // Close cleanly when the user presses browser Back
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPopState = () => {
      if (activeIdRef.current && window.history?.state?.[HISTORY_KEY] !== activeIdRef.current) {
        closeEasterEgg({ fromPopState: true });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [closeEasterEgg]);

  return {
    activeId,
    triggerQuery,
    tryTrigger,
    closeEasterEgg,
    clearDismissal,
  };
}
