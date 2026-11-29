import { ArrowUpRight, Bell, CalendarClock, CheckCircle2, ExternalLink, Link2, Sparkles, Tag } from 'lucide-react';
import { GlassButton, GlassModal } from './GlassPrimitives.jsx';

const INTERNAL_ROUTE_MAP = {
  '/dashboard': { page: 'dashboard', label: 'Open Dashboard' },
  '/projects': { page: 'projects', label: 'Open Projects' },
  '/rankings': { page: 'rankings', label: 'Open Rankings' },
  '/wallet': { page: 'wallet', label: 'Open Wallet' },
  '/notifications': { page: 'notifications', label: 'Open Notifications' },
  '/profile': { page: 'profile', label: 'Open Profile' },
  '/company': { page: 'company', label: 'Open Company Workspace' },
  '/features': { page: 'features', label: 'View Features' },
  '/ecosystem': { page: 'ecosystem', label: 'View Ecosystem' },
  '/about': { page: 'about', label: 'View About VERTEX' },
  '/contact': { page: 'contact', label: 'Contact Support' }
};

const PRIORITY_META = {
  urgent: { label: 'Urgent', tone: 'urgent' },
  high: { label: 'High', tone: 'high' },
  medium: { label: 'Medium', tone: 'medium' },
  normal: { label: 'Normal', tone: 'medium' },
  low: { label: 'Low', tone: 'low' }
};

function resolvePriority(priority) {
  const raw = String(priority || '').trim().toLowerCase();
  if (!raw) return { label: 'Priority not specified', tone: 'neutral' };
  return PRIORITY_META[raw] || { label: raw.charAt(0).toUpperCase() + raw.slice(1), tone: 'medium' };
}

function formatDateTime(value) {
  if (!value) return 'Not available';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not available';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function extractSafeLinks(notification) {
  if (!notification) return [];
  const candidates = [];
  const rawFields = [
    notification.url,
    notification.link,
    notification.actionUrl,
    notification.relatedUrl,
    notification.href
  ];

  for (const candidate of rawFields) {
    if (typeof candidate === 'string' && candidate.trim()) {
      candidates.push({ raw: candidate.trim(), label: notification.actionLabel || '' });
    }
  }

  if (Array.isArray(notification.links)) {
    for (const entry of notification.links) {
      if (typeof entry === 'string' && entry.trim()) {
        candidates.push({ raw: entry.trim(), label: '' });
      } else if (entry && typeof entry.url === 'string' && entry.url.trim()) {
        candidates.push({ raw: entry.url.trim(), label: entry.label || '' });
      }
    }
  }

  const bodyText = String(notification.body || '');
  const urlMatches = bodyText.match(/https?:\/\/[^\s<>"')]+/gi) || [];
  for (const match of urlMatches) {
    candidates.push({ raw: match.replace(/[.,;!?]+$/, ''), label: '' });
  }

  const seen = new Set();
  const safe = [];

  for (const item of candidates) {
    const raw = item.raw;
    if (seen.has(raw)) continue;

    if (raw.startsWith('/') && !raw.startsWith('//')) {
      const cleanPath = raw.split('?')[0].split('#')[0];
      const mapped = INTERNAL_ROUTE_MAP[cleanPath];
      seen.add(raw);
      safe.push({
        kind: 'internal',
        href: raw,
        page: mapped?.page || null,
        label: item.label || mapped?.label || `Go to ${cleanPath}`,
        destination: `VERTEX · ${cleanPath}`
      });
      continue;
    }

    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        seen.add(parsed.href);
        safe.push({
          kind: 'external',
          href: parsed.href,
          label: item.label || `Open ${parsed.hostname}`,
          destination: parsed.hostname
        });
      }
    } catch {
      // Ignore invalid or unsafe URL strings.
    }
  }

  return safe;
}

/** Apple-inspired Liquid Glass notification detail dialog backed by real API notification fields. */
export default function GlassNotificationModal({
  notification,
  onClose,
  onNavigate,
  updating = false
}) {
  if (!notification) return null;

  const priorityInfo = resolvePriority(notification.priority);
  const category = notification.category ? String(notification.category) : 'general';
  const typeLabel = notification.type === 'broadcast' ? 'Broadcast' : 'Direct notice';
  const createdAt = notification.createdAt || notification.created_at;
  const links = extractSafeLinks(notification);

  function handleInternalLink(link) {
    if (link.page && typeof onNavigate === 'function') {
      onClose?.();
      onNavigate(link.page);
    } else if (link.href) {
      window.history.pushState({}, '', link.href);
      window.dispatchEvent(new PopStateEvent('popstate'));
      onClose?.();
    }
  }

  return (
    <GlassModal
      onClose={onClose}
      labelledBy="notification-detail-title"
      closeLabel="Close notification details"
      className="notification-detail-modal"
    >
      <div className="notification-modal-head">
        <span className="notification-modal-icon" aria-hidden="true">
          <Bell size={20} />
        </span>
        <div className="notification-modal-badges">
          <span className={`priority-pill tone-${priorityInfo.tone}`}>
            <i aria-hidden="true" />
            {priorityInfo.label}
          </span>
          <span className="notification-meta-pill">
            <Tag size={12} aria-hidden="true" />
            {category}
          </span>
          <span className="notification-meta-pill">
            <Sparkles size={12} aria-hidden="true" />
            {typeLabel}
          </span>
          <span className={`glass-notification-status ${notification.isRead ? 'is-read' : 'is-unread'}`}>
            {updating ? 'Marking viewed...' : notification.isRead ? 'Viewed' : 'Unread'}
          </span>
        </div>
      </div>

      <h2 id="notification-detail-title" className="notification-modal-title">
        {notification.title || 'Notification'}
      </h2>

      <div className="notification-modal-body">
        <p>{notification.body || 'No additional message details were provided for this notification.'}</p>
      </div>

      {links.length ? (
        <div className="notification-modal-links" aria-label="Related links">
          <span className="notification-links-heading">
            <Link2 size={14} aria-hidden="true" />
            Related links
          </span>
          <div className="notification-links-list">
            {links.map((link) => (
              link.kind === 'external' ? (
                <a
                  key={link.href}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="notification-link-card"
                >
                  <ExternalLink size={15} aria-hidden="true" />
                  <div>
                    <strong>{link.label}</strong>
                    <small>{link.destination}</small>
                  </div>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              ) : (
                <button
                  key={link.href}
                  type="button"
                  className="notification-link-card"
                  onClick={() => handleInternalLink(link)}
                >
                  <Link2 size={15} aria-hidden="true" />
                  <div>
                    <strong>{link.label}</strong>
                    <small>{link.destination}</small>
                  </div>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </button>
              )
            ))}
          </div>
        </div>
      ) : null}

      <dl className="notification-modal-meta-grid">
        <div>
          <dt><CalendarClock size={13} aria-hidden="true" />Received</dt>
          <dd>{formatDateTime(createdAt)}</dd>
        </div>
        {notification.viewedAt ? (
          <div>
            <dt><CheckCircle2 size={13} aria-hidden="true" />Viewed</dt>
            <dd>{formatDateTime(notification.viewedAt)}</dd>
          </div>
        ) : null}
        {notification.expiresAt ? (
          <div>
            <dt><CalendarClock size={13} aria-hidden="true" />Expires</dt>
            <dd>{formatDateTime(notification.expiresAt)}</dd>
          </div>
        ) : null}
      </dl>

      <div className="notification-modal-footer">
        <GlassButton variant="primary" type="button" onClick={onClose}>
          Close
        </GlassButton>
      </div>
    </GlassModal>
  );
}
