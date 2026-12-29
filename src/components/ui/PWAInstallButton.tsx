import { Download } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Button } from './Button';
import { PWAInstallDialog } from './PWAInstallDialog';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'settings';
  onActionComplete?: () => void;
}

export function PWAInstallButton({
  variant = 'sidebar',
  onActionComplete,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isInIframe, platform, install } =
    usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        onActionComplete?.();
        return;
      }
      if (outcome === 'unavailable') {
        setGuideOpen(true);
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="w-full flex items-center gap-2.5 px-3 py-2 min-h-[42px] lg:min-h-[36px] rounded-md text-sm font-medium text-accent hover:bg-accent-soft transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <Download size={16} className="shrink-0" aria-hidden="true" />
          <span className="truncate">
            {isInstallable ? 'Install app' : 'Install MARGIN'}
          </span>
        </button>
      ) : (
        <Button
          variant="primary"
          leadingIcon={<Download size={15} />}
          onClick={() => void handleClick()}
          className="min-h-[42px] sm:min-h-[40px]"
        >
          {isInstallable ? 'Install MARGIN' : 'How to install'}
        </Button>
      )}

      <PWAInstallDialog
        open={guideOpen}
        isInIframe={isInIframe}
        platform={platform}
        onClose={() => setGuideOpen(false)}
      />
    </>
  );
}
