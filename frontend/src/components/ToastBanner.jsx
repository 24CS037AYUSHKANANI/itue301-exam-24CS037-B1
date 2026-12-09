import { useEffect } from 'react';

function ToastBanner({ toast, onDismiss }) {
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => {
      if (onDismiss) onDismiss();
    }, toast.durationMs || 5500);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast || !toast.message) return null;

  const isError = toast.type === 'error';

  return (
    <div
      className={`toast-banner ${isError ? 'toast-error' : 'toast-success'}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      data-testid="toast-notification"
    >
      <span className="toast-icon" aria-hidden="true">
        {isError ? '!' : '✓'}
      </span>
      <span className="toast-message">{toast.message}</span>
      <button
        type="button"
        className="toast-close-btn"
        onClick={onDismiss}
        aria-label="Close notification"
      >
        ×
      </button>
    </div>
  );
}

export default ToastBanner;
