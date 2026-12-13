import { io } from 'socket.io-client';
export type RealtimeStatus = 'connecting' | 'connected' | 'offline';
export function watchOrders(options: {
  baseUrl: string;
  getToken: (forceRefresh?: boolean) => Promise<string | null>;
  changed: () => void;
  status?: (state: RealtimeStatus) => void;
}) {
  const origin = new URL(
    options.baseUrl,
    globalThis.location?.href ?? 'http://localhost',
  ).origin;
  let stopped = false;
  let terminalError = false;
  let forceRefreshNext = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let burstTimer: ReturnType<typeof setTimeout> | undefined;
  let fallbackPoll: ReturnType<typeof setInterval> | undefined;
  let failures = 0;
  let hasConnectedOnce = false;

  const notifyChanged = () => {
    if (stopped) return;
    if (burstTimer) clearTimeout(burstTimer);
    burstTimer = setTimeout(() => {
      burstTimer = undefined;
      if (!stopped) options.changed();
    }, 200);
  };

  const stopFallbackPoll = () => {
    if (fallbackPoll) {
      clearInterval(fallbackPoll);
      fallbackPoll = undefined;
    }
  };

  const startFallbackPoll = () => {
    if (fallbackPoll || stopped || terminalError) return;
    fallbackPoll = setInterval(() => {
      if (stopped || terminalError || socket.connected) {
        stopFallbackPoll();
        return;
      }
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      options.changed();
    }, 30_000);
  };

  const scheduleReconnect = (delayMs: number, sync = false) => {
    if (stopped || terminalError) return;
    if (retry) clearTimeout(retry);
    retry = setTimeout(() => {
      retry = undefined;
      if (stopped || terminalError || socket.connected) return;
      if (sync) options.changed();
      options.status?.('connecting');
      socket.connect();
    }, delayMs);
  };

  const socket = io(origin + '/orders', {
    transports: ['websocket'],
    autoConnect: false,
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15000,
    auth: (done) => {
      const shouldForceRefresh = forceRefreshNext;
      forceRefreshNext = false;
      void options
        .getToken(shouldForceRefresh)
        .then((token) => {
          if (stopped) return;
          if (!token) {
            terminalError = true;
            stopFallbackPoll();
            options.status?.('offline');
            socket.disconnect();
            return;
          }
          done({ token });
        })
        .catch(() => {
          // Transient network/5xx failure during refresh: stay recoverable instead of
          // killing realtime permanently (allows backoff + online/visibility recovery).
          if (stopped || terminalError) return;
          options.status?.('offline');
          startFallbackPoll();
          failures = Math.min(failures + 1, 6);
          const backoff = Math.min(30_000, 2000 * 2 ** (failures - 1));
          scheduleReconnect(backoff, false);
        });
    },
  });

  socket.on('connect', () => {
    if (retry) {
      clearTimeout(retry);
      retry = undefined;
    }
    stopFallbackPoll();
    failures = 0;
    forceRefreshNext = false;
    options.status?.('connected');
    // Skip redundant refetch on the very first connect since views just mounted;
    // always resynchronize after any reconnect to recover missed events.
    if (hasConnectedOnce) {
      options.changed();
    }
    hasConnectedOnce = true;
  });

  for (const event of ['order.created', 'order.updated']) {
    socket.on(event, () => notifyChanged());
  }

  socket.on('disconnect', (reason) => {
    if (stopped || terminalError) return;
    options.status?.('offline');
    startFallbackPoll();
    if (reason === 'io server disconnect') {
      forceRefreshNext = true;
      // Routine 15-min JWT expiry rotation reconnects immediately on first healthy disconnect.
      const delay =
        failures === 0 ? 150 : Math.min(30_000, 1500 * 2 ** (failures - 1));
      failures = Math.min(failures + 1, 6);
      // Resynchronize REST once on actual reconnect (connect handler), not on every failed retry.
      scheduleReconnect(delay, false);
    }
  });

  socket.on('connect_error', (err) => {
    if (stopped) return;
    options.status?.('offline');
    if (
      err?.message === 'ORIGIN_NOT_ALLOWED' ||
      err?.message === 'CONNECTION_LIMIT'
    ) {
      terminalError = true;
      stopFallbackPoll();
      socket.disconnect();
      return;
    }
    startFallbackPoll();
    if (err?.message === 'UNAUTHENTICATED') {
      forceRefreshNext = true;
    }
    if (!socket.active && !terminalError) {
      failures = Math.min(failures + 1, 6);
      const backoff = Math.min(30_000, 2000 * 2 ** (failures - 1));
      scheduleReconnect(backoff, false);
    }
  });

  const onNetworkReturn = () => {
    if (stopped || terminalError || socket.connected) return;
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      return;
    }
    failures = 0;
    // Connect handler already triggers options.changed() once reconnected.
    scheduleReconnect(300, false);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onNetworkReturn);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onNetworkReturn);
  }

  options.status?.('connecting');
  socket.connect();

  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    if (burstTimer) clearTimeout(burstTimer);
    stopFallbackPoll();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onNetworkReturn);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onNetworkReturn);
    }
    socket.removeAllListeners();
    socket.disconnect();
  };
}
