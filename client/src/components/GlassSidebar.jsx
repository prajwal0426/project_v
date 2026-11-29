import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { LogOut, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import Logo from './Logo.jsx';
import {
  GlassNavigation,
  GlassTooltip,
  LiquidGlareLayer,
  handleLiquidGlareMove
} from './GlassPrimitives.jsx';

export default function GlassSidebar({
  navItems,
  page,
  role,
  collapsed = false,
  mobileNavOpen,
  onNavigate,
  onLogout,
  onClose,
  onToggleCollapse
}) {
  const homePage = role === 'company' ? 'company' : role === 'admin' ? 'admin' : 'dashboard';
  const navRef = useRef(null);
  const pillRef = useRef(null);
  const hasMountedRef = useRef(false);

  const syncActivePill = useCallback((smooth = true) => {
    const navEl = navRef.current;
    const pillEl = pillRef.current;
    if (!navEl || !pillEl) return;

    const activeBtn = navEl.querySelector('button.active');
    if (!activeBtn) {
      pillEl.style.opacity = '0';
      return;
    }

    pillEl.style.transition = smooth
      ? 'transform 0.5s cubic-bezier(0.34, 1.2, 0.64, 1), width 0.5s cubic-bezier(0.34, 1.2, 0.64, 1), height 0.5s cubic-bezier(0.34, 1.2, 0.64, 1), opacity 0.25s ease'
      : 'none';
    pillEl.style.opacity = '1';
    pillEl.style.width = `${activeBtn.offsetWidth}px`;
    pillEl.style.height = `${activeBtn.offsetHeight}px`;
    pillEl.style.transform = `translate3d(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px, 0)`;

    if (!smooth) {
      void pillEl.offsetWidth;
    }
  }, []);

  useLayoutEffect(() => {
    const smooth = hasMountedRef.current;
    syncActivePill(smooth);
    hasMountedRef.current = true;
  }, [page, collapsed, navItems.length, mobileNavOpen, syncActivePill]);

  useEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return undefined;
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => syncActivePill(false))
      : null;
    observer?.observe(navEl);
    const onResize = () => syncActivePill(false);
    window.addEventListener('resize', onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [syncActivePill]);

  return (
    <aside
      className={`glass-sidebar glass-tier-primary is-glare-target${collapsed ? ' is-collapsed' : ''}${mobileNavOpen ? ' is-open' : ''}`}
      aria-label="Main navigation"
      onPointerMove={handleLiquidGlareMove}
    >
      <LiquidGlareLayer />
      <div className="sidebar-brand-row">
        <button className="sidebar-brand" type="button" onClick={() => onNavigate(homePage)} aria-label="Go to dashboard">
          <Logo variant="navigation" showText={!collapsed || mobileNavOpen} />
        </button>
        {onToggleCollapse ? (
          <GlassTooltip label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} position="right">
            <button
              className="sidebar-collapse-btn icon-button"
              type="button"
              onClick={onToggleCollapse}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
            >
              {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          </GlassTooltip>
        ) : null}
        {mobileNavOpen ? <button className="sidebar-close icon-button" type="button" onClick={onClose} aria-label="Close navigation"><X size={18} /></button> : null}
      </div>
      <p className="sidebar-label">{collapsed && !mobileNavOpen ? 'NAV' : 'WORKSPACE'}</p>
      <GlassNavigation className="sidebar-nav" ref={navRef}>
        <div className="sidebar-active-pill" ref={pillRef} aria-hidden="true" />
        {navItems.map(({ id, label, icon: Icon, badge }) => {
          const itemButton = (
            <button
              key={id}
              className={page === id ? 'active' : ''}
              type="button"
              onClick={() => onNavigate(id)}
              aria-current={page === id ? 'page' : undefined}
              aria-label={collapsed && !mobileNavOpen ? label : undefined}
            >
              <span className="nav-btn-content">
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
                {id === 'notifications' && badge > 0 ? <small className="nav-count">{badge > 99 ? '99+' : badge}</small> : null}
              </span>
            </button>
          );
          return collapsed && !mobileNavOpen ? (
            <GlassTooltip key={id} label={label} position="right" className="sidebar-tooltip-wrap">
              {itemButton}
            </GlassTooltip>
          ) : itemButton;
        })}
      </GlassNavigation>
      <div className="sidebar-bottom">
        {collapsed && !mobileNavOpen ? (
          <GlassTooltip label="Logout" position="right" className="sidebar-tooltip-wrap">
            <button className="sidebar-logout" type="button" onClick={onLogout} aria-label="Logout">
              <span className="nav-btn-content">
                <LogOut size={18} aria-hidden="true" />
                <span>Logout</span>
              </span>
            </button>
          </GlassTooltip>
        ) : (
          <button className="sidebar-logout" type="button" onClick={onLogout}>
            <span className="nav-btn-content">
              <LogOut size={18} aria-hidden="true" />
              <span>Logout</span>
            </span>
          </button>
        )}
      </div>
    </aside>
  );
}
