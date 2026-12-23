import { useEffect, useRef, useState } from 'react';
import {
  deriveGeminiModelsUrl, deriveGeminiStreamUrl, fetchProviderModels,
} from '@core/ai/client.js';
import type { AiProviderKind, ModelProfile, RoutePurpose } from '@core/ai/modelProfiles.js';
import {
  deriveOpenAIChatUrl, deriveOpenAIModelsUrl, isCleartextApproved, normalizeEndpointUrl,
} from '@core/net/endpointPolicy.js';
import { deriveOpenAIImagesUrl } from '@core/theater/cinemaDirector.js';
import { deriveEmbeddingUrl } from '@core/theater/dataBankAndRecap.js';
import type { SettingsViewProps } from './SettingsView.js';
import { SettingsSheet } from './SettingsTools.js';

export const kinds = { chat: '文字', image: '生图', embedding: '向量' };

export function RouteEditor({ previous, purpose, runtime, profileStore, profiles, onProfilesChanged,
  close, saved }: SettingsViewProps & {
  previous?: ModelProfile; purpose: RoutePurpose; close: () => void; saved: () => void;
}) {
  const [label, setLabel] = useState(previous?.label ?? '');
  const [provider, setProvider] = useState<AiProviderKind>(previous?.provider ?? 'openai');
  const [address, setAddress] = useState(previous?.baseUrl ?? 'https://api.openai.com/v1');
  const [approved, approve] = useState(previous?.approvedCleartextBaseUrl ?? null);
  const [model, setModel] = useState(previous?.model ?? '');
  const [key, enterKey] = useState('');
  const [keep, setKeep] = useState(!!previous);
  const [list, setList] = useState<string[]>([]);
  const [notice, report] = useState('');
  const [operation, setOperation] = useState<'fetch'|'save'|'saved'>();
  const [discard, ask] = useState(false);
  const dirty = useRef(false);
  const running = useRef(false);
  const query = useRef<{ abort?: () => Promise<void> } | null>(null);
  useEffect(() => () => {
    const previousQuery = query.current;
    query.current = null;
    void previousQuery?.abort?.().catch(() => {});
  }, []);

  const endpoint = normalizeEndpointUrl(address);
  const ok = endpoint.ok && isCleartextApproved(endpoint.endpoint, approved);
  const base = endpoint.ok ? endpoint.endpoint.baseUrl : '';
  const canKeep = !!previous && previous.baseUrl === base && provider === previous.provider;
  const preserve = canKeep && keep && !key.trim();
  const edit = () => { dirty.current = true; report(''); };
  const dismiss = () => {
    if (query.current) {
      void query.current.abort?.().catch(() => {});
      query.current = null;
      running.current = false;
      setOperation(undefined);
      report('已停止查询，不会替换填写的模型。');
    }
    if (running.current) return;
    if (discard) ask(false);
    else if (dirty.current) ask(true);
    else close();
  };
  function changeTarget(target: string, next: AiProviderKind) {
    edit();
    setAddress(target);
    setProvider(next);
    enterKey('');
    const normalized = normalizeEndpointUrl(target);
    const nextBase = normalized.ok ? normalized.endpoint.baseUrl : '';
    approve(
      previous?.approvedCleartextBaseUrl && previous.approvedCleartextBaseUrl === nextBase
        ? previous.approvedCleartextBaseUrl
        : null,
    );
    setList([]);
  }
  function changeProvider(next: AiProviderKind) {
    const officialDefaults = new Set([
      '',
      'https://api.openai.com/v1',
      'https://generativelanguage.googleapis.com/v1beta',
    ]);
    const nextAddress = officialDefaults.has(address.trim())
      ? next === 'gemini'
        ? 'https://generativelanguage.googleapis.com/v1beta'
        : 'https://api.openai.com/v1'
      : address;
    changeTarget(nextAddress, next);
  }

  const target = purpose === 'embedding' ? deriveEmbeddingUrl(base) :
    purpose === 'image' ? deriveOpenAIImagesUrl(base) :
    provider === 'gemini' ? deriveGeminiStreamUrl(base, model.trim() || '模型') :
    deriveOpenAIChatUrl(base);
  const modelsTarget = provider === 'gemini' ? deriveGeminiModelsUrl(base) : deriveOpenAIModelsUrl(base);
  const hasCustomPath = purpose !== 'chat' && /\/(?:embeddings|images\/generations)$/i.test(base);
  const title = (previous ? '编辑' : '新增') + kinds[purpose] + '路线';
  function profile(): ModelProfile {
    return {
      id: previous?.id ?? 'route_' + Date.now() + '_' + Math.random().toString(36).slice(2),
      label: label.trim() || model.trim(),
      provider, purpose, baseUrl: base, model: model.trim(), approvedCleartextBaseUrl: approved,
      enabled: purpose !== 'embedding' && (previous?.enabled ?? true),
      priority: previous?.priority ?? profiles.length, updatedAt: Date.now(),
    };
  }
  async function fetchList() {
    if (!ok || running.current) return;
    const job: { abort?: () => Promise<void> } = {};
    query.current = job;
    running.current = true;
    setOperation('fetch');
    report('正在拉取模型列表…');
    let started = false;
    try {
      const credential = previous && preserve
        ? await profileStore.getProfileApiKey(previous.id, previous) : key.trim() || null;
      if (query.current !== job) return;
      started = true;
      const ids = await fetchProviderModels({
        backendKind: runtime.http.backendKind,
        async startStream(request, callbacks) {
          const handle = await runtime.http.startStream(request, callbacks);
          job.abort = () => handle.abort();
          if (query.current !== job) await handle.abort().catch(() => {});
          return handle;
        },
      }, profile(), credential);
      if (query.current !== job) return;
      setList(ids);
      report(ids.length ? '成功拉取 ' + ids.length + ' 个模型。请选择或手动填写。' :
        '服务返回空列表，可手动填写模型名。');
    } catch (error) {
      if (query.current !== job) return;
      const status = error instanceof Error && error.message.match(/HTTP \d{3}/)?.[0];
      report(started
        ? '未能获取模型列表' + (status ? '（' + status + '）' : '') + '。请求可能已发出，请检查接口与密钥或手动填写。'
        : '未发送请求。请核对路线状态，或手动输入本次密钥。');
    } finally {
      if (query.current === job) {
        query.current = null;
        running.current = false;
        setOperation(undefined);
      }
    }
  }
  async function save() {
    if (!ok || !model.trim() || running.current) return;
    running.current = true;
    setOperation('save');
    let written = false;
    try {
      const {updatedAt: _updatedAt, ...input} = profile();
      await profileStore.saveProfile({ ...input, apiKey: key, keepExistingKey: preserve });
      written = true;
      dirty.current = false;
      enterKey('');
      await onProfilesChanged();
      saved();
    } catch {
      if (written) {
        report('路线已保存，列表刷新失败。请关闭后重新打开应用，不必重复添加。');
      } else {
        report('保存未完成。请检查本机存储与密钥库，再核对路线列表。未发送生成请求。');
        await onProfilesChanged().catch(() => {});
      }
    } finally {
      setOperation(written ? 'saved' : undefined);
      running.current = false;
    }
  }

  return <SettingsSheet title={discard ? '放弃未保存的路线？' : title} compact={discard}
    busy={operation === 'save'} dismiss={dismiss}
    actions={discard ? <>
      <button className="ub-btn" onClick={() => ask(false)}>继续编辑</button>
      <button className="ub-btn pref-danger" data-testid="discard-route" onClick={close}>放弃修改</button>
    </> : <>
      <button className="ub-btn ub-btn-ghost" disabled={operation === 'save'} onClick={dismiss}>
        {operation === 'saved' ? '关闭' : '取消'}
      </button>
      <button type="button" className="ub-btn ub-btn-primary" data-testid="btn-save-route"
        disabled={!ok || !!operation || !model.trim()} onClick={save}>
        {operation === 'save' ? '保存中…' : operation === 'saved' ? '已保存' : '保存路线'}
      </button>
    </>}>
    {discard ? <p>刚填的配置与密钥会丢失。</p> :
      <fieldset disabled={!!operation} className="pref-editor" onChange={edit}>
        <div className="pref-pair">
          <label>路线名称
            <input className="ub-input" data-testid="input-route-label" value={label}
              onChange={e => setLabel(e.target.value)} placeholder="留空则使用模型名"/>
          </label>
          <label>协议
            <select className="ub-select" data-testid="route-provider" value={provider}
              disabled={purpose !== 'chat'} onChange={e => changeProvider(e.target.value as AiProviderKind)}>
              <option value="openai">OpenAI 兼容</option>
              {purpose === 'chat' && <option value="gemini">Gemini 原生</option>}
            </select>
          </label>
        </div>
        <label>服务地址
          <input className="ub-input" data-testid="input-endpoint-url" value={address}
            onChange={e => changeTarget(e.target.value, provider)} autoCapitalize="off"
            inputMode="url" spellCheck={false} autoComplete="off" placeholder="https://example.com/v1" />
        </label>
        {endpoint.ok ? <>
          <p className="pref-path" data-testid="route-target">{target}</p>
          {endpoint.endpoint.requiresCleartextApproval &&
            <label className="pref-check pref-note">
              <input type="checkbox" checked={ok} data-testid="checkbox-approve-cleartext"
                onChange={e => approve(e.target.checked ? base : null)} />
              <span>仅允许 <b>{base}</b> 使用明文 HTTP。密钥及正文可能被截获。{endpoint.endpoint.iosLocalNetworkNote}</span>
            </label>}
        </> : <p className="pref-error">{endpoint.message}</p>}
        <label>独立密钥
          <input type="password" value={key} className="ub-input" autoComplete="new-password"
            placeholder={preserve ? 'API Key（留空保留原密钥）' : 'API Key（无需认证可留空）'}
            onChange={e => { enterKey(e.target.value); setList([]); }} />
        </label>
        {canKeep && !key.trim() &&
          <label className="pref-check"><input type="checkbox" data-testid="route-keep-key"
            checked={keep} onChange={e => { setKeep(e.target.checked); setList([]); }}/>
            保留此地址的原密钥，取消后保存即清除
          </label>}
        {!!previous && !canKeep && !key.trim() && (
          <p className="pref-note">已修改服务地址或协议，原密钥不会带入新地址；改回原地址可恢复保留。</p>
        )}
        <p className="ub-muted">{runtime.http.backendKind === 'web-dev-proxy'
          ? '网页预览仅用内存保存密钥，刷新即清除。' : '密钥仅存本机安全密钥库。'}
          修改地址或协议会清空待存密钥。</p>
        <label>模型名称
          <input className="ub-input" value={model} data-testid="input-model-name" autoCapitalize="off"
            placeholder="填写模型 ID" spellCheck={false} onChange={e => setModel(e.target.value)}/>
        </label>
        {!hasCustomPath && <div className="pref-query">
          <button className="ub-btn" data-testid="route-fetch" disabled={!ok || (!!previous && !previous.enabled && preserve)}
            onClick={fetchList}>{operation === 'fetch' ? '拉取中…' : '拉取 /models 列表'}</button>
          {endpoint.ok && <small>仅点击时向 {modelsTarget} 查询。{previous && !previous.enabled && preserve && '已停用路线不读取原密钥。'}</small>}
        </div>}
        {list.length > 0 &&
          <select className="ub-select" aria-label="选择模型" data-testid="select-fetched-model"
            value={list.includes(model) ? model : ''} onChange={e => setModel(e.target.value)}>
            <option value="" disabled>从列表选择模型</option>
            {list.map(id => <option key={id} value={id}>{id}</option>)}
          </select>}
        {purpose === 'embedding' && <p className="pref-note">保存后仅在本机检索。启用远程检索需再单独授权。</p>}
        {notice && <p className="pref-note" role="status">{notice}</p>}
      </fieldset>}
  </SettingsSheet>;
}
