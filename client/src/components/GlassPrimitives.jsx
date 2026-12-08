import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, Moon, Search, Sun, X } from 'lucide-react';

function classes(...values) {
  return values.filter(Boolean).join(' ');
}

/** Updates --lg-x and --lg-y CSS coordinates on mouse-capable pointers without triggering React re-renders. */
export function handleLiquidGlareMove(event) {
  if (event.pointerType && event.pointerType !== 'mouse') return;
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--lg-x', `${event.clientX - rect.left}px`);
  el.style.setProperty('--lg-y', `${event.clientY - rect.top}px`);
}

/** Non-interactive glare layer illuminated along the cursor inside .is-glare-target surfaces. */
export function LiquidGlareLayer({ className }) {
  return (
    <span className={classes('liquid-glare-container', className)} aria-hidden="true">
      <span className="liquid-glare" />
    </span>
  );
}

/** Animated Sun / Moon icon pair synced with dark/bright theme switching. */
export function LiquidThemeIcon({ isDark = true, size = 18 }) {
  return (
    <span className={`theme-icon-wrapper${isDark ? ' is-dark' : ''}`} aria-hidden="true">
      <Sun className="sun" size={size} />
      <Moon className="moon" size={size} />
    </span>
  );
}

export function GlassCard({
  as: Element = 'section',
  tier = 'secondary',
  glare = true,
  className,
  children,
  onPointerMove,
  ...props
}) {
  const enableGlare = glare && !['input', 'textarea', 'select', 'img'].includes(Element);
  return (
    <Element
      className={classes('glass', `glass-tier-${tier}`, enableGlare && 'is-glare-target', className)}
      onPointerMove={enableGlare ? (event) => {
        handleLiquidGlareMove(event);
        onPointerMove?.(event);
      } : onPointerMove}
      {...props}
    >
      {enableGlare ? <LiquidGlareLayer /> : null}
      {children}
    </Element>
  );
}

export function GlassButton({ variant = 'ghost', className, type = 'button', children, ...props }) {
  return (
    <button className={classes('glass-button', 'glass-tier-interactive', variant, className)} type={type} {...props}>
      {children}
    </button>
  );
}

export const GlassInput = forwardRef(function GlassInput({ as: Element = 'input', className, ...props }, ref) {
  return <Element ref={ref} className={classes('glass-input-control', className)} {...props} />;
});

export function GlassTable({ className, children, ...props }) {
  return <div className={classes('admin-table', 'glass', className)} {...props}>{children}</div>;
}

export function GlassNavigation({ className, children, ...props }) {
  return <nav className={classes('glass-navigation', className)} {...props}>{children}</nav>;
}

export function GlassDropdown({ open, onOpenChange, className, children }) {
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    function handlePointerDown(event) {
      if (!rootRef.current?.contains(event.target)) onOpenChange(false);
    }

    function handleKeyDown(event) {
      if (event.key !== 'Escape') return;
      onOpenChange(false);
      rootRef.current?.querySelector('[aria-haspopup="menu"]')?.focus();
    }

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onOpenChange]);

  return <div className={classes('profile-menu-wrap', className)} ref={rootRef}>{children}</div>;
}

