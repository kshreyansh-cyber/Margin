import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type { ReactNode } from 'react';

export type AlertTone = 'error' | 'success';

interface AlertBannerProps {
  tone: AlertTone;
  title: string;
  details?: string[];
  action?: ReactNode;
  onDismiss?: () => void;
}

export function AlertBanner({
  tone,
  title,
  details,
  action,
  onDismiss,
}: AlertBannerProps) {
  const isError = tone === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`rounded-md border px-4 py-3 text-sm flex items-start gap-3 ${
        isError
          ? 'bg-danger-soft border-danger-line text-danger'
          : 'bg-accent-soft border-line text-accent'
      }`}
    >
      <span className="shrink-0 mt-0.5" aria-hidden="true">
        {isError ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-snug">{title}</p>
        {details && details.length > 0 ? (
          <ul className="mt-1.5 space-y-1 text-xs leading-relaxed opacity-90">
            {details.map((line, index) => (
              <li key={`${line}-${index}`}>{line}</li>
            ))}
          </ul>
        ) : null}
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="shrink-0 p-1 -mr-1 -mt-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X size={15} />
        </button>
      ) : null}
    </div>
  );
}
