import { Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Button } from '../ui/Button';

interface ImportDropzoneProps {
  isImporting: boolean;
  onFilesSelected: (files: FileList | File[]) => void;
}

export function ImportDropzone({
  isImporting,
  onFilesSelected,
}: ImportDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const openFilePicker = () => {
    if (!isImporting) {
      inputRef.current?.click();
    }
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      onFilesSelected(event.target.files);
      event.target.value = '';
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (isImporting) return;
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      onFilesSelected(event.dataTransfer.files);
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`rounded-lg border border-dashed transition-colors duration-150 px-6 py-7 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
        isDragging
          ? 'border-accent bg-accent-soft'
          : 'border-line-strong bg-surface'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf,application/epub+zip,.epub"
        multiple
        onChange={handleChange}
        className="sr-only"
        aria-label="Choose PDF or EPUB files to import"
      />

      <div className="min-w-0">
        <p className="font-serif text-base font-medium text-ink">
          {isDragging ? 'Release to import books' : 'Import PDF or EPUB books'}
        </p>
        <p className="mt-1 text-xs sm:text-sm text-ink-secondary">
          Drop one or more PDF or EPUB files here, or browse from your device. Files are stored locally in this browser.
        </p>
      </div>

      <Button
        variant="primary"
        onClick={openFilePicker}
        disabled={isImporting}
        leadingIcon={<Upload size={15} />}
        className="self-start sm:self-center min-h-[44px] sm:min-h-[40px]"
      >
        {isImporting ? 'Importing...' : 'Choose file'}
      </Button>
    </div>
  );
}
