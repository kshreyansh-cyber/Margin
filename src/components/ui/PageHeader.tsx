import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  action?: ReactNode;
}

export function PageHeader({ title, description, action }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-6 mb-8 border-b border-line">
      <div className="min-w-0 max-w-2xl">
        <h1 className="font-serif text-[clamp(1.85rem,3vw,2.5rem)] leading-[1.15] tracking-[-0.02em] font-medium text-ink">
          {title}
        </h1>
        {description ? (
          <p className="mt-2 text-sm sm:text-[15px] leading-relaxed text-ink-secondary">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="shrink-0 flex items-center gap-3">{action}</div> : null}
    </header>
  );
}
