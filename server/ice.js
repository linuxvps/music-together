import { createHmac } from 'node:crypto';

const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

/**
 * ICE servers for the browser. TURN uses coturn `use-auth-secret`
 * time-limited credentials so the secret never leaves the server.
 */
export function iceServers({
  stun = list(process.env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478'),
  turn = list(process.env.TURN_URLS),
  secret = process.env.TURN_SECRET || '',
  now = Date.now(),
  ttlSec = 12 * 3600,
} = {}) {
  const servers = stun.length ? [{ urls: stun }] : [];
  if (turn.length && secret) {
    const username = `${Math.floor(now / 1000) + ttlSec}:baham`;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    servers.push({ urls: turn, username, credential });
  }
  return servers;
}
