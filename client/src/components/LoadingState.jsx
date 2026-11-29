import { useEffect, useState } from 'react';
import { GlassCard } from './GlassPrimitives.jsx';

function resolveVariant(variant, label = '') {
  if (variant) return variant;
  const text = String(label).toLowerCase();
  if (text.includes('dashboard') || text.includes('syncing') || text.includes('report')) return 'dashboard';
  if (text.includes('project')) return 'cards';
  if (text.includes('account') || text.includes('audit') || text.includes('log')) return 'table';
  if (text.includes('notification') || text.includes('ranking') || text.includes('wallet') || text.includes('device')) return 'list';
  return 'compact';
}

export default function LoadingState({
  label = 'Loading data...',
  variant,
  delayMs = 140,
  immediate = false
}) {
  const resolved = resolveVariant(variant, label);
  const [visible, setVisible] = useState(immediate || delayMs <= 0);

  useEffect(() => {
    if (visible) return undefined;
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, visible]);

  if (!visible) {
    return null;
  }

  if (resolved === 'shell') {
    return (
      <div className="loading-shell-center" aria-live="polite">
        <GlassCard tier="primary" className="state-card is-loading loading-shell-pill">
          <span className="glass-spinner" aria-hidden="true" />
          <span>{label}</span>
        </GlassCard>
      </div>
    );
  }

  if (resolved === 'dashboard') {
    return (
      <div className="skeleton-stack" aria-live="polite" aria-label={label}>
        <div className="skeleton-metric-grid">
          {[0, 1, 2, 3].map((i) => (
            <div className="glass glass-tier-secondary skeleton-card skeleton-metric" key={i}>
              <span className="skeleton-line is-icon" />
              <div className="skeleton-copy">
                <span className="skeleton-line is-short" />
                <span className="skeleton-line is-value" />
                <span className="skeleton-line is-sub" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (resolved === 'cards') {
    return (
      <div className="skeleton-card-grid" aria-live="polite" aria-label={label}>
        {[0, 1, 2].map((i) => (
          <div className="glass glass-tier-secondary skeleton-card skeleton-project" key={i}>
            <span className="skeleton-line is-short" />
            <span className="skeleton-line is-title" />
            <span className="skeleton-line is-body" />
            <span className="skeleton-line is-sub" />
          </div>
        ))}
      </div>
    );
  }

  if (resolved === 'table' || resolved === 'list') {
    return (
      <div className="glass glass-tier-secondary skeleton-panel" aria-live="polite" aria-label={label}>
        {[0, 1, 2, 3].map((i) => (
          <div className="skeleton-row" key={i}>
            <span className="skeleton-line is-dot" />
            <span className="skeleton-line is-body" />
            <span className="skeleton-line is-short" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <GlassCard className="state-card is-loading loading-fade-in" aria-live="polite">
      <span className="glass-spinner" aria-hidden="true" />
      <span>{label}</span>
    </GlassCard>
  );
}
