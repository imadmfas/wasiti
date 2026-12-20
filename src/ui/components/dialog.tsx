import type { ComponentChildren, JSX } from 'preact';
import { useEffect } from 'preact/hooks';

interface ConfirmProps {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function useEscape(onEscape: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onEscape();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onEscape]);
}

export function ConfirmDialog(props: ConfirmProps): JSX.Element {
  useEscape(props.onCancel);
  return (
    <div class="scrim" onClick={(e) => e.target === e.currentTarget && props.onCancel()}>
      <div class="dialog" role="alertdialog" aria-modal="true" aria-label={props.title}>
        <h2>{props.title}</h2>
        <p>{props.body}</p>
        <div class="dialog-actions">
          <button class="btn" onClick={props.onCancel}>
            {props.cancelLabel}
          </button>
          <button class={`btn ${props.danger ? 'danger' : 'primary'}`} onClick={props.onConfirm}>
            {props.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Scrim(props: { onDismiss: () => void; children: ComponentChildren }): JSX.Element {
  useEscape(props.onDismiss);
  return (
    <div class="scrim" onClick={(e) => e.target === e.currentTarget && props.onDismiss()}>
      {props.children}
    </div>
  );
}
