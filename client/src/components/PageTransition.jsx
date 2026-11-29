import { useEffect, useRef, useState } from 'react';

const EXIT_DURATION_MS = 90;
const ENTER_DURATION_MS = 220;

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Shared GPU-composited route/page transition wrapper.
 * Quickly fades out outgoing content (90ms) and enters the latest route immediately without queueing delays.
 */
export default function PageTransition({ routeKey, variant = 'page', className = '', children }) {
  const [rendered, setRendered] = useState(() => ({ key: routeKey, children }));
  const [phase, setPhase] = useState(() => (prefersReducedMotion() ? 'idle' : 'entering'));
  const latestRef = useRef({ key: routeKey, children });
  latestRef.current = { key: routeKey, children };
  const exitTimerRef = useRef(0);
  const enterTimerRef = useRef(0);

  useEffect(() => {
    if (routeKey === rendered.key) {
      setRendered({ key: routeKey, children });
      return undefined;
    }

    window.clearTimeout(exitTimerRef.current);
    window.clearTimeout(enterTimerRef.current);

    if (prefersReducedMotion()) {
      setRendered({ key: routeKey, children });
      setPhase('idle');
      return undefined;
    }

    setPhase('exiting');
    exitTimerRef.current = window.setTimeout(() => {
      setRendered({ ...latestRef.current });
      setPhase('entering');
      enterTimerRef.current = window.setTimeout(() => setPhase('idle'), ENTER_DURATION_MS);
    }, EXIT_DURATION_MS);

    return undefined;
  }, [routeKey, children, rendered.key]);

  useEffect(() => {
    if (phase !== 'entering') return undefined;
    enterTimerRef.current = window.setTimeout(() => setPhase('idle'), ENTER_DURATION_MS);
    return () => window.clearTimeout(enterTimerRef.current);
  }, [phase]);

  useEffect(() => () => {
    window.clearTimeout(exitTimerRef.current);
    window.clearTimeout(enterTimerRef.current);
  }, []);

  const displayChildren = rendered.key === routeKey ? children : rendered.children;

  return (
    <div
      key={rendered.key}
      className={`vertex-route-stage variant-${variant} is-${phase}${className ? ` ${className}` : ''}`}
    >
      {displayChildren}
    </div>
  );
}
