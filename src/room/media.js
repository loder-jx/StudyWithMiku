import { normalizeVideoSettings, captureConstraints } from './videoSettings.js'
export const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }]
export function iceFor(kind, servers) {
  // Video must never acquire a relay candidate, even when credential API changes.
  if (kind === 'audio') return servers
  return servers.flatMap(server => {
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter(url => /^stuns?:/.test(url))
    return urls.length ? [{ urls }] : []
  })
}
export function videoPolicy(level, degraded = 0, width = 1920, options = {}) {
  const settings = normalizeVideoSettings(options)
  const ceiling = captureConstraints(settings)
  if (level === 'off' || degraded >= 3) return { active: false, maxBitrate: 150000, maxFramerate: 10, scaleResolutionDownBy: Math.max(1, width / 640) }
  const high = level === 'high' && degraded === 0
  const targetWidth = Math.min(ceiling.width.max, high ? 1920 : 640)
  const highBitrate = targetWidth <= 640 ? 400000 : targetWidth <= 854 ? 650000 : targetWidth <= 1280 ? 1500000 : 2500000
  return { active: true, maxBitrate: high ? highBitrate : degraded ? 150000 : 250000, maxFramerate: Math.min(settings.fps, high ? 30 : degraded ? 10 : 15), scaleResolutionDownBy: Math.max(1, width / targetWidth) }
}

