import {useCallback, useEffect, useRef, useState} from 'react';
import type {RemoteCommandPayload, RemoteCommandType, TvRemoteState} from '../types';

export type RemoteRole = 'off' | 'tv' | 'phone';

export interface IncomingRemoteCommand {
  id: number;
  command: RemoteCommandType;
  payload: RemoteCommandPayload;
}

const DEFAULT_STATE: TvRemoteState = {
  title: null,
  playing: false,
  currentTime: 0,
  duration: 0,
  volume: 1,
  muted: false,
  subtitlesOn: true,
  view: 'home',
};

function buildWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/remote`;
}

export function useRemoteSocket() {
  const [role, setRole] = useState<RemoteRole>('off');
  const [connected, setConnected] = useState(false);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [tvConnected, setTvConnected] = useState(false);
  const [phoneCount, setPhoneCount] = useState(0);
  const [tvState, setTvState] = useState<TvRemoteState>(DEFAULT_STATE);
  const [error, setError] = useState<string | null>(null);
  const [lastCommand, setLastCommand] = useState<IncomingRemoteCommand | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);
  const roleRef = useRef<RemoteRole>('off');
  const codeRef = useRef<string | null>(null);
  const commandSeqRef = useRef(0);
  const shouldStayOpenRef = useRef(false);

  roleRef.current = role;
  codeRef.current = roomCode;

  const clearReconnect = () => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  };

  const closeSocket = useCallback(() => {
    shouldStayOpenRef.current = false;
    clearReconnect();
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close();
    }
    setConnected(false);
  }, []);

  const connectAndSend = useCallback((initialRole: 'tv' | 'phone', code?: string) => {
    shouldStayOpenRef.current = true;
    clearReconnect();
    setError(null);
    setRole(initialRole);
    roleRef.current = initialRole;
    if (code) {
      setRoomCode(code);
      codeRef.current = code;
    }

    const existing = wsRef.current;
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
      if (existing.readyState === WebSocket.OPEN) {
        existing.send(
          JSON.stringify(
            initialRole === 'tv'
              ? {type: 'register', role: 'tv', ...(code ? {code} : {})}
              : {type: 'pair', code: code || ''},
          ),
        );
        return;
      }
      existing.close();
    }

    const openSocket = () => {
      if (!shouldStayOpenRef.current) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(buildWsUrl());
      } catch {
        setError('Could not connect to the remote control server.');
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        attemptRef.current = 0;
        setConnected(true);
        setError(null);
        const targetRole = roleRef.current;
        const targetCode = codeRef.current;
        if (targetRole === 'tv') {
          ws.send(
            JSON.stringify({
              type: 'register',
              role: 'tv',
              ...(targetCode ? {code: targetCode} : {}),
            }),
          );
        } else if (targetRole === 'phone' && targetCode) {
          ws.send(JSON.stringify({type: 'pair', code: targetCode}));
        }
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = typeof msg.type === 'string' ? msg.type : '';
        if (type === 'registered' && msg.role === 'tv') {
          if (typeof msg.code === 'string') {
            setRoomCode(msg.code);
            codeRef.current = msg.code;
          }
          setTvConnected(true);
          if (typeof msg.phoneCount === 'number') setPhoneCount(msg.phoneCount);
          if (msg.state && typeof msg.state === 'object') {
            setTvState(msg.state as TvRemoteState);
          }
        } else if (type === 'paired' && msg.role === 'phone') {
          if (typeof msg.code === 'string') {
            setRoomCode(msg.code);
            codeRef.current = msg.code;
          }
          setTvConnected(Boolean(msg.tvConnected));
          setError(null);
          if (msg.state && typeof msg.state === 'object') {
            setTvState(msg.state as TvRemoteState);
          }
        } else if (type === 'presence') {
          setTvConnected(Boolean(msg.tvConnected));
          if (typeof msg.phoneCount === 'number') setPhoneCount(msg.phoneCount);
        } else if (type === 'state:sync' && msg.state && typeof msg.state === 'object') {
          setTvState(msg.state as TvRemoteState);
        } else if (type === 'command' && typeof msg.command === 'string') {
          commandSeqRef.current += 1;
          setLastCommand({
            id: commandSeqRef.current,
            command: msg.command as RemoteCommandType,
            payload:
              msg.payload && typeof msg.payload === 'object'
                ? (msg.payload as RemoteCommandPayload)
                : {},
          });
        } else if (type === 'error' && typeof msg.error === 'string') {
          setError(msg.error);
          if (roleRef.current === 'phone' && msg.error.includes('No TV screen')) {
            setTvConnected(false);
          }
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!shouldStayOpenRef.current) return;
        const delay = Math.min(8000, 1000 * Math.pow(1.6, attemptRef.current));
        attemptRef.current += 1;
        reconnectTimerRef.current = setTimeout(openSocket, delay);
      };

      ws.onerror = () => {
        setConnected(false);
      };
    };

    openSocket();
  }, []);

  const startTvMode = useCallback(() => {
    connectAndSend('tv', codeRef.current ?? undefined);
  }, [connectAndSend]);

  const pairAsPhone = useCallback(
    (code: string) => {
      const clean = code.replace(/\D/g, '').trim();
      if (clean.length < 4) {
        setError('Enter the 4-digit pairing code shown on your TV.');
        return;
      }
      connectAndSend('phone', clean);
    },
    [connectAndSend],
  );

  const disconnect = useCallback(() => {
    closeSocket();
    setRole('off');
    roleRef.current = 'off';
    setRoomCode(null);
    codeRef.current = null;
    setTvConnected(false);
    setPhoneCount(0);
    setError(null);
  }, [closeSocket]);

  const sendCommand = useCallback(
    (command: RemoteCommandType, payload: RemoteCommandPayload = {}) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setError('Remote is reconnecting. Wait a second and try again.');
        return false;
      }
      ws.send(JSON.stringify({type: 'command', command, payload}));
      return true;
    },
    [],
  );

  const publishTvState = useCallback((partial: Partial<TvRemoteState>) => {
    setTvState((prev) => {
      const next = {...prev, ...partial};
      const ws = wsRef.current;
      if (roleRef.current === 'tv' && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({type: 'state', state: next}));
      }
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      closeSocket();
    };
  }, [closeSocket]);

  return {
    role,
    connected,
    roomCode,
    tvConnected,
    phoneCount,
    tvState,
    error,
    lastCommand,
    startTvMode,
    pairAsPhone,
    disconnect,
    sendCommand,
    publishTvState,
  };
}
