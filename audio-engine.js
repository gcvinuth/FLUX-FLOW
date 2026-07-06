/* ===================================================================
   FLUX FLOW — audio-engine.js
   Encapsulated audio playback, Web Audio API, visualizer, MediaSession
   =================================================================== */

class AudioEngine {
  constructor() {
    // HTML5 Audio
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.crossOrigin = 'anonymous';

    // Web Audio API
    this.audioCtx = null;
    this.analyser = null;
    this.srcNode = null;
    this.gainNode = null;
    this.freqData = null;
    this.timeData = null;

    // State
    this.isPlaying = false;
    this.volume = 1;
    this.shuffleOn = false;
    this.repeatMode = 'off'; // off | one | all
    this.seekDragging = false;

    // Tracks
    this.tracks = [];
    this.currentIdx = -1;
    this.queue = [];
    this.shuffledOrder = [];
    this.playHistory = [];

    // Visualizer
    this._vizRAF = null;
    this._vizCallbacks = [];

    // Callbacks (set by app.js)
    this.onTrackChange = null;
    this.onPlayStateChange = null;
    this.onTimeUpdate = null;
    this.onTrackEnd = null;
    this.onQueueChange = null;

    // Bind audio events
    this.audio.addEventListener('timeupdate', () => this._handleTimeUpdate());
    this.audio.addEventListener('ended', () => this._handleEnded());
    this.audio.addEventListener('loadedmetadata', () => {
      if (this.onTimeUpdate) {
        this.onTimeUpdate(0, this.audio.duration || 0);
      }
    });
  }

  // ── Init Web Audio ──
  _ensureAudioCtx() {
    if (this.audioCtx) return;
    this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.8;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.frequencyBinCount);

    this.gainNode = this.audioCtx.createGain();
    this.gainNode.gain.value = this.volume;