export class MediaRoom {
  constructor({ id, send, onStreams, onStatus, onLocal, onError }) {
    Object.assign(this, { id, send, onStreams, onStatus, onLocal, onError })
    this.peers = new Map(); this.tracks = {}; this.servers = STUN; this.audioOnly = false; this.focus = null
    this.videoSettings = normalizeVideoSettings()
    this.timer = setInterval(() => void this.stats(), 5000)
  }
  setIce(servers) {
    this.servers = servers
    for (const peer of this.peers.values()) {
      peer.audio.pc.setConfiguration({ iceServers: iceFor('audio', servers) })
      peer.audio.pc.restartIce()
    }
  }
  add(id) {
    if (id === this.id || this.peers.has(id)) return
    const peer = { id, streams: { audio: new MediaStream(), video: new MediaStream() }, requested: 'low', degrade: 0, bad: 0 }
    this.peers.set(id, peer)
    for (const kind of ['audio', 'video']) {
      const pc = new RTCPeerConnection({ iceServers: iceFor(kind, this.servers) })
      const channel = peer[kind] = { pc, makingOffer: false, ignoreOffer: false, settingAnswer: false, candidates: [], queue: Promise.resolve() }
      // Only the initial offerer creates the m-line. The answerer adopts the
      // incoming transceiver, avoiding duplicate sendonly/recvonly m-lines.
      if (this.id < id) {
        channel.transceiver = pc.addTransceiver(kind, { direction: kind === 'video' && this.audioOnly ? 'inactive' : 'sendrecv' })
        if (this.tracks[kind] && !(kind === 'video' && this.audioOnly)) void channel.transceiver.sender.replaceTrack(this.tracks[kind]).catch(this.onError)
      }
      pc.onicecandidate = ({ candidate }) => { if (candidate) this.send({ type: 'signal', to: id, kind, candidate: candidate.toJSON() }) }
      pc.ontrack = ({ track }) => {
        for (const old of peer.streams[kind].getTracks()) peer.streams[kind].removeTrack(old)
        peer.streams[kind].addTrack(track)
        this.onStreams(id, peer.streams)
      }
      pc.onnegotiationneeded = async () => {
        try {
          channel.makingOffer = true
          await pc.setLocalDescription()
          this.send({ type: 'signal', to: id, kind, description: pc.localDescription.toJSON() })
        } catch (e) { if (!this.closed) this.onError(e) }
        finally { channel.makingOffer = false }
      }
      pc.onconnectionstatechange = () => {
        this.onStatus(id, { [kind]: pc.connectionState })
        if (pc.connectionState === 'failed') pc.restartIce()
        if (pc.connectionState === 'connected') void this.applyPolicy(peer).catch(this.onError)
      }
    }
    this.requestQuality(id)
  }
  async signal(data) {
    const channel = this.peers.get(data.from)?.[data.kind]
    if (!channel) return
    channel.queue = channel.queue.then(async () => {
      const pc = channel.pc
      if (pc.signalingState === 'closed') return
      if (data.description) {
        const ready = !channel.makingOffer && (pc.signalingState === 'stable' || channel.settingAnswer)
        const collision = data.description.type === 'offer' && !ready
        channel.ignoreOffer = this.id < data.from && collision
        if (channel.ignoreOffer) return
        channel.settingAnswer = data.description.type === 'answer'
        try { await pc.setRemoteDescription(data.description) } finally { channel.settingAnswer = false }
        if (!channel.transceiver) {
          channel.transceiver = pc.getTransceivers()[0]
          channel.transceiver.direction = data.kind === 'video' && this.audioOnly ? 'inactive' : 'sendrecv'
          const track = data.kind === 'video' && (this.audioOnly || this.peers.get(data.from)?.requested === 'off') ? null : this.tracks[data.kind] || null
          await channel.transceiver.sender.replaceTrack(track)
        }
        for (const candidate of channel.candidates.splice(0)) await pc.addIceCandidate(candidate)
        if (data.description.type === 'offer') {
          await pc.setLocalDescription()
          this.send({ type: 'signal', to: data.from, kind: data.kind, description: pc.localDescription.toJSON() })
        }
        await this.applyPolicy(this.peers.get(data.from))
      } else if (data.candidate && !channel.ignoreOffer) {
        if (pc.remoteDescription) await pc.addIceCandidate(data.candidate)
        else channel.candidates.push(data.candidate)
      }
    }).catch(e => { if (!this.closed) this.onError(e) })
    return channel.queue
  }
  async setTrack(kind, track) {
    this.tracks[kind]?.stop(); this.tracks[kind] = track
    for (const peer of this.peers.values()) {
      if (peer[kind].transceiver) await peer[kind].transceiver.sender.replaceTrack(kind === 'video' && (this.audioOnly || peer.requested === 'off') ? null : track)
      await this.applyPolicy(peer)
    }
    this.onLocal(new MediaStream(Object.values(this.tracks).filter(Boolean)))
  }
  async quality(from, level) {
    const peer = this.peers.get(from)
    if (!peer) return
    peer.requested = level
    if (level !== 'high' && this.hd === from) this.hd = [...this.peers.values()].find(p => p.id !== from && p.requested === 'high')?.id || null
    if (level === 'high' && !this.hd) this.hd = from
    for (const other of this.peers.values()) await this.applyPolicy(other)
  }
  async setVideoSettings(settings) {
    this.videoSettings = normalizeVideoSettings(settings)
    for (const peer of this.peers.values()) { peer.degrade = 0; peer.bad = 0; await this.applyPolicy(peer) }
  }
  async applyPolicy(peer) {
    if (!peer || this.closed) return
    // Serialize parameter writes with track changes to avoid InvalidModificationError.
    peer.policyQueue = (peer.policyQueue || Promise.resolve()).catch(() => {}).then(async () => {
      for (const kind of ['audio', 'video']) {
        const sender = peer[kind].transceiver?.sender
        if (!sender) continue
        if (peer[kind].pc.signalingState === 'closed') continue
        if (kind === 'video') {
          const enabled = !this.audioOnly && peer.requested !== 'off' && peer.degrade < 3
          const track = enabled ? this.tracks.video || null : null
          if (sender.track !== track) await sender.replaceTrack(track)
        }
        const parameters = sender.getParameters()
        if (!parameters.encodings?.length) continue // apply again once negotiation completes
        if (kind === 'audio') Object.assign(parameters.encodings[0], { maxBitrate: 32000 })
        else {
          const level = this.audioOnly ? 'off' : peer.requested === 'high' && this.hd === peer.id ? 'high' : peer.requested === 'off' ? 'off' : 'low'
          Object.assign(parameters.encodings[0], videoPolicy(level, peer.degrade, this.tracks.video?.getSettings().width || 1920, this.videoSettings))
          parameters.degradationPreference = level === 'high' && peer.degrade === 0 ? 'maintain-resolution' : 'balanced'
        }
        try { await sender.setParameters(parameters) }
        catch {
          if (kind === 'video' && this.tracks.video) {
            // Conservative shared-track fallback when Safari cannot enforce per-sender encoding limits.
            const limits = captureConstraints(this.videoSettings)
            await this.tracks.video.applyConstraints({ width: { ideal: Math.min(limits.width.max, 640), max: Math.min(limits.width.max, 640) }, height: { ideal: Math.min(limits.height.max, 360), max: Math.min(limits.height.max, 360) }, frameRate: { max: Math.min(this.videoSettings.fps, 15) } }).catch(() => {})
            this.onStatus(peer.id, { quality: '兼容模式：低清' })
          }
        }
      }
    })
    return peer.policyQueue
  }
  requestQuality(id) { this.send({ type: 'quality', to: id, level: this.audioOnly ? 'off' : this.focus === id ? 'high' : 'low' }) }
  setFocus(id) { this.focus = id; for (const key of this.peers.keys()) this.requestQuality(key) }
  async setAudioOnly(value) {
    this.audioOnly = value
    if (value) await this.setTrack('video', null)
    for (const peer of this.peers.values()) {
      // Disable receiving at SDP level as well as requesting the remote sender to detach.
      if (peer.video.transceiver) peer.video.transceiver.direction = value ? 'inactive' : 'sendrecv'
      this.requestQuality(peer.id)
      await this.applyPolicy(peer)
    }
  }
  async stats() {
    if (this.closed || this.readingStats) return
    this.readingStats = true
    try {
      let total = 0
      for (const peer of this.peers.values()) for (const kind of ['audio', 'video']) {
        const reports = await peer[kind].pc.getStats()
        let bad = false
        reports.forEach(report => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated) {
            const local = reports.get(report.localCandidateId), remote = reports.get(report.remoteCandidateId)
            this.onStatus(peer.id, { [kind + 'Route']: local?.candidateType === 'relay' || remote?.candidateType === 'relay' ? '中继' : '直连' })
            if (kind === 'video' && (report.currentRoundTripTime > 0.5 || (report.availableOutgoingBitrate && report.availableOutgoingBitrate < 400000))) bad = true
          }
          if (kind === 'video' && report.type === 'remote-inbound-rtp' && report.fractionLost > 0.08) bad = true
          if (kind === 'video' && report.type === 'outbound-rtp' && !report.isRemote) {
            const previous = peer.previous
            if (previous && report.timestamp > previous.timestamp) total += Math.max(0, (report.bytesSent - previous.bytesSent) * 8000 / (report.timestamp - previous.timestamp))
            peer.previous = { bytesSent: report.bytesSent, timestamp: report.timestamp }
            // A deliberate encoding cap can itself report "bandwidth". Only
            // transport RTT/loss/available bitrate should trigger network downgrades.
            if (report.qualityLimitationReason === 'cpu') bad = true
          }
          if (kind === 'video' && report.type === 'inbound-rtp' && report.frameWidth) this.onStatus(peer.id, { quality: `${report.frameWidth}×${report.frameHeight} · ${Math.round(report.framesPerSecond || 0)}fps` })
        })
        if (kind === 'video') {
          peer.bad = bad ? peer.bad + 1 : Math.max(0, peer.bad - 1)
          if (peer.bad >= 3) { peer.degrade = Math.min(3, peer.degrade + 1); peer.bad = 0; await this.applyPolicy(peer) }
        }
      }
      if (total > 4000000) for (const peer of this.peers.values()) { peer.degrade = Math.min(3, peer.degrade + 1); await this.applyPolicy(peer) }
    } catch (e) { if (!this.closed) this.onError(e) }
    finally { this.readingStats = false }
  }
  recover() {
    for (const peer of this.peers.values()) {
      peer.degrade = 0
      for (const kind of ['audio', 'video']) if (peer[kind].pc.connectionState !== 'connected') peer[kind].pc.restartIce()
      this.requestQuality(peer.id); void this.applyPolicy(peer).catch(this.onError)
    }
  }
  remove(id) {
    const peer = this.peers.get(id)
    if (!peer) return
    for (const kind of ['audio', 'video']) peer[kind].pc.close()
    this.peers.delete(id)
    if (this.hd === id) { this.hd = null; const next = [...this.peers.values()].find(p => p.requested === 'high'); if (next) void this.quality(next.id, 'high').catch(this.onError) }
  }
  close() { this.closed = true; clearInterval(this.timer); for (const id of this.peers.keys()) this.remove(id); for (const track of Object.values(this.tracks)) track?.stop() }
}
