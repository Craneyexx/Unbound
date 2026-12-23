import { useEffect, useRef, useState } from 'react';
import type { SecretVaultInfo, AppRuntimePorts } from '@core/ports/index.js';
import { CopyButton } from '@ui/components/CopyButton.js';
import { version } from '../../../package.json';
import { sourceURL } from '../../../docs/altstore-source.json';
import { StreamDiagnostic } from './StreamDiagnostic.js';

export function Advanced({runtime}: {runtime: AppRuntimePorts}) {
  const [info, metadata] = useState<SecretVaultInfo>();
  const [phase, setPhase] = useState<'initializing'|'idle'|'testing'>('initializing');
  const [log, report] = useState('尚未运行读写自检');
  const [logTone, setLogTone] = useState<'idle' | 'ok' | 'error'>('idle');
  const probing = useRef(false);
  const lookup = useRef<Promise<SecretVaultInfo> | null>(null);

  useEffect(() => {
    let active = true;
    const pending = lookup.current ??= runtime.vault.getInfo();
    void pending.then(value => {
      if (!active) return;
      metadata(value);
      report('尚未运行读写自检');
      setLogTone('idle');
    }, () => {
      lookup.current = null;
      if (active) {
        report('未能读取密钥库信息，可点自检重试。');
        setLogTone('error');
      }
    }).finally(() => { if (active) setPhase('idle'); });
    return () => { active = false; };
  }, [runtime]);

  async function probe() {
    if (probing.current || phase !== 'idle') return;
    probing.current = true;
    setPhase('testing');
    setLogTone('idle');
    report('正在核对本机存储、文件和密钥库…');
    const stamp = 'verify-' + Date.now() + '_' + Math.random().toString(36).slice(2);
    const path = 'probes/' + stamp + '.txt';
    const identity = 'm0_probe_' + stamp;
    let stage = '密钥库信息';
    try {
      const vault = info ?? await runtime.vault.getInfo();
      metadata(vault);
      stage = '结构化存储';
      await runtime.storage.put('m0_probe', stamp, { stamp });
      const record = await runtime.storage.get('m0_probe', stamp);
      if (record?.payload.stamp !== stamp) throw Error();
      stage = '文件';
      await runtime.files.writeText(path, stamp);
      if (await runtime.files.readText(path) !== stamp) throw Error();
      stage = '密钥库';
      await runtime.vault.setSecret(identity, stamp);
      if (await runtime.vault.getSecret(identity) !== stamp) throw Error();
      stage = '清理自检样本';
      await runtime.vault.deleteSecret(identity);
      await runtime.files.remove(path);
      await runtime.storage.remove('m0_probe', stamp);
      setLogTone('ok');
      report('全部通过 · ' + [runtime.storage.backendKind, runtime.files.backendKind, vault.backendKind].join(' / ') + ' 往返一致');
    } catch {
      setLogTone('error');
      report(stage + '自检失败。请检查设备空间和权限，再点自检重试。未发出网络请求。');
      await Promise.allSettled([runtime.vault.deleteSecret(identity), runtime.files.remove(path),
        runtime.storage.remove('m0_probe', stamp)]);
    } finally {
      probing.current = false;
      setPhase('idle');
    }
  }
  return <div className="pref-groups">
    <section className="pref-card pref-stack">
      <div className="pref-split">
        <h3>存储与密钥库</h3>
        <button className="ub-btn ub-btn-primary ub-btn-pill" data-testid="btn-run-storage-probe"
          disabled={phase !== 'idle'} data-state={phase} onClick={probe}>
          {phase === 'initializing' ? '准备自检…' : phase === 'testing' ? '自检中…' : '运行往返自检'}
        </button>
      </div>
      <dl className="pref-backends">
        <dt>结构化存储</dt><dd>{runtime.storage.backendKind}</dd>
        <dt>本机文件</dt><dd>{runtime.files.backendKind}</dd>
        <dt>密钥库</dt><dd>{info?.backendKind ?? '读取中'}</dd>
        <dt>传输通道</dt><dd>{runtime.http.backendKind}</dd>
      </dl>
      <p role="status" className={logTone === 'ok' ? 'pref-note' : logTone === 'error' ? 'pref-error' : 'pref-status-idle'}
        data-testid="storage-probe-result">{log}</p>
    </section>
    <section className="pref-card pref-stack">
      <h3>流式诊断</h3>
      <StreamDiagnostic http={runtime.http}/>
    </section>
    <section className="pref-card pref-stack">
      <div className="pref-split"><h3>未完 Unbound</h3><span className="pref-path">v{version}</span></div>
      <p className="ub-muted">Android 10+ 与 iOS 16.6+。更新前请先导出故事，另存原书。</p>
      <details>
        <summary>AltStore / SideStore 安装指南</summary>
        <ol>
          <li>在 iPhone 安装并配置 AltStore 或 SideStore。</li>
          <li>打开「源」，点添加，粘贴下方订阅地址。</li>
          <li>选择「未完 Unbound」，核对版本并安装。按系统提示信任自己的签名，定期续签。</li>
        </ol>
        <p className="pref-path">{sourceURL}</p>
        <CopyButton testId="copy-altstore" value={sourceURL} label="复制订阅源"/>
        <p className="ub-muted">订阅源提供已发布版本。也可将下载的 Unbound-unsigned.ipa 导入自签工具安装。</p>
      </details>
    </section>
  </div>;
}
