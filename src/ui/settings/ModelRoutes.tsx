import { useEffect, useRef, useState } from 'react';
import type { AssistanceSettings, ModelProfile, RoutePurpose } from '@core/ai/modelProfiles.js';
import { deriveEmbeddingUrl } from '@core/theater/dataBankAndRecap.js';
import { useSlidingIndicator } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { SettingsViewProps } from './SettingsView.js';
import { Ink, SettingsSheet } from './SettingsTools.js';
import { kinds, RouteEditor } from './RouteEditor.js';

const about = {
  chat: '第一条已启用的路线用于正文与手动辅助。按优先级从上到下排列。',
  image: '用于导演拍摄与定妆。剧场手选优先，否则使用第一条已启用的生图路线。',
  embedding: '默认使用本机检索。保存 Embedding 路线后需单独授权，停用后恢复本机检索。',
};
const options = {
  fallback: ['文字路线自动切换', '未收到正文且遇到 HTTP 429 或 5xx 时，向下一条已启用的文字路线发送同一报文，可能额外计费。'],
  people: ['出场人物建议', '正文保存后在本机提取人物与外貌变化。到人物面板确认后才会入档。'],
  recap: ['AI 润色前情提要', '仅在前情提要中点击润色时请求文字模型，可能计费。'],
};

