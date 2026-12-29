import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { detectLiquidGlassMode, generateGlassDisplacementMap } from '../utils/liquidGlass';

/**
 * Reusable Apple-style Liquid Glass capsule surface (black + subtle crimson rim).
 *
 * - On Chromium desktop & Chrome Android: applies real `backdrop-filter: url(#filter)` using a
 *   procedurally generated rounded-rect SDF `feDisplacementMap` with subtle RGB chromatic fringe.
 * - On Safari, all iOS browsers, and Firefox: reliably falls back to frosted blur + saturation + rim.
 * - On `prefers-reduced-transparency: reduce`: renders a solid high-contrast surface.
 * - On `prefers-reduced-motion: reduce`: disables pointer specular tracking & spring motion.
 * - Regenerates displacement map strictly on resize via ResizeObserver — NEVER on scroll.
 */
export default function LiquidGlass({
  as: Component = 'div',
  className = '',
  contentClassName = '',
  style,
  radius = 9999,
  bezelWidth,
  refractionScale = 22,
  chromaticFringe = 3.5,
  chromatic = true,
  interactive = true,
  children,
  ...rest
}) {
  const hostRef = useRef(null);
  const rawId = useId();
  const filterId = `cinova-lg-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [mode, setMode] = useState(() => detectLiquidGlassMode());
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [mapUrl, setMapUrl] = useState('');

  // Keep `data-glass-mode` synced if user toggles Reduced Transparency live.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const sync = () => setMode(detectLiquidGlassMode({ reducedTransparency: mq.matches }));
    sync();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', sync);
      return () => mq.removeEventListener('change', sync);
    }
    mq.addListener?.(sync);
    return () => mq.removeListener?.(sync);
  }, []);

  // Measure element & regenerate displacement map strictly on resize (never on scroll).
  useLayoutEffect(() => {
    if (mode !== 'refraction') return undefined;
    const el = hostRef.current;
    if (!el) return undefined;

    let timerId = null;
    let rafId = null;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.round(rect.width);
      const nextH = Math.round(rect.height);
      if (nextW < 4 || nextH < 4) return;
      setSize((prev) => {
        if (Math.abs(prev.width - nextW) < 2 && Math.abs(prev.height - nextH) < 2) {
          return prev;
        }
        return { width: nextW, height: nextH };
      });
    };

    // Instant initial measurement; debounce subsequent resizes (e.g. search pill expand animation)
    // so displacement PNGs aren't regenerated on every frame mid-transition.
    measure();
    let ro = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => {
        if (timerId !== null) clearTimeout(timerId);
        timerId = setTimeout(() => {
          timerId = null;
          if (rafId !== null) cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(() => {
            rafId = null;
            measure();
          });
        }, 120);
      });
      ro.observe(el);
    }
    return () => {
      if (timerId !== null) clearTimeout(timerId);
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== 'refraction' || size.width < 4 || size.height < 4) {
      return;
    }
    const effectiveRadius = Math.min(radius, size.width / 2, size.height / 2);
    const url = generateGlassDisplacementMap({
      width: size.width,
      height: size.height,
      radius: effectiveRadius,
      bezelWidth,
    });
    if (url) setMapUrl(url);
  }, [mode, size.width, size.height, radius, bezelWidth]);

  // Zero-re-render pointer & touch specular rim highlight.
  useEffect(() => {
    if (!interactive || mode === 'solid') return undefined;
    const el = hostRef.current;
    if (!el || typeof window === 'undefined') return undefined;

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return undefined;

    const updateFromPoint = (clientX, clientY) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const xPct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
      const yPct = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100));
      el.style.setProperty('--lg-x', `${xPct.toFixed(1)}%`);
      el.style.setProperty('--lg-y', `${yPct.toFixed(1)}%`);
      el.dataset.pointerActive = 'true';
    };

    const onPointerMove = (e) => updateFromPoint(e.clientX, e.clientY);
    const onPointerLeave = () => {
      el.dataset.pointerActive = 'false';
      el.style.setProperty('--lg-x', '24%');
      el.style.setProperty('--lg-y', '12%');
    };
    const onTouchMove = (e) => {
      const t = e.touches?.[0];
      if (t) updateFromPoint(t.clientX, t.clientY);
    };
    const onTouchEnd = onPointerLeave;

    el.addEventListener('pointermove', onPointerMove, { passive: true });
    el.addEventListener('pointerdown', onPointerMove, { passive: true });
    el.addEventListener('pointerleave', onPointerLeave, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerdown', onPointerMove);
      el.removeEventListener('pointerleave', onPointerLeave);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [interactive, mode]);

  const effectiveRadiusCss = typeof radius === 'number' ? `${radius}px` : radius;
  const hasActiveFilter = mode === 'refraction' && Boolean(mapUrl) && size.width >= 4;
  const mergedStyle = {
    '--lg-radius': effectiveRadiusCss,
    ...(hasActiveFilter ? { '--lg-filter': `url(#${filterId})` } : {}),
    ...style,
  };

  return (
    <Component
      ref={hostRef}
      data-glass-mode={mode}
      data-glass-ready={hasActiveFilter ? 'true' : 'false'}
      style={mergedStyle}
      className={`cinova-liquid-glass ${className}`}
      {...rest}
    >
      {hasActiveFilter && (
        <svg
          className="cinova-liquid-glass-svg"
          width="0"
          height="0"
          aria-hidden="true"
          focusable="false"
        >
          <defs>
            <filter
              id={filterId}
              filterUnits="userSpaceOnUse"
              primitiveUnits="userSpaceOnUse"
              x="0"
              y="0"
              width={size.width}
              height={size.height}
              colorInterpolationFilters="sRGB"
            >
              <feImage
                href={mapUrl}
                x="0"
                y="0"
                width={size.width}
                height={size.height}
                preserveAspectRatio="none"
                result="dispMap"
              />
              {chromatic && chromaticFringe > 0 ? (
                <>
                  {/* Red channel — slightly stronger displacement for subtle chromatic fringe */}
                  <feDisplacementMap
                    in="SourceGraphic"
                    in2="dispMap"
                    scale={refractionScale + chromaticFringe}
                    xChannelSelector="R"
                    yChannelSelector="G"
                    result="dispR"
                  />
                  <feColorMatrix
                    in="dispR"
                    type="matrix"
                    values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
                    result="chanR"
                  />
                  {/* Green channel — base refraction */}
                  <feDisplacementMap
                    in="SourceGraphic"
                    in2="dispMap"
                    scale={refractionScale}
                    xChannelSelector="R"
                    yChannelSelector="G"
                    result="dispG"
                  />
                  <feColorMatrix
                    in="dispG"
                    type="matrix"
                    values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
                    result="chanG"
                  />
                  {/* Blue channel — slightly softer displacement for subtle chromatic fringe */}
                  <feDisplacementMap
                    in="SourceGraphic"
                    in2="dispMap"
                    scale={Math.max(1, refractionScale - chromaticFringe)}
                    xChannelSelector="R"
                    yChannelSelector="G"
                    result="dispB"
                  />
                  <feColorMatrix
                    in="dispB"
                    type="matrix"
                    values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
                    result="chanB"
                  />
                  <feBlend in="chanR" in2="chanG" mode="screen" result="rg" />
                  <feBlend in="rg" in2="chanB" mode="screen" result="rgb" />
                </>
              ) : (
                /* Fast single-pass refraction for small icon buttons (3x fewer filter passes) */
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="dispMap"
                  scale={refractionScale}
                  xChannelSelector="R"
                  yChannelSelector="G"
                />
              )}
            </filter>
          </defs>
        </svg>
      )}
      <span className="cinova-liquid-glass-backdrop" aria-hidden="true" />
      <span className="cinova-liquid-glass-edge" aria-hidden="true" />
      <span className="cinova-liquid-glass-specular" aria-hidden="true" />
      <div className={`cinova-liquid-glass-content ${contentClassName}`}>
        {children}
      </div>
    </Component>
  );
}
