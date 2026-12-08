import { GlassCard } from './GlassPrimitives.jsx';

export default function GlassStatCard({ icon: Icon, label, value, detail, tone = 'default' }) {
  return (
    <GlassCard as="article" className={`metric tone-${tone}`}>
      {Icon ? (
        <span className="metric-icon-wrap" aria-hidden="true">
          <Icon size={19} />
        </span>
      ) : null}
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      <small className="metric-detail">{detail}</small>
    </GlassCard>
  );
}
