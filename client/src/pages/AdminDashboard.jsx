import { useState } from 'react';
import {
  Activity, ArrowRight, ArrowUpRight, Bell, BriefcaseBusiness, Building2,
  ClipboardList, FileText, Layers3, ShieldAlert, ShieldCheck, Users, Wallet, Zap
} from 'lucide-react';
import EmptyState from '../components/EmptyState.jsx';
import LoadingState from '../components/LoadingState.jsx';
import GlassStatCard from '../components/GlassStatCard.jsx';
import GlassNotificationModal from '../components/GlassNotificationModal.jsx';
import { GlassButton, GlassCard, GlassNotification } from '../components/GlassPrimitives.jsx';
import { useAppData } from '../context/AppDataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useApiResource from '../hooks/useApiResource.js';
import { adminApi } from '../services/api.js';
import { adminNotificationsApi } from '../services/notifications.js';
import '../styles/admin-device-notice.css';

const adminModules = [
  { title: 'User Management', page: 'admin-users', icon: Users, text: 'View users, block access, manage restrictions, force logout, and request password resets.' },
  { title: 'Company Management', page: 'admin-companies', icon: Building2, text: 'View companies, manage account status, restrictions, and reset workflows.' },
  { title: 'Projects', page: 'projects', icon: Layers3, text: 'Review platform project listings, difficulty tiers, and reward configurations.' },
  { title: 'Reports System', page: 'admin-reports', icon: FileText, text: 'Open protected platform account, company, and financial summary reports.' },
  { title: 'Audit Logs', page: 'admin-audit', icon: ClipboardList, text: 'Inspect administrative actions across users, companies, and system moderation.' },
  { title: 'Security & Devices', page: 'admin-security', icon: ShieldCheck, text: 'Review authorized Admin browser sessions and revoke untrusted device access.' }
];

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function AdminDashboard({ setPage }) {
  const { token, user } = useAuth();
  const { dashboard, projects, loadDashboard, loadProjects } = useAppData();
  const [auditRows, setAuditRows] = useState([]);
  const [adminNotices, setAdminNotices] = useState([]);
  const [selectedNotification, setSelectedNotification] = useState(null);

  const { loading, error } = useApiResource(async () => {
    const [, , auditResponse, noticeResponse] = await Promise.all([
      loadDashboard('admin', token),
      loadProjects().catch(() => []),
      adminApi.auditLogs(token).catch(() => null),
      adminNotificationsApi.list(token, { limit: 4 }).catch(() => null)
    ]);
    setAuditRows(Array.isArray(auditResponse?.rows) ? auditResponse.rows : []);
    setAdminNotices(Array.isArray(noticeResponse?.rows) ? noticeResponse.rows : []);
  }, [token]);

  const projectList = Array.isArray(projects) ? projects : [];
  const completedProjects = projectList.filter((p) => String(p?.status || '').toLowerCase() === 'completed').length;
  const totalSubmissions = projectList.reduce((sum, p) => sum + Number(p?.submissions ?? 0), 0);

  return (
    <section className="page admin-dashboard-page">
      <GlassCard tier="primary" className="dash-head padded admin-dash-head">
        <div className="dash-hero-copy">
          <span className="dash-kicker">
            <ShieldCheck size={13} aria-hidden="true" />
            ADMIN OPERATIONS
          </span>
          <h2>Welcome back, {user?.name || user?.username || 'Administrator'}</h2>
          <p>Monitor platform accounts, project volume, audit telemetry, and system notifications from one unified control surface.</p>
          <div className="dash-hero-actions">
            <GlassButton variant="primary" type="button" onClick={() => setPage('admin-notifications')}>
              <Bell size={17} aria-hidden="true" />
              Notifications
            </GlassButton>
            <GlassButton variant="ghost" type="button" onClick={() => setPage('admin-security')}>
              <ShieldCheck size={17} aria-hidden="true" />
              Security &amp; Devices
            </GlassButton>
          </div>
        </div>
      </GlassCard>

      {user?.deviceRegistered ? (
        <GlassCard as="aside" className="admin-device-login-notice" role="status">
          <ShieldAlert size={19} aria-hidden="true" />
          <p>A new Admin device was authorized. Review your device and security activity.</p>
          <GlassButton variant="ghost" type="button" onClick={() => setPage('admin-security')}>
            Review devices
            <ArrowRight size={15} aria-hidden="true" />
          </GlassButton>
        </GlassCard>
      ) : null}

      {loading && !dashboard ? <LoadingState variant="dashboard" label="Loading admin dashboard..." /> : null}
      {error ? <EmptyState title="Admin dashboard unavailable" message={error} /> : null}

      <div className="metric-grid" aria-label="Platform statistics">
        <GlassStatCard
          icon={Users}
          tone="purple"
          label="Total Users"
          value={Number(dashboard?.users ?? 0).toLocaleString()}
          detail="Registered builders"
        />
        <GlassStatCard
          icon={Building2}
          tone="indigo"
          label="Companies"
          value={Number(dashboard?.companies ?? 0).toLocaleString()}
          detail="Registered partners"
        />
        <GlassStatCard
          icon={BriefcaseBusiness}
          tone="emerald"
          label="Platform Projects"
          value={projectList.length.toLocaleString()}
          detail={`${totalSubmissions.toLocaleString()} submissions · ${completedProjects} completed`}
        />
        <GlassStatCard
          icon={Wallet}
          tone="amber"
          label="Pending Withdrawals"
          value={Number(dashboard?.pending_withdrawals ?? 0).toLocaleString()}
          detail="Pending payout requests"
        />
      </div>

      <div className="split-grid">
        <GlassCard className="panel">
          <div className="panel-heading-row notification-heading">
            <h3><Activity size={19} aria-hidden="true" />Platform Activity</h3>
            <button className="text-action" type="button" onClick={() => setPage('admin-audit')}>
              View All <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          </div>
          {auditRows.length ? (
            <div className="notification-stack">
              {auditRows.slice(0, 4).map((row) => (
                <article className="admin-activity-row" key={row.id || `${row.action}-${row.created_at}`}>
                  <span className="glass-notification-icon" aria-hidden="true">
                    <ClipboardList size={16} />
                  </span>
                  <div className="glass-notification-body">
                    <div className="glass-notification-head">
                      <strong>{row.action || 'Admin action'}</strong>
                      <span className="notification-meta-pill">{row.target_type || 'system'}</span>
                    </div>
                    <p className="glass-notification-text">
                      {row.reason || `Target ${row.target_type || ''} ${row.target_id || '-'}`.trim()}
                    </p>
                  </div>
                  <small className="glass-notification-time">{formatDate(row.created_at)}</small>
                </article>
              ))}
            </div>
          ) : (
            <p className="dashboard-empty-copy">No recent admin audit activity recorded.</p>
          )}
        </GlassCard>

        <GlassCard className="panel notifications-preview-panel">
          <div className="panel-heading-row notification-heading">
            <h3><Bell size={19} aria-hidden="true" />Admin Notifications</h3>
            <button className="text-action" type="button" onClick={() => setPage('admin-notifications')}>
              View All <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          </div>
          {adminNotices.length ? (
            <div className="notification-stack">
              {adminNotices.slice(0, 4).map((notification) => {
                const timestamp = notification?.createdAt || notification?.created_at;
                return (
                  <GlassNotification
                    key={notification.id || notification.title}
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
          ) : (
            <p className="dashboard-empty-copy">No sent notifications found.</p>
          )}
        </GlassCard>
      </div>

      <GlassCard className="panel quick-actions-panel">
        <div className="panel-heading-row">
          <h3><Zap size={18} aria-hidden="true" />Admin Shortcuts</h3>
          <span className="panel-subtle-hint">Quick moderation and reporting tools</span>
        </div>
        <div className="quick-actions-grid is-four-col">
          <GlassButton variant="ghost" type="button" onClick={() => setPage('admin-users')}>
            <Users size={18} aria-hidden="true" />
            <b>Manage Users</b>
            <ArrowRight size={15} className="action-arrow" aria-hidden="true" />
          </GlassButton>
          <GlassButton variant="ghost" type="button" onClick={() => setPage('admin-companies')}>
            <Building2 size={18} aria-hidden="true" />
            <b>Manage Companies</b>
            <ArrowRight size={15} className="action-arrow" aria-hidden="true" />
          </GlassButton>
          <GlassButton variant="ghost" type="button" onClick={() => setPage('admin-reports')}>
            <FileText size={18} aria-hidden="true" />
            <b>Open Reports</b>
            <ArrowRight size={15} className="action-arrow" aria-hidden="true" />
          </GlassButton>
          <GlassButton variant="ghost" type="button" onClick={() => setPage('rankings')}>
            <Layers3 size={18} aria-hidden="true" />
            <b>View Rankings</b>
            <ArrowRight size={15} className="action-arrow" aria-hidden="true" />
          </GlassButton>
        </div>
      </GlassCard>

      <GlassCard className="panel recent-projects">
        <div className="panel-heading-row">
          <h3><ShieldCheck size={19} aria-hidden="true" />Admin Controls</h3>
          <span className="panel-subtle-hint">Dedicated platform workspaces</span>
        </div>
        <div className="admin-grid">
          {adminModules.map(({ title, page, icon: Icon, text }) => (
            <GlassCard as="article" className="panel admin-module-card" key={title}>
              <span className="admin-module-icon" aria-hidden="true">
                <Icon size={20} />
              </span>
              <h3>{title}</h3>
              <p>{text}</p>
              <GlassButton variant="ghost" type="button" onClick={() => setPage(page)}>
                Open
                <ArrowRight size={15} aria-hidden="true" />
              </GlassButton>
            </GlassCard>
          ))}
        </div>
      </GlassCard>

      <GlassNotificationModal
        notification={selectedNotification}
        onClose={() => setSelectedNotification(null)}
        onNavigate={setPage}
      />
    </section>
  );
}
