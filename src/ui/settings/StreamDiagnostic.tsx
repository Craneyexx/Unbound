import { useEffect, useRef, useState } from 'react';
import type { StreamHttpPort } from '@core/ports/index.js';
import { createSseParser, extractOpenAISseDelta } from '@core/ai/sseParser.js';

export function StreamDiagnostic({ http }: { http: StreamHttpPort }) {
  const [status, setStatus] = useState('');
  const [sample, setSample] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<{ abort?: () => Promise<void> } | null>(null);
  useEffect(
    () => () => {
      const op = active.current;
      active.current = null;
      void op?.abort?.();
    },
    [],
  );
  async function start() {
    if (active.current) return;
    const op: { abort?: () => Promise<void> } = {};
    active.current = op;
    setBusy(true);
    setSample('');
    setStatus('正在接收演示分片…');
    const parser = createSseParser();
    let received = 0,
      text = '',
      failed = false;
    const feed = (chunk: string) => {
      if (active.current !== op) return;
      received++;
      for (const event of parser.feed(chunk)) text += extractOpenAISseDelta(event)?.content || '';
      setSample(text);
    };
    try {
      if (http.backendKind === 'web-dev-proxy') {
        const handle = await http.startStream(
          {
            url: '/__dev_mock_sse?delayMs=60',
            method: 'GET',
            headers: { Accept: 'text/event-stream' },
          },
          {
            onChunk: feed,
            onError: () => {
              failed = true;
            },
          },
        );
        op.abort = () => handle.abort();
        if (active.current !== op) await handle.abort();
        await handle.completed;
      } else {
        for (const part of [
          '纸页微微卷起，',
          '装订线悄然松开。',
          '她在下一页，',
          '写下一个陌生的名字。',
        ]) {
          await new Promise((resolve) => setTimeout(resolve, 120));
          if (active.current !== op) return;
          feed('data: ' + JSON.stringify({ choices: [{ delta: { content: part } }] }) + '\n\n');
        }
      }
      if (failed || !text) throw new Error();
      if (active.current === op) setStatus('流式演示完成 · ' + received + ' 块分片');
    } catch {
      if (active.current === op) setStatus('离线流式演示失败，请检查本机预览服务。');
    } finally {
      if (active.current === op) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div className="ub-list-stack">
      <div className="ub-row">
        <button
          className="ub-btn"
          data-testid="btn-trigger-offline-sse"
          disabled={busy}
          onClick={() => void start()}
        >
          离线流式演示
        </button>
        <span className="ub-muted" data-testid="diagnostic-status">
          {status || '仅检验分片解析，不写入存档。'}
        </span>
      </div>
      {sample && (
        <div className="ub-prose" data-testid="diagnostic-prose">
          {sample}
        </div>
      )}
    </div>
  );
}
