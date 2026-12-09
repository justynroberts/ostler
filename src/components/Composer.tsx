import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Send, Square } from 'iconoir-react';

interface Props {
  enabled: string[];
  builtins: boolean;
  running: boolean;
  disabled: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

export interface ComposerHandle {
  focus: () => void;
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  { enabled, builtins, running, disabled, onSend, onStop },
  ref,
) {
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus() }));

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const submit = () => {
    const value = text.trim();
    if (!value || running || disabled) return;
    onSend(value);
    setText('');
  };

  return (
    <div className="border-t border-line px-5 pb-4 pt-3 md:px-8">
      <p className="mb-2 text-xs text-muted" aria-live="polite">
        Next turn loads{' '}
        {enabled.length ? (
          enabled.map((name, i) => (
            <span key={name}>
              <span className="font-medium text-text">{name}</span>
              {i < enabled.length - 2 ? ', ' : i === enabled.length - 2 ? ' and ' : ''}
            </span>
          ))
        ) : (
          <span className="font-medium text-text">no MCP servers</span>
        )}
        {builtins ? '.' : ', with built-in tools off.'}
      </p>
      <div className="flex items-end gap-2">
        <label htmlFor="composer" className="sr-only">
          Message
        </label>
        <textarea
          id="composer"
          ref={area}
          className="field min-h-[44px] flex-1 resize-none text-base"
          rows={1}
          value={text}
          placeholder="Ask something that needs the servers you switched on"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          autoFocus
        />
        {running ? (
          <button className="btn min-h-[44px] px-4" onClick={onStop} title="Esc">
            <Square width={16} height={16} strokeWidth={1.8} aria-hidden />
            Stop run
          </button>
        ) : (
          <button className="btn btn-primary min-h-[44px] px-4" onClick={submit} disabled={!text.trim() || disabled}>
            <Send width={16} height={16} strokeWidth={1.8} aria-hidden />
            Send
          </button>
        )}
      </div>
    </div>
  );
});