export function ModelRoutes(props: SettingsViewProps) {
  const {profiles, profileStore, onProfilesChanged} = props;
  const [kind, chooseKind] = useState<RoutePurpose>('chat');
  const [optionsState, setOptions] = useState<AssistanceSettings>();
  const [read, retry] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [editor, edit] = useState<{previous?: ModelProfile}>();
  const [review, ask] = useState<{target: ModelProfile; remove: boolean}>();
  const [busy, working] = useState(false);
  const [notice, report] = useState('');
  const guard = useRef(false);
  const segRef = useRef<HTMLDivElement>(null);
  const segPill = useSlidingIndicator(segRef, '[aria-pressed="true"]', kind);
  const routes = profiles.filter(p => (p.purpose ?? 'chat') === kind);
  const main = routes.find(p => p.enabled);
  const vector = kind === 'embedding';

  useEffect(() => {
    let reading = true;
    setUnavailable(false);
    void profileStore.getAssistance().then(
      result => { if (reading) setOptions(result); },
      () => { if (reading) setUnavailable(true); },
    );
    return () => { reading = false; };
  }, [profileStore, read]);

  async function run(write: () => Promise<void>, message = '') {
    if (guard.current) return;
    guard.current = true;
    working(true);
    report('');
    try {
      await write();
      await onProfilesChanged();
      report(message);
    } catch (err) {
      const detail = err instanceof Error ? err.message.trim() : '';
      report(
        detail && /[\u4e00-\u9fff]/.test(detail)
          ? detail
          : '设置未能完整保存或刷新。请核对明文地址，并检查本机存储与密钥库。未发送生成请求。',
      );
      await onProfilesChanged().catch(() => {});
    } finally {
      ask(undefined);
      working(false);
      guard.current = false;
    }
  }
  function move(index: number, delta: number) {
    const selected = routes[index];
    const other = routes[index + delta];
    if (!selected || !other) return;
    const ids = profiles.map(p => p === selected ? other.id : p === other ? selected.id : p.id);
    void run(() => profileStore.reorder(ids));
  }
  function toggle(profile: ModelProfile) {
    if (vector && !profile.enabled) ask({target: profile, remove: false});
    else void run(() => profileStore.setEnabled(profile.id, !profile.enabled),
      vector ? '已撤销授权，当前仅在本机检索。' : '');
  }
  function configure(option: keyof AssistanceSettings) {
    if (!optionsState) return;
    const next = { ...optionsState, [option]: !optionsState[option] };
    tactile.toggle(Boolean(next[option]));
    void run(async () => {
      await profileStore.saveAssistance(next);
      setOptions(next);
    });
  }

  return <>
    <div
      ref={segRef}
      role="group"
      aria-label="路线用途"
      className="pref-segments"
      data-sliding-ready={segPill.ready ? 'true' : 'false'}
    >
      {segPill.ready && (
        <span
          aria-hidden="true"
          className="ub-seg-pill pref-segments-pill"
          style={{
            width: `${segPill.width}px`,
            height: `${segPill.height}px`,
            transform: `translate3d(${segPill.x}px, ${segPill.y}px, 0)`,
          }}
        />
      )}
      {(Object.keys(kinds) as RoutePurpose[]).map(purpose =>
        <button key={purpose} data-testid={'route-kind-' + purpose} aria-pressed={kind === purpose}
          disabled={busy} onClick={() => { tactile.select(); chooseKind(purpose); report(''); }}>
          {kinds[purpose]}
        </button>,
      )}
    </div>
    <div className="pref-stack">
      <div className="pref-split">
        <h3>{main ? '当前' + (vector ? '已授权' : '首选') : vector ? '仅本机检索' : '未启用' + kinds[kind] + '路线'}</h3>
        <button className="ub-btn ub-btn-primary ub-btn-pill" data-testid="route-add" disabled={busy}
          onClick={() => {edit({}); report('');}}><Ink name="add" size={16}/>新增路线</button>
      </div>
      <p className="ub-muted">{about[kind]}</p>
      {notice && <p role="status" className="pref-note" data-testid="route-notice">{notice}</p>}
      {routes.map((profile, index) =>
        <article key={profile.id} className="pref-route" data-testid="model-route-item">
          <div className="pref-split">
            <strong data-testid={profile.label === profile.model ? 'route-model' : undefined}>
              {profile.label}
            </strong>
            <span className="pref-badge" data-active={profile.enabled}>
              {!profile.enabled ? '已停用' : vector ? '已授权' : profile === main ? '首选' :
                kind === 'chat' && optionsState?.fallback ? '备用' : '可选'}
            </span>
          </div>
          <p className="pref-path">
            {profile.provider === 'gemini' ? 'Gemini' : 'OpenAI 兼容'}
            {profile.label !== profile.model && <> · <b data-testid="route-model">{profile.model}</b></>}
          </p>
          <p className="pref-path">{profile.baseUrl}</p>
          <div className="pref-row">
            {!vector && routes.length > 1 && <>
              <button className="pref-quiet" aria-label={'上移' + profile.label} title="上移"
                data-testid="route-up" disabled={busy || !index} onClick={() => move(index,-1)}><Ink name="up"/></button>
              <button className="pref-quiet" aria-label={'下移' + profile.label} title="下移"
                data-testid="route-down" disabled={busy || index === routes.length - 1}
                onClick={() => move(index,1)}><Ink name="down"/></button>
            </>}
            <button className="pref-quiet" data-testid="route-edit" disabled={busy}
              onClick={() => {edit({previous:profile}); report('');}}><Ink name="edit" size={16}/>编辑</button>
            <button className="pref-quiet pref-danger" data-testid="route-delete" title="删除" disabled={busy}
              aria-label={'删除' + profile.label} onClick={() => ask({target:profile,remove:true})}>
              <Ink name="remove" size={16}/>
            </button>
            <button className="ub-btn ub-btn-pill" data-testid="route-toggle" disabled={busy}
              onClick={() => toggle(profile)}>
              {vector ? profile.enabled ? '撤销授权' : '核对并启用' : profile.enabled ? '停用' : '启用'}
            </button>
          </div>
        </article>,
      )}
    </div>
    <section className="pref-card pref-stack">
      <h3>剧场辅助</h3>
      {unavailable ? <p className="pref-error">未能读取辅助开关。
        <button className="ub-btn" onClick={() => retry(n => n+1)}>重新读取</button>
      </p> : !optionsState ? <p className="ub-muted">正在读取…</p> :
        (Object.keys(options) as (keyof AssistanceSettings)[]).map(name =>
          <button key={name} className="pref-switch" role="switch" aria-checked={optionsState[name]}
            aria-label={options[name][0]} data-testid={'assistance-' + name}
            disabled={busy} onClick={() => configure(name)}>
            <span><strong>{options[name][0]}</strong><small>{options[name][1]}</small></span>
            <i aria-hidden="true"/>
          </button>,
        )}
    </section>
    {editor && <RouteEditor {...props} purpose={kind} previous={editor.previous}
      close={() => edit(undefined)} saved={() => {
        edit(undefined);
        report(vector ? '路线已保存，尚未授权。' : '模型路线已保存。');
      }}/>}
    {review && <SettingsSheet title={review.remove ? '删除路线及其密钥？' : '授权远程检索？'}
      compact busy={busy} dismiss={() => ask(undefined)}
      actions={<>
        <button className="ub-btn" disabled={busy} onClick={() => ask(undefined)}>取消</button>
        <button className={'ub-btn ' + (review.remove ? 'pref-danger' : 'ub-btn-primary')}
          data-testid="route-confirm" disabled={busy} onClick={() => void run(
            () => review.remove ? profileStore.deleteProfile(review.target.id) : profileStore.setEnabled(review.target.id,true),
            review.remove ? '已删除路线。' : '已启用远程检索，可随时撤销授权。',
          )}>{review.remove ? '确认删除' : '允许发送并启用'}</button>
      </>}>
      <strong>{review.target.label}{review.target.label !== review.target.model && ' · ' + review.target.model}</strong>
      <p className="pref-path">{review.remove ? review.target.baseUrl : deriveEmbeddingUrl(review.target.baseUrl)}</p>
      {review.remove ? <p>已保存的故事和图像会保留。删除后无法恢复此路线。</p> : <>
        <p>每次普通发言前，以上地址会收到本轮行动、已读范围内全部可召回的原著片段，以及本局可用的全部启用资料正文。内容可能含隐私，检索可能单独计费。</p>
        <p className="ub-muted">仅使用这条路线的密钥。即使之后取消或生成失败，也可能已扣费。重生成和纯酒馆不会请求向量服务。服务出错时回到本机检索。</p>
        {main && <p className="pref-note">本次启用将替换「{main.label}」的授权。</p>}
      </>}
    </SettingsSheet>}
  </>;
}
