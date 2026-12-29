import { useEffect, useState } from 'react';
import type { CoverTint } from '../../types';
import { extractMonogram } from '../../utils/format';

interface BookCoverTileProps {
  title: string;
  tint: CoverTint;
  coverBlob?: Blob | null;
  size?: 'sm' | 'md' | 'lg';
}

const TINT_CLASSES: Record<CoverTint, string> = {
  forest:
    'bg-[#E4ECE7] text-[#1D4032] border-[#CEDCD3] dark:bg-[#1B2822] dark:text-[#A9D1BE] dark:border-[#293C33]',
  slate:
    'bg-[#E6EAEE] text-[#283847] border-[#CFD7DF] dark:bg-[#1D232A] dark:text-[#B3C4D4] dark:border-[#2B3540]',
  umber:
    'bg-[#EDE7E1] text-[#4C3626] border-[#DDD3C9] dark:bg-[#27201B] dark:text-[#D5BCAB] dark:border-[#3A2F27]',
  indigo:
    'bg-[#E8E7EE] text-[#312E53] border-[#D3D1DF] dark:bg-[#201E2C] dark:text-[#BEB9DF] dark:border-[#302D42]',
  graphite:
    'bg-[#E7E7E5] text-[#292927] border-[#D4D4D0] dark:bg-[#212220] dark:text-[#CECEC8] dark:border-[#313330]',
  olive:
    'bg-[#EAECE3] text-[#364026] border-[#D6D9CA] dark:bg-[#22261C] dark:text-[#C5CFAC] dark:border-[#323829]',
};

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'w-11 h-14 text-xs',
  md: 'w-14 h-20 text-sm',
  lg: 'w-20 h-28 text-lg',
};

export function BookCoverTile({
  title,
  tint,
  coverBlob,
  size = 'md',
}: BookCoverTileProps) {
  const monogram = extractMonogram(title);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!coverBlob || coverBlob.size === 0) {
      setObjectUrl(null);
      return;
    }

    const url = URL.createObjectURL(coverBlob);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [coverBlob]);

  if (objectUrl && !failed) {
    return (
      <div
        className={`relative shrink-0 rounded-sm border border-line overflow-hidden bg-surface-subtle select-none ${SIZE_CLASSES[size]}`}
        aria-hidden="true"
      >
        <img
          src={objectUrl}
          alt=""
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
          loading="lazy"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative shrink-0 rounded-sm border flex flex-col items-center justify-between p-2 select-none ${TINT_CLASSES[tint]} ${SIZE_CLASSES[size]}`}
      aria-hidden="true"
    >
      <span className="w-full h-px bg-current opacity-20" />
      <span className="font-serif font-medium tracking-wide leading-none">
        {monogram}
      </span>
      <span className="w-full h-px bg-current opacity-20" />
    </div>
  );
}
