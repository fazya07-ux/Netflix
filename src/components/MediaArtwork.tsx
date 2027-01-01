import {useState} from 'react';
import {Film} from 'lucide-react';
import type {MediaTitle} from '../types';

interface MediaArtworkProps {
  title: MediaTitle;
  variant?: 'poster' | 'backdrop';
  className?: string;
}

export function MediaArtwork({title, variant = 'poster', className = ''}: MediaArtworkProps) {
  const [failed, setFailed] = useState(false);
  const src = variant === 'backdrop' ? title.backdropUrl || title.posterUrl : title.posterUrl;
  const [fromColor, toColor] = title.palette;

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={`${title.title} ${variant === 'backdrop' ? 'backdrop' : 'poster'}`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`h-full w-full object-cover ${className}`}
      />
    );
  }

  return (
    <div
      style={{
        background: `linear-gradient(145deg, ${fromColor} 0%, ${toColor} 58%, #0A0A0C 100%)`,
      }}
      className={`relative flex h-full w-full flex-col justify-between overflow-hidden p-5 ${className}`}
    >
      <div className="flex items-center justify-between text-xs text-white/75">
        <span>{title.kind}</span>
        <span className="tabular-nums">{title.year}</span>
      </div>
      <div className="my-auto flex flex-col gap-2">
        <Film className="h-6 w-6 text-white/50" aria-hidden="true" />
        <p className="font-display text-xl font-semibold leading-tight tracking-tight text-white">
          {title.title}
        </p>
      </div>
      <div className="text-xs text-white/65">{title.genre}</div>
    </div>
  );
}
