import { useLayoutEffect, useState } from 'react';

// A copy action is also available where the WebView does not handle downloads.
// A deferred JSON export must start ClipboardItem inside the original tap on WebKit.
export function CopyButton({
  value,
  label = '复制',
  testId,
  disabled = false,
}: {
  value: string | (() => Promise<string>);
  label?: string;
  testId?: string;
  disabled?: boolean;
}) {
  const [result, setResult] = useState('');
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const staticText = typeof value === 'string' ? value : null;
  useLayoutEffect(() => {
    setResult('');
    setManual('');
  }, [staticText]);
  const copy = async () => {
    setBusy(true);
    setManual('');
    try {
      const text = typeof value === 'string' ? value : value();
      try {
        if (
          typeof text !== 'string' &&
          typeof ClipboardItem !== 'undefined' &&
          navigator.clipboard?.write
        ) {
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/plain': text.then((s) => new Blob([s], { type: 'text/plain' })),
            }),
          ]);
        } else {
          await navigator.clipboard.writeText(await text);
        }
        setResult('已复制');
      } catch {
        const plain = await text;
        const node = document.createElement('textarea');
        node.value = plain;
        node.readOnly = true;
        node.style.cssText = 'position:fixed;left:0;top:0;opacity:0;font-size:16px;';
        const previous = document.activeElement;
        document.body.appendChild(node);
        node.focus({ preventScroll: true });
        node.select();
        node.setSelectionRange(0, plain.length);
        let copied = false;
        try {
          copied = document.execCommand('copy');
        } catch {
          /* Native clipboard unavailable, expose the exact text for manual copying. */
        } finally {
          node.remove();
          if (previous instanceof HTMLElement && previous.isConnected)
            previous.focus({ preventScroll: true });
        }
        setResult(copied ? '已复制' : '长按下方复制');
        if (!copied) setManual(plain);
      }
    } catch {
      setResult('读取失败，点此重试');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        className="ub-btn ub-btn-subtle"
        disabled={disabled || busy}
        data-testid={testId}
        onClick={() => void copy()}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M8 8h12v13H8zM4 16V3h11" />
        </svg>
        {busy ? '正在复制…' : result || label}
      </button>
      {manual && (
        <textarea
          className="ub-textarea"
          aria-label={label + '的内容'}
          readOnly
          value={manual}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </>
  );
}
