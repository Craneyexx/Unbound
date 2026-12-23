import { useMemo, useRef, useState } from 'react';
import { APPEARANCE_FIELDS, APPEARANCE_LABELS } from '@core/theater/castDossier.js';
import { adoptPerson, suggestPeople, type PeopleSuggestion } from '@core/theater/peopleSuggestions.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';

export function PeopleReview({session, save}: {
  session: TheaterSession;
  save: (next: TheaterSession) => Promise<void>;
}) {
  // Suggestions are projections of committed prose. Nothing can run during a
  // stream or be replayed by re-opening a panel. A swipe changes the source id.
  const review = useMemo(() => {
    try {
      const ignored = new Set(session.ignoredPeople);
      return suggestPeople(session).filter(p => !ignored.has(p.id));
    } catch { return null; }
  }, [session]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const decide = async (p: PeopleSuggestion, accept: boolean) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const next = accept ? adoptPerson(session,p) : session;
      await save({...next, ignoredPeople: [...(next.ignoredPeople ?? []), p.id]});
      setNotice(accept ? '已采纳「' + p.name + '」的建议，锁定项保持原样。' : '本幕已忽略「' + p.name + '」。');
    } catch {
      setNotice('建议未保存。请核对当前分支和人物，或检查本机空间。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  if (!review) return <p role="status">本机未能识别本幕人物，仍可手动建档。</p>;
  if (!review.length && !notice) return null;
  return <div className="st-stack ub-people-review" data-testid="people-review">
    {review.length > 0 && <div className="st-row"><strong>本幕待确认</strong><small>本机提取 · {review.length} 条</small></div>}
    {review.map(p => {
      const fields = APPEARANCE_FIELDS.filter(k => p.appearance[k]);
      const canApply = !p.castId || fields.some(k => !p.locked.includes(k));
      return <article className="st-block ub-people-card" key={p.id} data-testid="people-suggestion">
        <div className="ub-people-card-head">
          <strong>{p.name}</strong>
          <span className="ub-people-kind" data-kind={p.castId ? 'update' : 'new'}>
            {p.castId ? '外貌变化' : '新人物'}
          </span>
        </div>
        <blockquote>{p.evidence}</blockquote>
        {fields.length > 0 && <div className="ub-people-traits">
          {fields.map(k => {
            const isLocked = p.locked.includes(k);
            return <div key={k} className="ub-people-trait">
              <span className="ub-people-trait-label">{APPEARANCE_LABELS[k]}</span>
              <span className="ub-people-trait-val">{p.appearance[k]}</span>
              {isLocked && <span className="ub-people-lock-tag">已锁定，保留原样</span>}
            </div>;
          })}
        </div>}
        <div className="st-row ub-people-actions">
          <button className="ub-btn" disabled={busy} onClick={() => void decide(p,false)}>忽略</button>
          {canApply && <button className="ub-btn ub-btn-primary" data-testid="adopt-person" disabled={busy}
            onClick={() => void decide(p,true)}>{p.castId ? '采纳未锁定项' : '采纳并建档'}</button>}
        </div>
      </article>;
    })}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
