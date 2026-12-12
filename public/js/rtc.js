let iceCache;

export async function iceConfig() {
  if (!iceCache) {
    try {
      const r = await fetch('/api/ice', { cache: 'no-store' });
      iceCache = (await r.json()).iceServers;
    } catch {
      iceCache = [{ urls: ['stun:stun.l.google.com:19302'] }];
    }
  }
  return { iceServers: iceCache };
}

/** WebRTC defaults Opus to voice-quality mono; ask for stereo, high-bitrate music. */
export function tuneSdp(sdp) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i);
  if (!m) return sdp;
  const pt = m[1];
  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`), (_, p) => {
    const kept = p.split(';').filter((kv) => kv && !/^(stereo|sprop-stereo|maxaveragebitrate|usedtx|cbr)=/.test(kv.trim()));
    return `a=fmtp:${pt} ${[...kept, 'stereo=1', 'sprop-stereo=1', 'maxaveragebitrate=256000', 'usedtx=0'].join(';')}`;
  });
}

/** Reports peer connection state (and, once connected, p2p vs relay) to the server log. */
export function reportState(pc, send, who) {
  const report = async () => {
    let s = `${who} ${pc.connectionState} ice=${pc.iceConnectionState}`;
    if (pc.connectionState === 'connected') {
      try {
        const stats = await pc.getStats();
        stats.forEach((x) => {
          if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded') {
            const loc = stats.get(x.localCandidateId), rem = stats.get(x.remoteCandidateId);
            s += ` path=${loc?.candidateType}/${rem?.candidateType}`;
          }
        });
      } catch { /* stats unavailable */ }
    }
    send({ t: 'diag', s });
  };
  pc.addEventListener('connectionstatechange', report);
}

/**
 * Serialises async operations on one peer connection, so ICE candidates that
 * arrive while setRemoteDescription is pending don't throw.
 */
export function serial() {
  let chain = Promise.resolve();
  return (fn) => (chain = chain.then(fn).catch((e) => console.warn('rtc', e)));
}
