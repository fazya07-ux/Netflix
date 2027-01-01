import {useCallback, useEffect, useRef, useState} from 'react';

export type ParsedVoiceAction =
  | {type: 'play_query'; query: string}
  | {type: 'search'; query: string}
  | {type: 'nav_tab'; tab: 'discover' | 'sources' | 'remote' | 'exports'}
  | {type: 'filter'; filter: 'all' | 'movies' | 'series' | 'netflix' | 'disney' | 'hulu' | 'prime' | 'library'}
  | {type: 'media'; command: 'play' | 'pause' | 'toggle' | 'mute' | 'unmute' | 'forward' | 'rewind' | 'vol_up' | 'vol_down' | 'subtitles' | 'fullscreen' | 'back'}
  | {type: 'dpad'; dir: 'up' | 'down' | 'left' | 'right' | 'ok'};

export function parseVoiceCommand(raw: string): ParsedVoiceAction {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:]+$/g, '')
    .replace(/\s+/g, ' ');

  // D-pad / TV focus commands
  if (/^(go\s+)?(move\s+)?up$/.test(clean)) return {type: 'dpad', dir: 'up'};
  if (/^(go\s+)?(move\s+)?down$/.test(clean)) return {type: 'dpad', dir: 'down'};
  if (/^(go\s+)?(move\s+)?left$/.test(clean)) return {type: 'dpad', dir: 'left'};
  if (/^(go\s+)?(move\s+)?right$/.test(clean)) return {type: 'dpad', dir: 'right'};
  if (/^(ok|okay|select|enter|confirm)$/.test(clean)) return {type: 'dpad', dir: 'ok'};

  // Playback controls
  if (/^(pause|stop|hold)(\s+(video|movie|show|playback|it))?$/.test(clean)) {
    return {type: 'media', command: 'pause'};
  }
  if (/^(resume|unpause|continue|keep\s+playing|play)$/.test(clean)) {
    return {type: 'media', command: 'play'};
  }
  if (/^(toggle|play\s+pause|pause\s+play)$/.test(clean)) {
    return {type: 'media', command: 'toggle'};
  }
  if (/^(mute|silence|quiet)(\s+(audio|sound|tv))?$/.test(clean)) {
    return {type: 'media', command: 'mute'};
  }
  if (/^(unmute|sound\s+on|audio\s+on)$/.test(clean)) {
    return {type: 'media', command: 'unmute'};
  }
  if (/^(forward|skip\s+forward|fast\s+forward|jump\s+forward|ahead)$/.test(clean)) {
    return {type: 'media', command: 'forward'};
  }
  if (/^(rewind|skip\s+back|go\s+back\s+15|back\s+15|jump\s+back)$/.test(clean)) {
    return {type: 'media', command: 'rewind'};
  }
  if (/^(volume\s+up|louder|turn\s+up|increase\s+volume)$/.test(clean)) {
    return {type: 'media', command: 'vol_up'};
  }
  if (/^(volume\s+down|quieter|softer|turn\s+down|decrease\s+volume)$/.test(clean)) {
    return {type: 'media', command: 'vol_down'};
  }
  if (/^(subtitles|captions|subtitle|caption|toggle\s+subtitles|toggle\s+captions|cc)$/.test(clean)) {
    return {type: 'media', command: 'subtitles'};
  }
  if (/^(fullscreen|full\s+screen|maximize)$/.test(clean)) {
    return {type: 'media', command: 'fullscreen'};
  }
  if (/^(back|go\s+back|close|exit|return)$/.test(clean)) {
    return {type: 'media', command: 'back'};
  }

  // Navigation & streaming channel filters
  if (/^(open\s+|go\s+to\s+|show\s+)?home$/.test(clean)) return {type: 'filter', filter: 'all'};
  if (/^(open\s+|go\s+to\s+|show\s+)?(movies|films)$/.test(clean)) {
    return {type: 'filter', filter: 'movies'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?(shows|tv\s+shows|series)$/.test(clean)) {
    return {type: 'filter', filter: 'series'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?netflix$/.test(clean)) {
    return {type: 'filter', filter: 'netflix'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?disney(\s+plus|\+)?$/.test(clean)) {
    return {type: 'filter', filter: 'disney'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?hulu$/.test(clean)) {
    return {type: 'filter', filter: 'hulu'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?(amazon\s+)?prime(\s+video)?$/.test(clean)) {
    return {type: 'filter', filter: 'prime'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?(my\s+)?(ftp\s+)?library$/.test(clean)) {
    return {type: 'filter', filter: 'library'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?(ftp|ftp\s+servers|servers)$/.test(clean)) {
    return {type: 'nav_tab', tab: 'sources'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?(remote|tv\s+remote|phone\s+remote)$/.test(clean)) {
    return {type: 'nav_tab', tab: 'remote'};
  }
  if (/^(open\s+|go\s+to\s+|show\s+)?(exports|vault|downloads|backup)$/.test(clean)) {
    return {type: 'nav_tab', tab: 'exports'};
  }

  // Direct Play / Search intents
  const playMatch = clean.match(/^(?:play|watch|stream|put\s+on)\s+(.+)$/);
  if (playMatch && playMatch[1]) {
    return {type: 'play_query', query: playMatch[1].trim()};
  }
  const searchMatch = clean.match(/^(?:search(?:\s+for)?|find|look\s+up)\s+(.+)$/);
  if (searchMatch && searchMatch[1]) {
    return {type: 'search', query: searchMatch[1].trim()};
  }

  // Default: treat spoken phrase as a title search
  return {type: 'search', query: raw.trim()};
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: {error?: string}) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function useVoiceControl(onTranscript: (transcript: string, action: ParsedVoiceAction) => void) {
  const [supported] = useState(() => Boolean(getSpeechRecognitionCtor()));
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const callbackRef = useRef(onTranscript);
  callbackRef.current = onTranscript;

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {}
    setListening(false);
  }, []);

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice control is not supported in this browser.');
      return;
    }
    if (listening) {
      stop();
      return;
    }
    setError(null);
    setTranscript('');
    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    let finalHandled = false;
    recognition.onresult = (ev) => {
      let combined = '';
      let isFinal = false;
      for (let i = 0; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res?.[0]?.transcript) combined += res[0].transcript;
        if (res?.isFinal) isFinal = true;
      }
      const trimmed = combined.trim();
      setTranscript(trimmed);
      if (isFinal && trimmed && !finalHandled) {
        finalHandled = true;
        callbackRef.current(trimmed, parseVoiceCommand(trimmed));
      }
    };
    recognition.onerror = (ev) => {
      if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
        setError('Allow microphone permission to use voice control.');
      } else if (ev?.error === 'no-speech') {
        setError('No speech detected. Try again.');
      } else if (ev?.error !== 'aborted') {
        setError('Voice recognition paused. Try again.');
      }
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
      recRef.current = null;
    };

    recRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setError('Could not start microphone.');
      setListening(false);
    }
  }, [listening, stop]);

  useEffect(() => {
    return () => {
      try {
        recRef.current?.abort();
      } catch {}
    };
  }, []);

  return {supported, listening, transcript, error, start, stop};
}
