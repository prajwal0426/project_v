import { useState } from 'react';
import {
  ArrowRight, ArrowUpRight, Bell, BriefcaseBusiness, CheckCircle2, Code2, Coins,
  Compass, IndianRupee, Layers3, Sparkles, Trophy, UserRound, Wallet, Zap
} from 'lucide-react';
import EmptyState from '../components/EmptyState.jsx';
import LoadingState from '../components/LoadingState.jsx';
import ProgressSystem from '../components/ProgressSystem.jsx';
import GlassStatCard from '../components/GlassStatCard.jsx';
import GlassNotificationModal from '../components/GlassNotificationModal.jsx';
import { GlassButton, GlassCard, GlassNotification } from '../components/GlassPrimitives.jsx';
import { useAppData } from '../context/AppDataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useApiResource from '../hooks/useApiResource.js';
import { notificationsApi } from '../services/notifications.js';

function formatMoney(value) {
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

export default function UserDashboard({ setPage }) {
  const { user, token } = useAuth();
  const {
    wallet,
    rankings,
    projects,
    notifications,
    dashboard,
    setNotifications,
    setNotificationUnreadCount,
    loadDashboard,
    loadProjects,
    loadRankings
  } = useAppData();
  const [viewingNotificationId, setViewingNotificationId] = useState('');
  const [selectedNotification, setSelectedNotification] = useState(null);

  const { loading, error } = useApiResource(async () => {
    await Promise.all([loadDashboard('user', token), loadProjects(), loadRankings()]);
  }, [token]);

  const projectList = Array.isArray(projects) ? projects : [];
  const completedProjects = projectList.filter((project) => normalizeStatus(project?.status) === 'completed');
  const inProgressProjects = projectList.filter((project) =>
    ['in_progress', 'in-progress', 'active', 'open'].includes(normalizeStatus(project?.status))
  );
  const completedCount = completedProjects.length;
  const inProgressCount = inProgressProjects.length;
  const projectProgress = projectList.length ? Math.round((completedCount / projectList.length) * 100) : 0;

  const userId = user?.id || user?._id;
  const matchingRanking = Array.isArray(rankings)
    ? rankings.find((row) => userId && (row?.user_id === userId || row?.userId === userId))
    : null;
  const myRanking = dashboard?.ranking || matchingRanking || null;
  const pendingInr = Number(wallet?.pendingInr ?? 0);

  async function handleNotificationClick(notification) {
    if (!notification) return;
    setSelectedNotification(notification);
    if (!notification.id || notification.isRead || viewingNotificationId === notification.id) {
      return;
    }
    setViewingNotificationId(notification.id);
    try {
      const response = await notificationsApi.view(token, notification.id);
      const viewed = response?.notification;
      const merged = { ...notification, ...viewed, isRead: true };
      setSelectedNotification((current) => (current?.id === notification.id ? merged : current));
      setNotifications((current) =>
        current.map((row) => (row.id === notification.id ? { ...row, ...viewed, isRead: true } : row))
      );
      setNotificationUnreadCount((count) => Math.max(0, count - 1));
    } catch {
      // Keep modal open even if background view marking fails.
    } finally {
      setViewingNotificationId('');
    }
  }

  return (
    <section className="page user-dashboard-page">
      <GlassCard tier="primary" className="dash-head padded">
        <div className="dash-hero-copy">
          <span className="dash-kicker">
            <Sparkles size={13} aria-hidden="true" />
            VERTEX WORKSPACE
          </span>
          <h2>Welcome back, {user?.name || user?.username || 'VERTEX member'}!</h2>
          <p>Build real-world projects, earn verified rewards, and track your rank telemetry in one unified workspace.</p>
          <div className="dash-hero-actions">
            <GlassButton variant="primary" type="button" onClick={() => setPage('projects')}>
              <Compass size={17} aria-hidden="true" />
              Browse Projects
            </GlassButton>
            <GlassButton variant="ghost" type="button" onClick={() => setPage('rankings')}>
              <Trophy size={17} aria-hidden="true" />
              View Rankings
            </GlassButton>
          </div>
        </div>
      </GlassCard>

      {loading && !dashboard && !projectList.length ? <LoadingState variant="dashboard" label="Syncing dashboard metrics..." /> : null}
      {error ? <EmptyState title="Dashboard data unavailable" message={error} /> : null}

      <div className="metric-grid" aria-label="Account performance metrics">
        <GlassStatCard
          icon={Coins}
          tone="purple"
          label="Coin Balance"
          value={Number(wallet?.coins ?? 0).toLocaleString()}
          detail="Earned VERTEX coins"
        />
        <GlassStatCard
          icon={IndianRupee}
          tone="indigo"
          label="INR Wallet Balance"
          value={formatMoney(wallet?.inr)}
          detail={pendingInr > 0 ? `${formatMoney(pendingInr)} pending` : 'Available balance'}
        />
        <GlassStatCard
          icon={Trophy}
          tone="amber"
          label="Current Rank"
          value={myRanking?.rank ? `#${myRanking.rank}` : '-'}
          detail={myRanking?.badge || 'Unranked this cycle'}
        />
        <GlassStatCard
          icon={CheckCircle2}
          tone="emerald"
          label="Projects Completed"
          value={completedCount.toLocaleString()}
          detail={`${inProgressCount} active · ${projectList.length} total`}
        />
      </div>

      <div className="split-grid">
        <ProgressSystem
          projectProgress={projectProgress}
          completedCount={completedCount}
          inProgressCount={inProgressCount}
          totalCount={projectList.length}
          focusProject={inProgressProjects[0] || projectList[0] || null}
          onOpenProjects={() => setPage('projects')}
          compact
        />

        <GlassCard className="panel notifications-preview-panel">
          <div className="panel-heading-row notification-heading">
            <h3><Bell size={19} aria-hidden="true" />Recent Notifications</h3>
            <button className="text-action" type="button" onClick={() => setPage('notifications')}>
              View All <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          </div>
          {notifications?.length ? (
            <div className="notification-stack">
              {notifications.slice(0, 4).map((notification) => {
                const timestamp = notification?.created_at || notification?.createdAt;
                return (
                  <GlassNotification
                    key={notification?.id || notification?.title}
                    title={notification?.title || 'Notification'}
                    body={notification?.body || 'No details provided'}
                    priority={notification?.priority}
                    isRead={Boolean(notification?.isRead)}
                    loading={viewingNotificationId === notification?.id}
                    timestamp={timestamp ? new Date(timestamp).toLocaleDateString() : ''}
                    onClick={() => handleNotificationClick(notification)}
                  />
                );
              })}
            </div>
          ) : (
            <p className="dashboard-empty-copy">No notifications yet.</p>
          )}
        </GlassCard>
      </div>

      <GlassCard className="panel quick-actions-panel">
        <div className="panel-heading-row">
          <h3><Zap size={18} aria-hidden="true" />Quick Actions</h3>
          <span className="panel-subtle-hint">Jump straight to core modules</span>
        </div>
        <div className="quick-actions-grid is-four-col">
          <GlassButton variant="ghost" type="button" onClick={() => setPage('projects')}>
            <Code2 size={18} aria-hidden="true" />
            <b>Browse Projects</b>
            <ArrowRight size={15} className="action-arrow" aria-hidden="true" />
          </GlassButton>
          <GlassButton variant="ghost" type="button" onClick={() => setPage('rankings')}>
            <Trophy size={18} aria-hidden="true" />
            <b>View Rankings</b>
            <ArrowRight size={15} className="action-arrow" aria-hidden="true" />
          </GlassButton>
          <GlassButton variant="ghost" type="button" onClick={() => setPage('wallet')}>
            <Wallet size={18} aria-hidden="true" />
            <b>Open Wallet</b>
            <ArrowRight size={15} className="action-arrow" aria-hidden="true" />
          </GlassButton>
          <GlassButton variant="ghost" type="button" onClick={() => setPage('profile')}>
            <UserRound size={18} aria-hidden="true" />
            <b>View Profile</b>
            <ArrowRight size={15} className="action-arrow" aria-hidden="true" />
          </GlassButton>
        </div>
      </GlassCard>

      <GlassCard className="panel recent-projects">
        <div className="panel-heading-row">
          <h3><Layers3 size={19} aria-hidden="true" />Recent Projects</h3>
          <button className="text-action" type="button" onClick={() => setPage('projects')}>
            View All <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        </div>
        {projectList.length ? (
          <div className="recent-projects-grid">
            {projectList.slice(0, 3).map((project) => {
              const status = normalizeStatus(project?.status);
              const pct = projectProgressValue(project);
              const categoryLabel = project?.category || project?.difficulty || 'Workspace';
              return (
                <GlassCard as="article" className="recent-project-card" key={project?.id || project?.title}>
                  <div className="recent-project-top">
                    <span className="project-category-chip">{categoryLabel}</span>
                    <span className={`status-pill status-${status}`}>{project?.status || 'open'}</span>
                  </div>
                  <h4>{project?.title || 'Untitled project'}</h4>
                  <p>{project?.description || 'No description has been added yet.'}</p>
                  <div className="recent-project-progress">
                    <div className="recent-project-progress-label">
                      <span>Progress</span>
                      <strong>{pct}%</strong>
                    </div>
                    <div className="track">
                      <i style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="recent-project-foot">
                    <span className="recent-project-reward">
                      {Number(project?.coin_reward ?? project?.coins ?? 0).toLocaleString()} coins
                    </span>
                    <button className="text-action" type="button" onClick={() => setPage('projects')}>
                      Open <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        ) : (
          <div className="recent-projects-empty">
            <BriefcaseBusiness size={22} aria-hidden="true" />
            <p>No projects available yet.</p>
            <GlassButton variant="ghost" type="button" onClick={() => setPage('projects')}>
              <Compass size={16} aria-hidden="true" />
              Browse Projects
            </GlassButton>
          </div>
        )}
      </GlassCard>

      <GlassNotificationModal
        notification={selectedNotification}
        updating={Boolean(selectedNotification && viewingNotificationId === selectedNotification.id)}
        onClose={() => setSelectedNotification(null)}
        onNavigate={setPage}
      />
    </section>
  );
}
