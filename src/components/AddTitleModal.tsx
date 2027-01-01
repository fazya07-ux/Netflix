import {useEffect, useState, type FormEvent} from 'react';
import {X} from 'lucide-react';
import {FTP_SOURCES} from '../data/catalog';
import type {FtpSourceId, MediaKind, MediaTitle} from '../types';

interface AddTitleModalProps {
  onClose: () => void;
  onAdd: (title: MediaTitle) => void;
}

const PALETTES: Array<[string, string]> = [
  ['#161925', '#7F1D1D'],
  ['#0F1D2B', '#1D4ED8'],
  ['#1C1917', '#B45309'],
  ['#111C18', '#0F766E'],
  ['#1E1B24', '#6D28D9'],
];

export function AddTitleModal({onClose, onAdd}: AddTitleModalProps) {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<MediaKind>('Movie');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [genre, setGenre] = useState('Drama');
  const [runtime, setRuntime] = useState('2h 00m');
  const [serviceId, setServiceId] = useState<FtpSourceId>('dhakaflix');
  const [directUrl, setDirectUrl] = useState('');
  const [ftpPath, setFtpPath] = useState('');
  const [subtitlePath, setSubtitlePath] = useState('');
  const [synopsis, setSynopsis] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const palette = PALETTES[Math.floor(Math.random() * PALETTES.length)];
    const sourceLabel =
      serviceId === 'ebox'
        ? 'fs.ebox.live'
        : serviceId === 'dhakaflix'
          ? 'DhakaFlix (172.16.50.7 / .12 / .14)'
          : 'Custom FTP';
    onAdd({
      id: `custom-${Date.now()}`,
      title: title.trim(),
      kind,
      year: Number(year) || new Date().getFullYear(),
      runtime: runtime.trim() || (kind === 'Series' ? '1 Season' : '2h'),
      rating: 'NR',
      genre: genre.trim() || 'Drama',
      synopsis: synopsis.trim() || `Added from ${sourceLabel}.`,
      serviceId,
      sourcePortal: sourceLabel,
      directUrl: directUrl.trim() || undefined,
      ftpPath: ftpPath.trim() || undefined,
      subtitlePath: subtitlePath.trim() || undefined,
      palette,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-modal-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#27272E] bg-[#141417] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-[#27272E] pb-4">
          <h2 id="add-modal-title" className="text-xl font-semibold text-white">
            Add FTP Movie or Show
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add dialog"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-[#1C1C21] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="add-title" className="mb-1.5 block text-xs font-medium text-zinc-400">
              Title
            </label>
            <input
              id="add-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Interstellar"
              className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="add-kind" className="mb-1.5 block text-xs font-medium text-zinc-400">
                Type
              </label>
              <select
                id="add-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as MediaKind)}
                className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3 py-2.5 text-sm text-white focus:border-[#E11D48] focus:outline-none"
              >
                <option value="Movie">Movie</option>
                <option value="Series">Series</option>
              </select>
            </div>
            <div>
              <label htmlFor="add-year" className="mb-1.5 block text-xs font-medium text-zinc-400">
                Year
              </label>
              <input
                id="add-year"
                type="number"
                min={1900}
                max={2035}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-sm tabular-nums text-white focus:border-[#E11D48] focus:outline-none"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="add-genre" className="mb-1.5 block text-xs font-medium text-zinc-400">
                Genre
              </label>
              <input
                id="add-genre"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="Sci-Fi"
                className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-white focus:border-[#E11D48] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="add-source" className="mb-1.5 block text-xs font-medium text-zinc-400">
                FTP Source
              </label>
              <select
                id="add-source"
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value as FtpSourceId)}
                className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3 py-2.5 text-sm text-white focus:border-[#E11D48] focus:outline-none"
              >
                {FTP_SOURCES.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="add-runtime" className="mb-1.5 block text-xs font-medium text-zinc-400">
                Quality or runtime
              </label>
              <input
                id="add-runtime"
                value={runtime}
                onChange={(e) => setRuntime(e.target.value)}
                placeholder="1080p · 2h 15m"
                className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-white focus:border-[#E11D48] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="add-url" className="mb-1.5 block text-xs font-medium text-zinc-400">
              HTTP FTP video URL (optional)
            </label>
            <input
              id="add-url"
              type="url"
              value={directUrl}
              onChange={(e) => setDirectUrl(e.target.value)}
              placeholder="http://172.16.50.7/DHAKA-FLIX-7/... or http://172.16.50.12/... or .14/..."
              className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 font-mono text-xs text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="add-ftp" className="mb-1.5 block text-xs font-medium text-zinc-400">
                Raw FTP path (optional)
              </label>
              <input
                id="add-ftp"
                value={ftpPath}
                onChange={(e) => setFtpPath(e.target.value)}
                placeholder="/Movies/Interstellar.mp4"
                className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 font-mono text-xs text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="add-sub" className="mb-1.5 block text-xs font-medium text-zinc-400">
                Subtitle path (optional)
              </label>
              <input
                id="add-sub"
                value={subtitlePath}
                onChange={(e) => setSubtitlePath(e.target.value)}
                placeholder="/Movies/Interstellar.srt"
                className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 font-mono text-xs text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="add-synopsis" className="mb-1.5 block text-xs font-medium text-zinc-400">
              Notes or synopsis (optional)
            </label>
            <textarea
              id="add-synopsis"
              rows={2}
              value={synopsis}
              onChange={(e) => setSynopsis(e.target.value)}
              placeholder="Short summary..."
              className="w-full rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-[#27272E] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-lg px-4 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-[#1C1C21] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[40px] rounded-lg bg-[#E11D48] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] cursor-pointer"
            >
              Add to Library
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
