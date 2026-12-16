import { PACIFICA_WS_URL } from '@bitmae/sdk';

const KEEPALIVE_INTERVAL_MS = 25_000;

/**
 * Live WebSocket client for Mainnet Cross-Margin market data (`prices`, `book`, `trades`)
 * and authenticated account updates (`account_positions`, `account_info`, `account_order_updates`).
 */
export function createPacificaWsClient({
  wsUrl = PACIFICA_WS_URL,
  onPrices,
  onBook,
  onTrades,
  onAccountPositions,
  onAccountInfo,
  onAccountOrderUpdate,
  onStatus
} = {}) {
  if (typeof WebSocket === 'undefined') {
    return {
      setMarketSymbol: () => {},
      setAccount: () => {},
      close: () => {}
    };
  }

  let ws = null;
  let closed = false;
  let reconnectTimer = null;
  let pingTimer = null;
  let reconnectAttempt = 0;

  let activeSymbol = '';
  let activeAccount = '';
  let subscribedBookSymbol = '';
  let subscribedTradesSymbol = '';
  let subscribedAccount = '';
  let lastPosLi = -1;

  const callbacksRef = {
    onPrices,
    onBook,
    onTrades,
    onAccountPositions,
    onAccountInfo,
    onAccountOrderUpdate,
    onStatus
  };

  const sendJson = (obj) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  };

  const subscribeSymbolFeeds = (sym) => {
    const clean = String(sym || '').trim();
    if (!clean || !ws || ws.readyState !== WebSocket.OPEN) return;

    if (subscribedBookSymbol && subscribedBookSymbol !== clean) {
      sendJson({
        method: 'unsubscribe',
        params: { source: 'book', symbol: subscribedBookSymbol, agg_level: 1 }
      });
      subscribedBookSymbol = '';
    }
    if (subscribedTradesSymbol && subscribedTradesSymbol !== clean) {
      sendJson({
        method: 'unsubscribe',
        params: { source: 'trades', symbol: subscribedTradesSymbol }
      });
      subscribedTradesSymbol = '';
    }

    if (subscribedBookSymbol !== clean) {
      if (sendJson({ method: 'subscribe', params: { source: 'book', symbol: clean, agg_level: 1 } })) {
        subscribedBookSymbol = clean;
      }
    }
    if (subscribedTradesSymbol !== clean) {
      if (sendJson({ method: 'subscribe', params: { source: 'trades', symbol: clean } })) {
        subscribedTradesSymbol = clean;
      }
    }
  };

  const unsubscribeAccountFeeds = (acct) => {
    const clean = String(acct || '').trim();
    if (!clean || !ws || ws.readyState !== WebSocket.OPEN) return;
    sendJson({ method: 'unsubscribe', params: { source: 'account_positions', account: clean } });
    sendJson({ method: 'unsubscribe', params: { source: 'account_info', account: clean, full: true } });
    sendJson({ method: 'unsubscribe', params: { source: 'account_order_updates', account: clean } });
  };

  const subscribeAccountFeeds = (acct) => {
    const clean = String(acct || '').trim();
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (subscribedAccount && subscribedAccount !== clean) {
      unsubscribeAccountFeeds(subscribedAccount);
      subscribedAccount = '';
    }
    if (!clean || subscribedAccount === clean) return;
    lastPosLi = -1;
    sendJson({ method: 'subscribe', params: { source: 'account_positions', account: clean } });
    sendJson({ method: 'subscribe', params: { source: 'account_info', account: clean, full: true } });
    sendJson({ method: 'subscribe', params: { source: 'account_order_updates', account: clean } });
    subscribedAccount = clean;
  };

  const clearTimers = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const delayMs = Math.min(15_000, 1000 * Math.pow(2, Math.min(4, reconnectAttempt)));
    reconnectAttempt++;
    callbacksRef.onStatus?.('reconnecting');
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delayMs);
  };

  const connect = () => {
    if (closed) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

    clearTimers();
    subscribedBookSymbol = '';
    subscribedTradesSymbol = '';
    subscribedAccount = '';
    callbacksRef.onStatus?.('connecting');

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      if (closed) {
        try {
          ws.close();
        } catch {}
        return;
      }
      reconnectAttempt = 0;
      callbacksRef.onStatus?.('connected');
      sendJson({ method: 'subscribe', params: { source: 'prices' } });
      if (activeSymbol) subscribeSymbolFeeds(activeSymbol);
      if (activeAccount) subscribeAccountFeeds(activeAccount);

      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          sendJson({ method: 'ping' });
        }
      }, KEEPALIVE_INTERVAL_MS);
    };

    ws.onmessage = (ev) => {
      if (closed || typeof ev?.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data);
        const channel = msg?.channel;
        if (!channel || channel === 'pong' || channel === 'subscribe' || channel === 'unsubscribe') {
          return;
        }
        if (channel === 'prices' && Array.isArray(msg.data)) {
          callbacksRef.onPrices?.(msg.data);
          return;
        }
        if (channel === 'book' && msg.data) {
          callbacksRef.onBook?.(msg.data);
          return;
        }
        if (channel === 'trades' && Array.isArray(msg.data)) {
          callbacksRef.onTrades?.(msg.data);
          return;
        }
        if (channel === 'account_positions' && Array.isArray(msg.data)) {
          const msgLi = Number(msg?.li ?? 0);
          if (Number.isFinite(msgLi) && msgLi > 0) {
            if (msgLi < lastPosLi) return;
            lastPosLi = msgLi;
          }
          callbacksRef.onAccountPositions?.(msg.data, msgLi);
          return;
        }
        if (channel === 'account_info' && msg.data) {
          callbacksRef.onAccountInfo?.(msg.data);
          return;
        }
        if (channel === 'account_order_updates' && msg.data) {
          callbacksRef.onAccountOrderUpdate?.(msg.data);
        }
      } catch {
        // Ignore non-JSON or malformed websocket frames
      }
    };

    ws.onclose = () => {
      clearTimers();
      ws = null;
      subscribedBookSymbol = '';
      subscribedTradesSymbol = '';
      subscribedAccount = '';
      if (!closed) {
        scheduleReconnect();
      }
    };

    ws.onerror = () => {
      try {
        ws?.close();
      } catch {}
    };
  };

  const onVisibilityChange = () => {
    if (closed || typeof document === 'undefined') return;
    if (document.hidden) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      try {
        ws?.close();
      } catch {}
      ws = null;
    } else if (!ws) {
      reconnectAttempt = 0;
      connect();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  connect();

  return {
    setMarketSymbol(sym) {
      const clean = String(sym || '').trim();
      if (clean === activeSymbol) return;
      activeSymbol = clean;
      if (ws?.readyState === WebSocket.OPEN) {
        subscribeSymbolFeeds(clean);
      }
    },
    setAccount(addr) {
      const clean = String(addr || '').trim();
      if (clean === activeAccount) return;
      activeAccount = clean;
      lastPosLi = -1;
      if (ws?.readyState === WebSocket.OPEN) {
        subscribeAccountFeeds(clean);
      }
    },
    close() {
      closed = true;
      clearTimers();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      try {
        ws?.close();
      } catch {}
      ws = null;
      callbacksRef.onStatus?.('closed');
    }
  };
}
