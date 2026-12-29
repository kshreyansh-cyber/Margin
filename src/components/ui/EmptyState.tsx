import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  note?: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({
  icon,
  title,
  description,
  note,
  action,
  compact = false,
}: EmptyStateProps) {
  return (
    <div
      className={`border border-line bg-surface rounded-lg flex flex-col items-center text-center ${
        compact ? 'px-6 py-10' : 'px-6 py-14 sm:px-10 sm:py-16'
      }`}
    >
      {icon ? (
        <div
          className="mb-4 text-ink-muted flex items-center justify-center"
          aria-hidden="true"
        >
          {icon}
        </div>
      ) : null}
      <h2 className="font-serif text-xl sm:text-2xl font-medium tracking-[-0.015em] text-ink max-w-lg">
        {title}
      </h2>
      <p className="mt-2.5 text-sm sm:text-[15px] leading-relaxed text-ink-secondary max-w-prose">
        {description}
      </p>
      {note ? (
        <p className="mt-4 text-xs text-ink-muted max-w-md">{note}</p>
      ) : null}
      {action ? <div className="mt-6 flex flex-wrap justify-center gap-3">{action}</div> : null}
    </div>
  );
}
