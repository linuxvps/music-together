/** WebSocket client with auto-reconnect and typed handlers. */
export class Signal {
  constructor(onOpen, onDown) {
    this.handlers = {};
    this.onOpen = onOpen;
    this.onDown = onDown;
    this.retry = 0;
    this.closed = false;
    this.#connect();
  }

  on(type, fn) { this.handlers[type] = fn; return this; }

  send(msg) {
    if (this.ws?.readyState === 1) { this.ws.send(JSON.stringify(msg)); return true; }
    return false;
  }

  close() { this.closed = true; this.ws?.close(); }

  #connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = (this.ws = new WebSocket(`${proto}://${location.host}/ws`));
    ws.onopen = () => { this.retry = 0; this.onOpen?.(); };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      this.handlers[m.t]?.(m);
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.onDown?.();
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => this.#connect(), delay);
    };
  }
}
