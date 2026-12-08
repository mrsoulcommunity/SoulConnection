import React from 'react';
import useDialogChrome from '../hooks/useDialogChrome.js';

// ---- The modal shell ----
//
// Every dialog in the app was a bare `.overlay` div with exactly one behaviour:
// clicking the backdrop closed it. Escape, a focus trap, focus return and
// dialog semantics were missing identically in all eight of them, because each
// was written by hand. All four now live in one hook -- useDialogChrome -- and
// this component is what wraps them in the standard `.overlay` / `.modal` box.
//
// The hook is shared with the two surfaces that are dialogs without being
// `.overlay` dialogs (the Server Finder and the subscription test sheet), which
// is what keeps "Escape closes it, Tab stays inside it" true of every one of
// them rather than of whichever were remembered.

export default function ModalShell({ label, onClose, className = '', children }) {
  const { boxRef, onKeyDown, backdropProps } = useDialogChrome({ onClose });

  return (
    <div className="overlay" {...backdropProps}>
      <div
        ref={boxRef}
        className={`modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
