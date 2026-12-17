'use client';

import { Button } from '@/components/ui/Button';

export type DeadlockAction = 'extend' | 'mediate' | 'end';

export interface DeadlockModalData {
  reason: 'limit' | 'stall';
  canExtend: boolean;
  stalled?: number;
  deadlockThreshold?: number;
  risk?: number;
  round?: number;
  maxRounds?: number;
}

export interface DeadlockModalProps {
  data: DeadlockModalData;
  onChoice: (choice: DeadlockAction) => void;
}

export function DeadlockModal({ data, onChoice }: DeadlockModalProps) {
  const isLimit = data.reason === 'limit';
  const riskPct = Math.round(Math.max(0, Math.min(1, data.risk ?? 0)) * 100);
  const threshold = data.deadlockThreshold ?? 3;
  const stalled = data.stalled ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            padding: '4px 10px',
            borderRadius: 999,
            background: isLimit ? 'rgba(239, 68, 68, 0.16)' : 'rgba(245, 158, 11, 0.16)',
            color: isLimit ? 'var(--red, #ef4444)' : 'var(--amber, #f59e0b)',
            border: `1px solid ${isLimit ? 'rgba(239, 68, 68, 0.35)' : 'rgba(245, 158, 11, 0.35)'}`,
          }}
        >
          {isLimit ? 'Round Limit Reached' : 'Deadlock Detected'}
        </span>
        {typeof data.maxRounds === 'number' && (
          <span className="mini" style={{ color: 'var(--muted, #94a3b8)' }}>
            {isLimit
              ? `${data.maxRounds} / ${data.maxRounds} rounds`
              : `Round ${Math.min(data.round ?? data.maxRounds, data.maxRounds)} / ${data.maxRounds}`}
          </span>
        )}
      </div>

      <div>
        <h3 style={{ margin: '0 0 6px', fontSize: 19 }}>
          {isLimit
            ? 'Maximum rounds reached without a deal'
            : 'Negotiation has stalled'}
        </h3>
        <p className="mini" style={{ margin: 0, lineHeight: 1.5, fontSize: 13 }}>
          {isLimit
            ? `All ${data.maxRounds ?? 'configured'} rounds are complete. Choose whether to grant a one-time extension, ask the moderator to propose a compromise, or end the session.`
            : `Talks have stalled for ${stalled} consecutive round${stalled === 1 ? '' : 's'} (trigger threshold: ${threshold}). Pick how the orchestrator should proceed.`}
        </p>
      </div>

      <div className="sect" style={{ margin: 0, padding: '10px 12px' }}>
        <div className="metricline" style={{ marginTop: 0 }}>
          <span>Deadlock risk</span>
          <strong>{riskPct}%</strong>
        </div>
        <div className="bar risk">
          <span style={{ width: `${riskPct}%` }} />
        </div>
      </div>

      {!data.canExtend && (
        <div
          className="mini"
          style={{
            color: 'var(--amber, #f59e0b)',
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
            borderRadius: 8,
            padding: '8px 10px',
          }}
        >
          The one-time +2 round extension has already been used.
        </div>
      )}

      <div className="actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
        <Button onClick={() => onChoice('end')}>End negotiation</Button>
        <Button onClick={() => onChoice('mediate')}>Request mediation</Button>
        {data.canExtend && (
          <Button className="primary" onClick={() => onChoice('extend')}>
            Extend +2 rounds
          </Button>
        )}
      </div>
    </div>
  );
}
