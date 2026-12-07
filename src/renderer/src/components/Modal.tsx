import { useEffect, type ReactNode } from 'react';
import { DialogLayerProvider, Messages, useDialogLayer } from './toast';

/**
 * A dialog. Messages show under its title while it is open. With a footer,
 * the footer's buttons stay in view and the rest scrolls.
 */
export function Modal({
  title,
  head,
  footer,
  wide,
  onClose,
  children,
}: {
  title: ReactNode;
  /** Above the title, such as "Step 1 of 3". */
  head?: ReactNode;
  /** Buttons that always stay in view. */
  footer?: ReactNode;
  wide?: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  const layer = useDialogLayer();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <DialogLayerProvider value={layer}>
      <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className={`dialog ${wide ? 'wide' : ''} ${footer ? 'with-footer' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
          <div className="dialog-body">
            {head}
            <h2>{title}</h2>
            <Messages />
            {children}
          </div>
          {footer && <div className="dialog-footer">{footer}</div>}
        </div>
      </div>
    </DialogLayerProvider>
  );
}
