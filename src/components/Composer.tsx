import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Plus, Send, Square } from 'iconoir-react';

// Aliases claude resolves to the latest model of each family.
export const MODELS = ['fable', 'opus', 'sonnet', 'haiku'];

interface Props {
  enabled: string[];
  builtins: boolean;
  running: boolean;
  disabled: boolean;
  onSend: (text: string) => void;
  /** Adds text to the run in progress. */
  onAdd: (text: string) => void;
  model: string;
  onModel: (model: string) => void;
  onStop: () => void;
}

export interface ComposerHandle {
  focus: () => void;
  /** Puts text back in the box, for a message that could not be delivered. */
  restore: (text: string) => void;
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  { enabled, builtins, running, disabled, onSend, onAdd, model, onModel, onStop },
  ref,
) {
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    restore: (value) => {
      setText((current) => (current.trim() ? `${value}\n${current}` : value));
      area.current?.focus();
    },
  }));

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const submit = () => {
    const value = text.trim();
    if (!value || disabled) return;
    if (running) onAdd(value);
    else onSend(value);
    setText('');
  };

  return (
    <div className="px-5 pb-5 pt-2 md:px-10">
      <div className="mx-auto max-w-[80ch] rounded-panel border border-line-strong bg-surface transition-colors focus-within:border-accent">
        <label htmlFor="composer" className="sr-only">
          Message
        </label>
        <textarea
          id="composer"
          ref={area}
          className="block min-h-[52px] w-full resize-none bg-transparent px-4 pb-1 pt-3.5 text-base text-text placeholder:text-faint focus:outline-none"
          rows={1}
          value={text}
          placeholder={running ? 'Add to this run. It is read when the current step finishes' : 'Ask something that needs the servers you switched on'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          autoFocus
        />
        <div className="flex items-center gap-2 px-3 pb-2.5 pt-1">
      <p className="min-w-0 flex-1 truncate text-xs text-faint" aria-live="polite">
        Next turn loads{' '}
        {enabled.length ? (
          enabled.map((name, i) => (
            <span key={name}>
              <span className="text-muted">{name}</span>
              {i < enabled.length - 2 ? ', ' : i === enabled.length - 2 ? ' and ' : ''}
            </span>
          ))
        ) : (
          <span className="text-muted">no MCP servers</span>
        )}
        {builtins ? '.' : ', with built-in tools off.'}
      </p>
        <label htmlFor="model" className="sr-only">
          Model
        </label>
        <select
          id="model"
          className="h-7 shrink-0 rounded-control border border-line bg-rail px-2 font-mono text-[0.6875rem] text-muted hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
          value={model}
          disabled={running || disabled}
          title={running ? 'The model is fixed while a run is working' : 'Model for the next turn'}
          onChange={(e) => onModel(e.target.value)}
        >
          <option value="">Default model</option>
          {MODELS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
          {model && !MODELS.includes(model) && <option value={model}>{model}</option>}
        </select>
        {running ? (
          <>
            <button className="btn btn-primary h-7 min-h-0 px-2.5 text-xs" onClick={submit} disabled={!text.trim() || disabled}>
              <Plus width={16} height={16} strokeWidth={1.8} aria-hidden />
              Add to run
            </button>
            <button className="btn h-7 min-h-0 px-2.5 text-xs" onClick={onStop} title="Esc">
              <Square width={16} height={16} strokeWidth={1.8} aria-hidden />
              Stop run
            </button>
          </>
        ) : (
          <button className="btn btn-primary h-7 min-h-0 px-2.5 text-xs" onClick={submit} disabled={!text.trim() || disabled}>
            <Send width={16} height={16} strokeWidth={1.8} aria-hidden />
            Send
          </button>
        )}
        </div>
      </div>
    </div>
  );
});