    this.srcNode = this.audioCtx.createMediaElementSource(this.audio);
    this.srcNode.connect(this.analyser);
    this.analyser.connect(this.gainNode);
    this.gainNode.connect(this.audioCtx.destination);
  }

  // ── Load tracks ──
  setTracks(tracks) {
    this.tracks = tracks;
    this._buildShuffledOrder();
    if (this.onQueueChange) this.onQueueChange();
  }

  // ── Playback ──
  playIndex(idx) {
    if (idx < 0 || idx >= this.tracks.length) return;
    this._ensureAudioCtx();
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();

    // Add to history
    if (this.currentIdx >= 0) {
      this.playHistory.push(this.currentIdx);
      if (this.playHistory.length > 50) this.playHistory.shift();
    }

    this.currentIdx = idx;
    const track = this.tracks[idx];

    // Create blob URL
    if (this._currentURL) URL.revokeObjectURL(this._currentURL);
    this._currentURL = URL.createObjectURL(track.blob);
    this.audio.src = this._currentURL;

    this.audio.play().then(() => {
      this.isPlaying = true;
      if (this.onPlayStateChange) this.onPlayStateChange(true);
      if (this.onTrackChange) this.onTrackChange(track, idx);
      this._updateMediaSession(track);
      this._startVisualizer();
    }).catch(() => {
      // Autoplay blocked
      this.isPlaying = false;
      if (this.onTrackChange) this.onTrackChange(track, idx);
    });
  }

  togglePlay() {
    if (this.currentIdx === -1 && this.tracks.length > 0) {
      this.playIndex(0);
      return;
    }
    if (this.currentIdx === -1) return;

    this._ensureAudioCtx();
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();

    if (this.isPlaying) {
      this.audio.pause();
      this.isPlaying = false;
    } else {
      this.audio.play().catch(() => {});
      this.isPlaying = true;
    }

    if (this.onPlayStateChange) this.onPlayStateChange(this.isPlaying);
    this._updateMediaSessionState();
  }

  playNext() {
    if (this.tracks.length === 0) return;

    // Check queue first
    if (this.queue.length > 0) {
      const nextIdx = this.queue.shift();
      if (this.onQueueChange) this.onQueueChange();
      this.playIndex(nextIdx);
      return;
    }

    let nextIdx;
    if (this.shuffleOn) {
      const currentShufflePos = this.shuffledOrder.indexOf(this.currentIdx);
      const nextShufflePos = (currentShufflePos + 1) % this.shuffledOrder.length;
      nextIdx = this.shuffledOrder[nextShufflePos];
    } else {
      nextIdx = (this.currentIdx + 1) % this.tracks.length;
    }

    this.playIndex(nextIdx);
  }

  playPrev() {
    if (this.tracks.length === 0) return;

    // If more than 3 seconds in, restart current track
    if (this.audio.currentTime > 3) {
      this.audio.currentTime = 0;
      return;
    }

    // Try history first
    if (this.playHistory.length > 0) {
      const prevIdx = this.playHistory.pop();
      this.playIndex(prevIdx);
      return;
    }

    let prevIdx;
    if (this.shuffleOn) {
      const currentShufflePos = this.shuffledOrder.indexOf(this.currentIdx);
      const prevShufflePos = (currentShufflePos - 1 + this.shuffledOrder.length) % this.shuffledOrder.length;
      prevIdx = this.shuffledOrder[prevShufflePos];
    } else {
      prevIdx = (this.currentIdx - 1 + this.tracks.length) % this.tracks.length;
    }

    this.playIndex(prevIdx);
  }

  seekTo(fraction) {
    if (!this.audio.duration) return;
    this.audio.currentTime = fraction * this.audio.duration;
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    this.audio.volume = this.volume;
    if (this.gainNode) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.audioCtx.currentTime, 0.02);
    }
  }

  // ── Shuffle ──
  toggleShuffle() {
    this.shuffleOn = !this.shuffleOn;
    if (this.shuffleOn) this._buildShuffledOrder();
    return this.shuffleOn;
  }

  _buildShuffledOrder() {
    this.shuffledOrder = this.tracks.map((_, i) => i);
    // Fisher-Yates shuffle
    for (let i = this.shuffledOrder.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.shuffledOrder[i], this.shuffledOrder[j]] = [this.shuffledOrder[j], this.shuffledOrder[i]];
    }
    // Move current track to front
    if (this.currentIdx >= 0) {
      const pos = this.shuffledOrder.indexOf(this.currentIdx);
      if (pos > 0) {
        this.shuffledOrder.splice(pos, 1);
        this.shuffledOrder.unshift(this.currentIdx);
      }
    }
  }

  // ── Repeat ──
  cycleRepeat() {
    const modes = ['off', 'all', 'one'];
    const idx = modes.indexOf(this.repeatMode);
    this.repeatMode = modes[(idx + 1) % modes.length];
    return this.repeatMode;
  }

  // ── Queue management ──
  addToQueue(trackIdx) {
    this.queue.push(trackIdx);
    if (this.onQueueChange) this.onQueueChange();
  }

  removeFromQueue(queuePos) {
    this.queue.splice(queuePos, 1);
    if (this.onQueueChange) this.onQueueChange();
  }

  clearQueue() {
    this.queue = [];
    if (this.onQueueChange) this.onQueueChange();
  }

  getQueueTracks() {
    return this.queue.map(idx => ({ ...this.tracks[idx], _idx: idx }));
  }

  getUpNext() {
    if (this.queue.length > 0) {
      return this.tracks[this.queue[0]] || null;
    }
    if (this.tracks.length === 0) return null;

    let nextIdx;
    if (this.shuffleOn) {
      const pos = this.shuffledOrder.indexOf(this.currentIdx);
      nextIdx = this.shuffledOrder[(pos + 1) % this.shuffledOrder.length];
    } else {
      nextIdx = (this.currentIdx + 1) % this.tracks.length;
    }
    return this.tracks[nextIdx] || null;
  }

  // ── Visualizer ──
  onVisualizerFrame(callback) {
    this._vizCallbacks.push(callback);
  }

  getFrequencyData() {
    if (!this.analyser) return null;
    this.analyser.getByteFrequencyData(this.freqData);
    return this.freqData;
  }

  getTimeData() {
    if (!this.analyser) return null;
    this.analyser.getByteTimeDomainData(this.timeData);
    return this.timeData;
  }

  _startVisualizer() {
    if (this._vizRAF) cancelAnimationFrame(this._vizRAF);
    const loop = () => {
      this._vizRAF = requestAnimationFrame(loop);
      if (!this.analyser) return;
      this.analyser.getByteFrequencyData(this.freqData);
      this.analyser.getByteTimeDomainData(this.timeData);
      for (const cb of this._vizCallbacks) cb(this.freqData, this.timeData);
    };
    loop();
  }

  // ── Internal event handlers ──
  _handleTimeUpdate() {
    if (this.seekDragging) return;
    const cur = this.audio.currentTime || 0;
    const dur = this.audio.duration || 0;
    if (this.onTimeUpdate) this.onTimeUpdate(cur, dur);
  }

  _handleEnded() {
    if (this.repeatMode === 'one') {
      this.audio.currentTime = 0;
      this.audio.play().catch(() => {});
      return;
    }

    if (this.repeatMode === 'off' && this.queue.length === 0) {
      const isLast = this.shuffleOn
        ? this.shuffledOrder.indexOf(this.currentIdx) === this.shuffledOrder.length - 1
        : this.currentIdx === this.tracks.length - 1;
      if (isLast) {
        this.isPlaying = false;
        if (this.onPlayStateChange) this.onPlayStateChange(false);
        return;
      }
    }

    this.playNext();
  }

  // ── Media Session ──
  _updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: 'FLUX FLOW'
    });
    navigator.mediaSession.setActionHandler('play', () => this.togglePlay());
    navigator.mediaSession.setActionHandler('pause', () => this.togglePlay());
    navigator.mediaSession.setActionHandler('previoustrack', () => this.playPrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => this.playNext());
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime != null) this.audio.currentTime = details.seekTime;
    });
    this._updateMediaSessionState();
  }

  _updateMediaSessionState() {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = this.isPlaying ? 'playing' : 'paused';
    }
  }

  // ── Getters ──
  getCurrentTrack() {
    if (this.currentIdx < 0 || this.currentIdx >= this.tracks.length) return null;
    return this.tracks[this.currentIdx];
  }

  getCurrentTime() { return this.audio.currentTime || 0; }
  getDuration() { return this.audio.duration || 0; }
}

// Export globally
window.AudioEngine = AudioEngine;
