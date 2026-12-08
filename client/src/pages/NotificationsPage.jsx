import { useEffect, useMemo, useState } from 'react';
import { Bell, CheckCircle2, MailOpen } from 'lucide-react';
import EmptyState from '../components/EmptyState.jsx';
import LoadingState from '../components/LoadingState.jsx';
import PageIntro from '../components/PageIntro.jsx';
import GlassStatCard from '../components/GlassStatCard.jsx';
import GlassNotificationModal from '../components/GlassNotificationModal.jsx';
import { GlassButton, GlassCard, GlassNotification, GlassTabs } from '../components/GlassPrimitives.jsx';
import { useAppData } from '../context/AppDataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { notificationsApi } from '../services/notifications.js';

export default function NotificationsPage({ setPage }) {
  const { token } = useAuth();
  const { notifications, notificationUnreadCount, setNotifications, setNotificationUnreadCount } = useAppData();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [viewingId, setViewingId] = useState('');
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filterTab, setFilterTab] = useState('all');
  const [selectedNotification, setSelectedNotification] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    notificationsApi.list(token, { limit: 50 })
      .then((response) => {
        if (cancelled) return;
        const rows = Array.isArray(response?.rows) ? response.rows : [];
        setNotifications(rows);
        setTotal(Number(response?.total ?? rows.length));
        setNotificationUnreadCount(Number(response?.unreadCount || 0));
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError.message || 'Unable to load notifications');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [token, setNotifications, setNotificationUnreadCount]);

  async function loadMore() {
    setLoadingMore(true);
    setError('');
    try {
      const response = await notificationsApi.list(token, { limit: 50, skip: notifications.length });
      const rows = Array.isArray(response?.rows) ? response.rows : [];
      setNotifications((current) => [...current, ...rows]);
      setTotal(Number(response?.total ?? notifications.length + rows.length));
      setNotificationUnreadCount(Number(response?.unreadCount || 0));
    } catch (loadError) {
      setError(loadError.message || 'Unable to load more notifications');
    } finally {
      setLoadingMore(false);
    }
  }

  async function openNotification(notification) {
    if (!notification) return;
    setSelectedNotification(notification);
    if (!notification.id || notification.isRead || viewingId === notification.id) return;
    setViewingId(notification.id);
    setError('');
    try {
      const response = await notificationsApi.view(token, notification.id);
      const viewed = response?.notification;
      const merged = { ...notification, ...viewed, isRead: true };
      setSelectedNotification((current) => (current?.id === notification.id ? merged : current));
      setNotifications((current) => current.map((row) => (row.id === notification.id ? { ...row, ...viewed, isRead: true } : row)));
      setNotificationUnreadCount((count) => Math.max(0, count - 1));
    } catch (viewError) {
      setError(viewError.message || 'Unable to open notification');
    } finally {
      setViewingId('');
    }
  }

  const rows = Array.isArray(notifications) ? notifications : [];
  const totalCount = Math.max(Number(total || 0), rows.length);
  const unreadCount = Math.max(Number(notificationUnreadCount || 0), rows.filter((n) => !n.isRead).length);
  const viewedCount = rows.filter((n) => Boolean(n.isRead)).length;

  const filterTabs = useMemo(() => ([
    { id: 'all', label: 'All', count: rows.length },
    { id: 'unread', label: 'Unread', count: rows.filter((n) => !n.isRead).length },
    { id: 'viewed', label: 'Viewed', count: rows.filter((n) => Boolean(n.isRead)).length }
  ]), [rows]);

  const visibleNotifications = rows.filter((notification) => {
    if (filterTab === 'unread') return !notification.isRead;
    if (filterTab === 'viewed') return Boolean(notification.isRead);
    return true;
  });

  return (
    <section className="page">
      <PageIntro
        icon={Bell}
        title="Notifications"
        text="Review platform alerts, priority notices, and updates directly from your account feed."
      />

      <div className="metric-grid notifications-summary-grid" aria-label="Notification summary">
        <GlassStatCard
          icon={Bell}
          tone="purple"
          label="Total Notifications"
          value={totalCount.toLocaleString()}
          detail="Account feed total"
        />
        <GlassStatCard
          icon={MailOpen}
          tone="amber"
          label="Unread"
          value={unreadCount.toLocaleString()}
          detail="Awaiting review"
        />
        <GlassStatCard
          icon={CheckCircle2}
          tone="emerald"
          label="Viewed"
          value={viewedCount.toLocaleString()}
          detail="Marked as read"
        />
      </div>

      {rows.length ? (
        <div className="workspace-toolbar">
          <GlassTabs tabs={filterTabs} activeTab={filterTab} onChange={setFilterTab} ariaLabel="Filter notifications" />
        </div>
      ) : null}

      {loading ? <LoadingState variant="list" label="Loading notifications..." /> : null}
      {error ? <EmptyState title="Notifications unavailable" message={error} /> : null}
      {!loading && !error && !rows.length ? (
        <EmptyState title="No notifications yet" message="Account updates, project notices, and reward alerts will appear here." />
      ) : null}
      {!loading && !error && rows.length && !visibleNotifications.length ? (
        <EmptyState title="No notifications match this filter" message="Switch tabs to view all notifications." />
      ) : null}

      {visibleNotifications.length ? (
        <GlassCard className="panel notification-stack-panel">
          <div className="notification-stack">
            {visibleNotifications.map((notification) => {
              const createdAt = notification?.createdAt || notification?.created_at;
              const categoryMeta = [notification?.category, notification?.type === 'broadcast' ? 'Broadcast' : 'Direct']
                .filter(Boolean)
                .join(' · ');
              return (
                <GlassNotification
                  key={notification?.id || notification?.title}
                  title={notification?.title || 'Notification'}
                  body={notification?.body || 'No details provided'}
                  priority={notification?.priority}
                  meta={categoryMeta}
                  isRead={Boolean(notification?.isRead)}
                  loading={viewingId === notification?.id}
                  timestamp={createdAt ? new Date(createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''}
                  onClick={() => openNotification(notification)}
                />
              );
            })}
          </div>
        </GlassCard>
      ) : null}

      {!loading && rows.length < total ? (
        <div className="notifications-load-more">
          <GlassButton variant="ghost" type="button" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading...' : 'Load more notifications'}
          </GlassButton>
        </div>
      ) : null}

      <GlassNotificationModal
        notification={selectedNotification}
        updating={Boolean(selectedNotification && viewingId === selectedNotification.id)}
        onClose={() => setSelectedNotification(null)}
        onNavigate={setPage}
      />
    </section>
  );
}
