import { ArrowUpRight, ChartNoAxesColumnIncreasing } from 'lucide-react';
import { GlassCard } from './GlassPrimitives.jsx';

function percent(value) {
  const parsed = Number(value ?? 0);
  if (Number.isNaN(parsed)) {
    return 0;
  }
  return Math.max(0, Math.min(100, parsed));
}

export function ProgressBar({ label, value }) {
  const safeValue = percent(value);
  return (
    <div className="progress-block">
      <span>
        {label}
        <b>{safeValue}%</b>
      </span>
      <div className="track">
        <i style={{ width: `${safeValue}%` }} />
      </div>
    </div>
  );
}

function CircularProgress({ value }) {
  const safeValue = percent(value);
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (safeValue / 100) * circumference;

  return (
    <div className="progress-ring" aria-hidden="true">
      <svg viewBox="0 0 64 64">
        <defs>
          <linearGradient id="vertexProgressGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#a78bfa" />
            <stop offset="100%" stopColor="#7c3aed" />
          </linearGradient>
        </defs>
        <circle className="progress-ring-track" cx="32" cy="32" r={radius} />
        <circle
          className="progress-ring-fill"
          cx="32"
          cy="32"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span>{safeValue}%</span>
    </div>
  );
}

export default function ProgressSystem({
  projectProgress = 0,
  completedCount = 0,
  totalCount = 0,
  inProgressCount = 0,
  focusProject = null,
  onOpenProjects,
  compact = false
}) {
  if (compact) {
    const safeValue = percent(projectProgress);
    const focusName = focusProject?.title || 'Platform Milestones';
    const focusStatus = focusProject?.status || (totalCount > 0 ? 'active' : 'open');

    return (
      <GlassCard className="panel progress-summary">
        <div className="progress-summary-top">
          <div className="progress-summary-heading">
            <span className="progress-badge-icon" aria-hidden="true">
              <ChartNoAxesColumnIncreasing size={18} />
            </span>
            <div>
              <span className="eyebrow">COMPLETION TELEMETRY</span>
              <h3>Project Progress</h3>
            </div>
          </div>
          <CircularProgress value={safeValue} />
        </div>

        <div className="progress-focus-row">
          <div className="progress-focus-meta">
            <strong>{focusName}</strong>
            <span>{completedCount} completed · {inProgressCount} active · {totalCount} total</span>
          </div>
          <span className={`status-pill status-${String(focusStatus).toLowerCase()}`}>{focusStatus}</span>
        </div>

        <div className="track" role="progressbar" aria-label="Project progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={safeValue}>
          <i style={{ width: `${safeValue}%` }} />
        </div>

        <div className="progress-summary-foot">
          <p>{totalCount ? 'Complete active milestones to raise your overall completion rate.' : 'Accept a project to start tracking completion.'}</p>
          {onOpenProjects ? (
            <button className="text-action" type="button" onClick={onOpenProjects}>
              Projects <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </GlassCard>
    );
  }

  return (
    <GlassCard className="panel">
      <h3>Progress System</h3>
      <ProgressBar label="Project Progress" value={projectProgress} />
    </GlassCard>
  );
}