export function GlassModal({ onClose, labelledBy, className, closeLabel = 'Close dialog', children }) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const closingRef = useRef(false);
  const closeTimerRef = useRef(0);
  const [closing, setClosing] = useState(false);
  onCloseRef.current = onClose;

  const triggerClose = useCallback(() => {
    if (closingRef.current) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      onCloseRef.current?.();
      return;
    }
    closingRef.current = true;
    setClosing(true);
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closingRef.current = false;
      setClosing(false);
      onCloseRef.current?.();
    }, 145);
  }, []);

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  useEffect(() => {
    const previousFocus = document.activeElement;
    dialogRef.current?.focus();

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        triggerClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;

      const focusable = [...dialogRef.current.querySelectorAll(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      )];
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [triggerClose]);

  return (
    <div
      className={classes('legal-modal-layer', closing && 'is-closing')}
      role="presentation"
      onClick={(event) => { if (event.target === event.currentTarget) triggerClose(); }}
    >
      <article
        className={classes('legal-modal', 'glass', 'glass-tier-primary', closing && 'is-closing', className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        ref={dialogRef}
      >
        <button className="auth-close icon-button" type="button" onClick={triggerClose} aria-label={closeLabel}><X size={18} /></button>
        {children}
      </article>
    </div>
  );
}

/** Search field styled with Apple-inspired Liquid Glass translucency and optional clear button. */
export function GlassSearch({
  value = '',
  onChange,
  onClear,
  placeholder = 'Search...',
  label = 'Search',
  className,
  inputProps = {},
}) {
  const inputRef = useRef(null);
  const hasValue = String(value).length > 0;

  function handleClear() {
    if (onClear) {
      onClear();
    } else if (onChange) {
      onChange({ target: { value: '' }, currentTarget: { value: '' } });
    }
    inputRef.current?.focus();
  }

  return (
    <label className={classes('glass-search', 'glass', className)} aria-label={label}>
      <Search size={16} aria-hidden="true" className="glass-search-icon" />
      <GlassInput
        ref={inputRef}
        type="search"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        {...inputProps}
      />
      {hasValue ? (
        <button
          type="button"
          className="glass-search-clear"
          onClick={handleClear}
          aria-label="Clear search"
        >
          <X size={14} aria-hidden="true" />
        </button>
      ) : null}
    </label>
  );
}

/** Segmented Liquid Glass tab control with animated active indicator and keyboard left/right support. */
export function GlassTabs({ tabs = [], activeTab, onChange, ariaLabel = 'Tabs', className }) {
  const listRef = useRef(null);
  const pillRef = useRef(null);
  const mountedRef = useRef(false);

  const syncPill = useCallback((smooth = true) => {
    const listEl = listRef.current;
    const pillEl = pillRef.current;
    if (!listEl || !pillEl) return;
    const activeBtn = listEl.querySelector('.glass-tab.is-active');
    if (!activeBtn) {
      pillEl.style.opacity = '0';
      return;
    }
    pillEl.style.transition = smooth
      ? 'transform 0.36s cubic-bezier(0.34, 1.2, 0.64, 1), width 0.36s cubic-bezier(0.34, 1.2, 0.64, 1), opacity 0.2s ease'
      : 'none';
    pillEl.style.opacity = '1';
    pillEl.style.width = `${activeBtn.offsetWidth}px`;
    pillEl.style.height = `${activeBtn.offsetHeight}px`;
    pillEl.style.transform = `translate3d(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px, 0)`;
    if (!smooth) void pillEl.offsetWidth;
  }, []);

  useLayoutEffect(() => {
    syncPill(mountedRef.current);
    mountedRef.current = true;
  }, [activeTab, tabs.length, syncPill]);

  useEffect(() => {
    const listEl = listRef.current;
    if (!listEl) return undefined;
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => syncPill(false))
      : null;
    observer?.observe(listEl);
    return () => observer?.disconnect();
  }, [syncPill]);

  function handleKeyDown(event, index) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = tabs[(index + delta + tabs.length) % tabs.length];
    if (next) onChange?.(next.id);
  }

  return (
    <div className={classes('glass-tabs', 'glass', className)} role="tablist" aria-label={ariaLabel} ref={listRef}>
      <div className="glass-tab-pill" ref={pillRef} aria-hidden="true" />
      {tabs.map((tab, index) => {
        const Icon = tab.icon;
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={classes('glass-tab', selected && 'is-active')}
            onClick={() => onChange?.(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {Icon ? <Icon size={15} aria-hidden="true" /> : null}
            <span>{tab.label}</span>
            {typeof tab.count === 'number' ? <span className="glass-tab-count">{tab.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Notification row card with read/unread visual state, optional priority pill, and click or action slot. */
export function GlassNotification({
  title,
  body,
  timestamp,
  meta,
  priority,
  isRead = false,
  loading = false,
  icon: Icon = Bell,
  onClick,
  action,
  className,
  children,
}) {
  const clickable = typeof onClick === 'function';
  const normalizedPriority = String(priority || '').trim().toLowerCase();
  const priorityTone = normalizedPriority === 'urgent'
    ? 'urgent'
    : normalizedPriority === 'high'
      ? 'high'
      : normalizedPriority === 'low'
        ? 'low'
        : normalizedPriority === 'medium' || normalizedPriority === 'normal'
          ? 'medium'
          : '';
  const priorityLabel = normalizedPriority
    ? normalizedPriority.charAt(0).toUpperCase() + normalizedPriority.slice(1)
    : '';

  const content = (
    <>
      <span className="glass-notification-icon" aria-hidden="true">
        <Icon size={17} />
      </span>
      <div className="glass-notification-body">
        <div className="glass-notification-head">
          <strong>{title}</strong>
          <div className="glass-notification-pills">
            {priorityLabel ? (
              <span className={classes('priority-pill', 'is-compact', `tone-${priorityTone}`)}>
                <i aria-hidden="true" />
                {priorityLabel}
              </span>
            ) : null}
            <span className={classes('glass-notification-status', isRead ? 'is-read' : 'is-unread')}>
              {loading ? 'Opening...' : isRead ? 'Viewed' : 'Unread'}
            </span>
          </div>
        </div>
        {body ? <p className="glass-notification-text">{body}</p> : null}
        {meta ? <span className="glass-notification-meta">{meta}</span> : null}
        {children}
      </div>
      {timestamp ? <small className="glass-notification-time">{timestamp}</small> : null}
    </>
  );

  if (clickable && !action) {
    return (
      <button
        type="button"
        className={classes('glass-notification', 'activity', 'is-glare-target', !isRead && 'is-unread', className)}
        onClick={onClick}
        onPointerMove={handleLiquidGlareMove}
        aria-busy={loading}
      >
        <LiquidGlareLayer />
        {content}
      </button>
    );
  }

  return (
    <article
      className={classes('glass-notification', 'activity', clickable && 'is-glare-target', !isRead && 'is-unread', clickable && 'is-clickable', className)}
      onClick={clickable ? onClick : undefined}
      onPointerMove={clickable ? handleLiquidGlareMove : undefined}
    >
      {clickable ? <LiquidGlareLayer /> : null}
      {content}
      {action ? <div className="glass-notification-actions">{action}</div> : null}
    </article>
  );
}

/** Lightweight translucent Liquid Glass tooltip shown on hover and keyboard focus. */
export function GlassTooltip({ label, position = 'bottom', className, children }) {
  if (!label) return children;
  return (
    <span className={classes('glass-tooltip-wrap', `pos-${position}`, className)}>
      {children}
      <span className="glass-tooltip" role="tooltip">
        {label}
      </span>
    </span>
  );
}
