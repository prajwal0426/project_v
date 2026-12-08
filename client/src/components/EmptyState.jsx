import { GlassCard } from './GlassPrimitives.jsx';

export default function EmptyState({ title, message }) {
  return (
    <GlassCard className="state-card">
      <h3>{title}</h3>
      {message ? <p>{message}</p> : null}
    </GlassCard>
  );
}
