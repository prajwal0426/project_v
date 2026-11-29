import { useState } from 'react';
import {
  Activity, ArrowRight, Bell, BriefcaseBusiness, Building2, CheckCircle2, ClipboardList, Code2, Coins,
  Compass, FileText, IndianRupee, Layers3, ShieldCheck, Trophy, UserRound, Users, Wallet, Zap
} from 'lucide-react';
import EmptyState from './components/EmptyState.jsx';
import LoadingState from './components/LoadingState.jsx';
import GlassNotificationModal from './components/GlassNotificationModal.jsx';
import { GlassCard, GlassNotification } from './components/GlassPrimitives.jsx';
import { useAppData } from './context/AppDataContext.jsx';
import { useAuth } from './context/AuthContext.jsx';
import useApiResource from './hooks/useApiResource.js';
import { adminApi } from './services/api.js';
import { adminNotificationsApi, notificationsApi } from './services/notifications.js';

function money(value) {
  return `₹${Number(value ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function normalizeStatus(status) {
  return String(status || 'open').toLowerCase().trim();
}

function projectProgressValue(project) {
  if (typeof project?.progress === 'number' && !Number.isNaN(project.progress)) {
    return Math.max(0, Math.min(100, project.progress));
  }
  const status = normalizeStatus(project?.status);
  if (status === 'completed') return 100;
  if (['in_progress', 'in-progress', 'active', 'submitted'].includes(status)) return 50;
  return 0;
}

function Stat({ icon: Icon, label, value, detail }) {
  return (
    <GlassCard as="article" className="mobile-stat">
      <div className="mobile-stat-icon"><Icon size={18} aria-hidden="true" /></div>
      <div className="mobile-stat-copy">
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
      </div>
    </GlassCard>
  );
}

function Action({ icon: Icon, children, onClick, primary = false }) {
  return (
    <button className={`mobile-action${primary ? ' is-primary' : ''}`} type="button" onClick={onClick}>
      <Icon size={18} aria-hidden="true" />
      <span>{children}</span>
      <ArrowRight size={16} aria-hidden="true" />
    </button>
  );
}

export default function MobileDashboardPage({ page, setPage }) {
  const { user, token } = useAuth();
  const role = user?.role || (page === 'company' ? 'company' : page === 'admin' ? 'admin' : 'user');
  const { wallet, rankings, projects, notifications, dashboard, setNotifications, setNotificationUnreadCount, loadDashboard, loadProjects, loadRankings } = useAppData();
  const [selectedNotification, setSelectedNotification] = useState(null);
  const [viewingId, setViewingId] = useState('');
  const [adminAuditRows, setAdminAuditRows] = useState([]);
  const [adminNotices, setAdminNotices] = useState([]);

  const { loading, error } = useApiResource(async () => {
    if (role === 'user') {
      await Promise.all([loadDashboard('user', token), loadProjects(), loadRankings()]);
    } else if (role === 'admin') {
      const [, , auditResponse, noticeResponse] = await Promise.all([
        loadDashboard('admin', token),
        loadProjects().catch(() => []),
        adminApi.auditLogs(token).catch(() => null),
        adminNotificationsApi.list(token, { limit: 3 }).catch(() => null)
      ]);
      setAdminAuditRows(Array.isArray(auditResponse?.rows) ? auditResponse.rows : []);
      setAdminNotices(Array.isArray(noticeResponse?.rows) ? noticeResponse.rows : []);
    } else {
      await loadDashboard(role, token);
    }
  }, [role, token]);

  const projectList = Array.isArray(projects) ? projects : [];
  const completedProjects = projectList.filter((project) => normalizeStatus(project?.status) === 'completed').length;
  const activeProjects = projectList.filter((project) => ['in_progress', 'in-progress', 'active', 'open'].includes(normalizeStatus(project?.status))).length;
  const totalSubmissions = projectList.reduce((total, project) => total + Number(project?.submissions ?? 0), 0);
  const progress = projectList.length ? Math.round((completedProjects / projectList.length) * 100) : 0;

  const userId = user?.id || user?._id;
  const matchingRanking = Array.isArray(rankings)
    ? rankings.find((row) => userId && (row?.user_id === userId || row?.userId === userId))
    : null;
  const myRanking = dashboard?.ranking || matchingRanking || null;

  const isAdmin = role === 'admin';
  const isCompany = role === 'company';
  const displayName = user?.name || user?.username || (isAdmin ? 'Administrator' : isCompany ? 'Company workspace' : 'VERTEX member');
  const title = isAdmin ? 'Admin overview' : isCompany ? 'Company overview' : 'Your workspace';

  const stats = isAdmin ? [
    { icon: Users, label: 'Total users', value: Number(dashboard?.users ?? 0).toLocaleString(), detail: 'Registered builders' },
    { icon: Building2, label: 'Companies', value: Number(dashboard?.companies ?? 0).toLocaleString(), detail: 'Registered partners' },
    { icon: BriefcaseBusiness, label: 'Projects', value: projectList.length.toLocaleString(), detail: `${totalSubmissions} submissions` },
    { icon: Wallet, label: 'Withdrawals', value: Number(dashboard?.pending_withdrawals ?? 0).toLocaleString(), detail: 'Pending payout queue' }
  ] : isCompany ? [
    { icon: BriefcaseBusiness, label: 'Projects', value: projectList.length, detail: 'Owned by your company' },
    { icon: Users, label: 'Submissions', value: totalSubmissions, detail: 'Across your projects' },
    { icon: CheckCircle2, label: 'Completed', value: completedProjects, detail: 'Completed projects' }
  ] : [
    { icon: Coins, label: 'Coin balance', value: Number(wallet?.coins ?? 0).toLocaleString(), detail: 'VERTEX Coins' },
    { icon: IndianRupee, label: 'INR wallet', value: money(wallet?.inr), detail: 'Available balance' },
    { icon: Trophy, label: 'Current rank', value: myRanking?.rank ? `#${myRanking.rank}` : '-', detail: myRanking?.badge || 'Unranked yet' },
    { icon: CheckCircle2, label: 'Completed', value: completedProjects, detail: `${activeProjects} active · ${projectList.length} total` }
  ];

  const actions = isAdmin ? [
    { icon: Users, label: 'Manage users', page: 'admin-users', primary: true },
    { icon: Building2, label: 'Manage companies', page: 'admin-companies' },
    { icon: FileText, label: 'Open reports', page: 'admin-reports' },
    { icon: ShieldCheck, label: 'Security', page: 'admin-security' }
  ] : isCompany ? [
    { icon: BriefcaseBusiness, label: 'Manage projects', page: 'projects', primary: true },
    { icon: Bell, label: 'Notifications', page: 'notifications' }
  ] : [
    { icon: Compass, label: 'Browse projects', page: 'projects', primary: true },
    { icon: Trophy, label: 'View rankings', page: 'rankings' },
    { icon: Wallet, label: 'Open wallet', page: 'wallet' },
    { icon: UserRound, label: 'View profile', page: 'profile' }
  ];

  async function openNotification(notification) {
    if (!notification) return;
    setSelectedNotification(notification);
    if (!notification.id || notification.isRead || viewingId === notification.id) return;
    setViewingId(notification.id);
    try {
      const response = await notificationsApi.view(token, notification.id);
      const viewed = response?.notification;
      const merged = { ...notification, ...viewed, isRead: true };
      setSelectedNotification((current) => (current?.id === notification.id ? merged : current));
      setNotifications((current) => current.map((row) => (row.id === notification.id ? { ...row, ...viewed, isRead: true } : row)));
      setNotificationUnreadCount((count) => Math.max(0, count - 1));
    } catch {
      // Keep dialog open even if marking view fails.
    } finally {
      setViewingId('');
    }
  }

  return (
    <section className="mobile-page mobile-dashboard-page">
      <header className="mobile-welcome glass">
        <span className="mobile-eyebrow"><Zap size={13} aria-hidden="true" />{title}</span>
        <h1>Welcome back, {displayName}</h1>
        <p>{isAdmin ? 'Manage VERTEX activity and accounts.' : isCompany ? 'Keep your projects and participants moving.' : 'Build projects, earn rewards and climb the rankings.'}</p>
        {isCompany ? (
          <Action icon={BriefcaseBusiness} primary onClick={() => setPage('projects')}>Open company projects</Action>
        ) : !isAdmin ? (
          <div className="mobile-welcome-actions">
            <Action icon={Compass} primary onClick={() => setPage('projects')}>Browse projects</Action>
            <Action icon={Trophy} onClick={() => setPage('rankings')}>View rankings</Action>
          </div>
        ) : (
          <div className="mobile-welcome-actions">
            <Action icon={Bell} primary onClick={() => setPage('admin-notifications')}>Notifications</Action>
            <Action icon={ShieldCheck} onClick={() => setPage('admin-security')}>Security</Action>
          </div>
        )}
      </header>

      {loading ? <LoadingState label="Loading dashboard..." /> : null}
      {error ? <EmptyState title="Dashboard data unavailable" message={error} /> : null}

      <section className="mobile-stat-grid" aria-label="Account summary">
        {stats.map((stat) => <Stat key={stat.label} {...stat} />)}
      </section>

      {!isAdmin ? (
        <GlassCard className="mobile-panel mobile-progress-panel">
          <div className="mobile-section-heading"><div><span className="mobile-eyebrow">PROGRESS</span><h2>Project progress</h2></div><strong>{progress}%</strong></div>
          <div className="mobile-progress-track" role="progressbar" aria-label="Completed project progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
          <p>{completedProjects} of {projectList.length} projects completed · {activeProjects} active</p>
        </GlassCard>
      ) : null}

      <section className="mobile-panel mobile-quick-actions">
        <div className="mobile-section-heading"><div><span className="mobile-eyebrow">SHORTCUTS</span><h2>Quick actions</h2></div><Zap size={19} aria-hidden="true" /></div>
        <div className="mobile-quick-actions-grid">
          {actions.map((action) => <Action key={`${action.page}-${action.label}`} icon={action.icon} primary={action.primary} onClick={() => setPage(action.page)}>{action.label}</Action>)}
        </div>
      </section>

      {!isAdmin ? (
        <>
          <GlassCard className="mobile-panel">
            <div className="mobile-section-heading"><div><span className="mobile-eyebrow">LATEST</span><h2>Notifications</h2></div><button type="button" className="mobile-text-action" onClick={() => setPage('notifications')}>See all</button></div>
            {notifications?.length ? (
              <div className="notification-stack">
                {notifications.slice(0, 3).map((notification) => {
                  const timestamp = notification?.created_at || notification?.createdAt;
                  return (
                    <GlassNotification
                      key={notification.id || notification.title}
                      className="is-compact"
                      title={notification.title || 'Notification'}
                      body={notification.body || 'No details provided'}
                      priority={notification.priority}
                      isRead={Boolean(notification.isRead)}
                      loading={viewingId === notification.id}
                      timestamp={timestamp ? new Date(timestamp).toLocaleDateString() : ''}
                      onClick={() => openNotification(notification)}
                    />
                  );
                })}
              </div>
            ) : <p className="mobile-empty-copy">No notifications yet.</p>}
          </GlassCard>

          <GlassCard className="mobile-panel">
            <div className="mobile-section-heading"><div><span className="mobile-eyebrow">WORKSPACE</span><h2>{isCompany ? 'My projects' : 'Recent projects'}</h2></div><button type="button" className="mobile-text-action" onClick={() => setPage('projects')}>See all</button></div>
            {projectList.length ? projectList.slice(0, 3).map((project) => {
              const pct = projectProgressValue(project);
              return (
                <article className="mobile-list-row" key={project.id || project.title}>
                  <Layers3 size={17} aria-hidden="true" />
                  <div className="mobile-project-row-copy">
                    <div className="mobile-project-row-head">
                      <strong>{project.title || 'Untitled project'}</strong>
                      <span className={`status-pill status-${normalizeStatus(project.status)}`}>{project.status || 'open'}</span>
                    </div>
                    <p>{project.category || project.difficulty || 'Project'}{project.coin_reward ? ` · ${Number(project.coin_reward).toLocaleString()} coins` : ''}</p>
                    <div className="mobile-progress-track is-thin" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
                  </div>
                </article>
              );
            }) : <div className="mobile-empty-copy"><p>No projects yet.</p><button type="button" className="mobile-inline-action" onClick={() => setPage('projects')}>Explore projects <ArrowRight size={15} /></button></div>}
          </GlassCard>
        </>
      ) : (
        <>
          <GlassCard className="mobile-panel">
            <div className="mobile-section-heading"><div><span className="mobile-eyebrow">ACTIVITY</span><h2>Platform activity</h2></div><Activity size={19} aria-hidden="true" /></div>
            {adminAuditRows.length ? adminAuditRows.slice(0, 3).map((row) => (
              <article className="mobile-list-row" key={row.id || `${row.action}-${row.created_at}`}>
                <ClipboardList size={17} aria-hidden="true" />
                <div><strong>{row.action || 'Admin action'}</strong><p>{row.reason || `${row.target_type || ''} ${row.target_id || '-'}`.trim()}</p></div>
              </article>
            )) : <p className="mobile-empty-copy">No recent admin audit activity.</p>}
          </GlassCard>

          <GlassCard className="mobile-panel">
            <div className="mobile-section-heading"><div><span className="mobile-eyebrow">ALERTS</span><h2>Admin notifications</h2></div><button type="button" className="mobile-text-action" onClick={() => setPage('admin-notifications')}>See all</button></div>
            {adminNotices.length ? (
              <div className="notification-stack">
                {adminNotices.slice(0, 3).map((notification) => {
                  const timestamp = notification?.createdAt || notification?.created_at;
                  return (
                    <GlassNotification
                      key={notification.id || notification.title}
                      className="is-compact"
                      title={notification.title || 'Notification'}
                      body={notification.body || 'No details provided'}
                      priority={notification.priority}
                      isRead={notification.type === 'broadcast' ? Number(notification.readCount || 0) > 0 : Boolean(notification.isRead)}
                      timestamp={timestamp ? new Date(timestamp).toLocaleDateString() : ''}
                      onClick={() => setSelectedNotification(notification)}
                    />
                  );
                })}
              </div>
            ) : <p className="mobile-empty-copy">No sent notifications found.</p>}
          </GlassCard>
        </>
      )}
      <GlassNotificationModal
        notification={selectedNotification}
        updating={Boolean(selectedNotification && viewingId === selectedNotification.id)}
        onClose={() => setSelectedNotification(null)}
        onNavigate={setPage}
      />
    </section>
  );
}
