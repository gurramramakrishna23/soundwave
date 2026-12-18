/* ==========================================================================
   SOUNDWAVE — Full-Stack Synchronized Silent Disco Client
   - Real Socket.io NTP clock synchronization (time:ping / time:pong)
   - Synchronized HTMLAudio + Web Audio AnalyserNode + elastic drift correction
   - Live multi-room presence, persisted room chat, and reactions
   - Authenticated DJ booth controls + signed webhook DJ tipping
   ========================================================================== */

(() => {
  'use strict';

  const state = {
    rooms: [],
    activeRoomId: '',
    messagesByRoom: {},
    presence: { counts: {}, dots: [], totalOnline: 0 },
    user: null,
    audioUnlocked: false,
    localStopped: false,
    isMuted: false,
    volume: 0.72,
    selectedTipAmount: 5,
    rttMs: 0,
    offsetMs: 0,
    driftMs: 0,
    playbackRate: 1.0,
    shockwaves: [],
    authMode: 'guest',
    trackModalMode: 'file',
    blobUploadEnabled: false,
    detectedDurationSec: 180,
    currentAudioUrl: '',
    socketConnected: false,
    eqPreset: 'studio',
    mobileView: 'stage',
    activeBoothTab: 'chat',
    tipsByRoom: {},
    localPreviewByRoom: {},
    lastFollowFetch: { djName: '', atMs: 0 },
    lastAdvanceCheck: { key: '', atMs: 0 },
    smoothedBins: new Float32Array(68),
    livePollInFlight: false,
  };

  const el = {
    html: document.documentElement,
    roomAudio: document.getElementById('roomAudio'),
    entryGate: document.getElementById('entryGate'),
    enterDiscoBtn: document.getElementById('enterDiscoBtn'),
    enterMutedBtn: document.getElementById('enterMutedBtn'),
    totalListenersCount: document.getElementById('totalListenersCount'),
    syncPillBtn: document.getElementById('syncPillBtn'),
    syncPulseDot: document.getElementById('syncPulseDot'),
    syncPillLabel: document.getElementById('syncPillLabel'),
    syncStatusBadge: document.getElementById('syncStatusBadge'),
    syncPopover: document.getElementById('syncPopover'),
    rttReadout: document.getElementById('rttReadout'),
    driftReadout: document.getElementById('driftReadout'),
    popOffset: document.getElementById('popOffset'),
    popRtt: document.getElementById('popRtt'),
    popDriftMode: document.getElementById('popDriftMode'),
    popMasterClock: document.getElementById('popMasterClock'),
    muteToggleBtn: document.getElementById('muteToggleBtn'),
    iconUnmuted: document.getElementById('iconUnmuted'),
    iconMuted: document.getElementById('iconMuted'),
    masterVolume: document.getElementById('masterVolume'),
    openUploadTopBtn: document.getElementById('openUploadTopBtn'),
    openTipModalTopBtn: document.getElementById('openTipModalTopBtn'),
    userAuthBtn: document.getElementById('userAuthBtn'),
    userHandleLabel: document.getElementById('userHandleLabel'),
    channelList: document.getElementById('channelList'),
    crowdDots: document.getElementById('crowdDots'),
    crowdChannelBadge: document.getElementById('crowdChannelBadge'),
    crowdCaption: document.getElementById('crowdCaption'),
    stageChannelCode: document.getElementById('stageChannelCode'),
    stageRoomName: document.getElementById('stageRoomName'),
    stageListeners: document.getElementById('stageListeners'),
    stageBpm: document.getElementById('stageBpm'),
    tipToastOverlay: document.getElementById('tipToastOverlay'),
    tipToastTitle: document.getElementById('tipToastTitle'),
    tipToastMsg: document.getElementById('tipToastMsg'),
    exploreRoomsHeroBtn: document.getElementById('exploreRoomsHeroBtn'),
    heroHostRoomBtn: document.getElementById('heroHostRoomBtn'),
    heroInviteBanner: document.getElementById('heroInviteBanner'),
    refreshRoomsBtn: document.getElementById('refreshRoomsBtn'),
    roomShowcaseGrid: document.getElementById('roomShowcaseGrid'),
    syncTheaterRoomLabel: document.getElementById('syncTheaterRoomLabel'),
    syncSectionBurstBtn: document.getElementById('syncSectionBurstBtn'),
    syncElapsedTime: document.getElementById('syncElapsedTime'),
    syncTotalTime: document.getElementById('syncTotalTime'),
    syncTimelineFill: document.getElementById('syncTimelineFill'),
    syncPlayhead: document.getElementById('syncPlayhead'),
    syncRoomListenerCount: document.getElementById('syncRoomListenerCount'),
    syncMetricRtt: document.getElementById('syncMetricRtt'),
    syncMetricOffset: document.getElementById('syncMetricOffset'),
    syncMetricDrift: document.getElementById('syncMetricDrift'),
    syncMetricMode: document.getElementById('syncMetricMode'),
    studioSection: document.getElementById('studioSection'),
    turntableStage: document.getElementById('turntableStage'),
    spectrumCanvas: document.getElementById('spectrumCanvas'),
    vinylHousing: document.getElementById('vinylHousing'),
    vinylCenterArt: document.getElementById('vinylCenterArt'),
    progressArc: document.getElementById('progressArc'),
    reactionLayer: document.getElementById('reactionLayer'),
    trackTitle: document.getElementById('trackTitle'),
    trackArtist: document.getElementById('trackArtist'),
    trackEyebrow: document.getElementById('trackEyebrow'),
    stageDjName: document.getElementById('stageDjName'),
    elapsedTime: document.getElementById('elapsedTime'),
    totalTime: document.getElementById('totalTime'),
    timelineTrack: document.getElementById('timelineTrack'),
    timelineFill: document.getElementById('timelineFill'),
    upNextTrack: document.getElementById('upNextTrack'),
    syncFooterStatus: document.getElementById('syncFooterStatus'),
    localStopPlayBtn: document.getElementById('localStopPlayBtn'),
    resyncNowBtn: document.getElementById('resyncNowBtn'),
    djControlsBar: document.getElementById('djControlsBar'),
    djPrevBtn: document.getElementById('djPrevBtn'),
    djPlayPauseBtn: document.getElementById('djPlayPauseBtn'),
    djStopBtn: document.getElementById('djStopBtn'),
    djNextBtn: document.getElementById('djNextBtn'),
    openUploadConsoleBtn: document.getElementById('openUploadConsoleBtn'),
    studioHostRoomBtn: document.getElementById('studioHostRoomBtn'),
    deleteActiveRoomBtn: document.getElementById('deleteActiveRoomBtn'),
    shareRoomBtn: document.getElementById('shareRoomBtn'),
    shareRoomLabel: document.getElementById('shareRoomLabel'),
    shareQrBtn: document.getElementById('shareQrBtn'),
    openCreateRoomRailBtn: document.getElementById('openCreateRoomRailBtn'),
    djAvatar: document.getElementById('djAvatar'),
    boothDjName: document.getElementById('boothDjName'),
    boothDjBio: document.getElementById('boothDjBio'),
    roomTipTotal: document.getElementById('roomTipTotal'),
    roomTipBarFill: document.getElementById('roomTipBarFill'),
    tabChatBtn: document.getElementById('tabChatBtn'),
    tabPeopleBtn: document.getElementById('tabPeopleBtn'),
    peopleCountBadge: document.getElementById('peopleCountBadge'),
    tabQueueBtn: document.getElementById('tabQueueBtn'),
    queueCountBadge: document.getElementById('queueCountBadge'),
    tabTipBtn: document.getElementById('tabTipBtn'),
    chatUnreadDot: document.getElementById('chatUnreadDot'),
    panelChat: document.getElementById('panelChat'),
    panelPeople: document.getElementById('panelPeople'),
    participantList: document.getElementById('participantList'),
    moderationHint: document.getElementById('moderationHint'),
    panelQueue: document.getElementById('panelQueue'),
    panelTip: document.getElementById('panelTip'),
    followDjBtn: document.getElementById('followDjBtn'),
    djFollowerCount: document.getElementById('djFollowerCount'),
    queueList: document.getElementById('queueList'),
    openUploadQueueBtn: document.getElementById('openUploadQueueBtn'),
    chatMessages: document.getElementById('chatMessages'),
    chatForm: document.getElementById('chatForm'),
    chatInput: document.getElementById('chatInput'),
    tipPanelDjName: document.getElementById('tipPanelDjName'),
    customTipInput: document.getElementById('customTipInput'),
    tipShoutoutInput: document.getElementById('tipShoutoutInput'),
    sendTipBtn: document.getElementById('sendTipBtn'),
    sendTipBtnText: document.getElementById('sendTipBtnText'),
    tipStatusLog: document.getElementById('tipStatusLog'),
    tipLeaderboard: document.getElementById('tipLeaderboard'),
    recentTipsList: document.getElementById('recentTipsList'),
    createRoomModal: document.getElementById('createRoomModal'),
    closeCreateRoomBtn: document.getElementById('closeCreateRoomBtn'),
    createRoomForm: document.getElementById('createRoomForm'),
    newRoomName: document.getElementById('newRoomName'),
    newRoomGenre: document.getElementById('newRoomGenre'),
    newRoomTheme: document.getElementById('newRoomTheme'),
    newRoomDjName: document.getElementById('newRoomDjName'),
    newRoomBio: document.getElementById('newRoomBio'),
    openQrAfterCreate: document.getElementById('openQrAfterCreate'),
    createRoomError: document.getElementById('createRoomError'),
    createRoomSubmitBtn: document.getElementById('createRoomSubmitBtn'),
    qrShareModal: document.getElementById('qrShareModal'),
    closeQrModalBtn: document.getElementById('closeQrModalBtn'),
    qrModalRoomTitle: document.getElementById('qrModalRoomTitle'),
    qrModalMeta: document.getElementById('qrModalMeta'),
    qrShareCanvas: document.getElementById('qrShareCanvas'),
    qrPreviewImg: document.getElementById('qrPreviewImg'),
    qrShareUrlInput: document.getElementById('qrShareUrlInput'),
    qrCopyLinkBtn: document.getElementById('qrCopyLinkBtn'),
    qrNativeShareBtn: document.getElementById('qrNativeShareBtn'),
    qrWhatsappBtn: document.getElementById('qrWhatsappBtn'),
    qrCopyImageBtn: document.getElementById('qrCopyImageBtn'),
    qrDownloadBtn: document.getElementById('qrDownloadBtn'),
    qrShareStatus: document.getElementById('qrShareStatus'),
    stickyPlayerBar: document.getElementById('stickyPlayerBar'),
    stickyJumpStudioBtn: document.getElementById('stickyJumpStudioBtn'),
    stickyRoomDot: document.getElementById('stickyRoomDot'),
    stickyTrackTitle: document.getElementById('stickyTrackTitle'),
    stickyTrackSub: document.getElementById('stickyTrackSub'),
    stickyStopPlayBtn: document.getElementById('stickyStopPlayBtn'),
    mobileMiniBar: document.getElementById('mobileMiniBar'),
    mobileMiniJumpBtn: document.getElementById('mobileMiniJumpBtn'),
    miniTrackTitle: document.getElementById('miniTrackTitle'),
    miniTrackSub: document.getElementById('miniTrackSub'),
    miniStopPlayBtn: document.getElementById('miniStopPlayBtn'),
    mobileNavBar: document.getElementById('mobileNavBar'),
    authModal: document.getElementById('authModal'),
    closeAuthModalBtn: document.getElementById('closeAuthModalBtn'),
    profileForm: document.getElementById('profileForm'),
    profileHandleInput: document.getElementById('profileHandleInput'),
    profileSaveBtn: document.getElementById('profileSaveBtn'),
    randomHandleBtn: document.getElementById('randomHandleBtn'),
    profileMsg: document.getElementById('profileMsg'),
    trackModal: document.getElementById('trackModal'),
    closeTrackModalBtn: document.getElementById('closeTrackModalBtn'),
    trackTabFile: document.getElementById('trackTabFile'),
    trackTabUrl: document.getElementById('trackTabUrl'),
    trackFileField: document.getElementById('trackFileField'),
    trackUrlField: document.getElementById('trackUrlField'),
    trackForm: document.getElementById('trackForm'),
    newTrackTitle: document.getElementById('newTrackTitle'),
    newTrackArtist: document.getElementById('newTrackArtist'),
    newTrackBpm: document.getElementById('newTrackBpm'),
    newTrackFile: document.getElementById('newTrackFile'),
    newTrackUrl: document.getElementById('newTrackUrl'),
    trackMetaBadge: document.getElementById('trackMetaBadge'),
    trackErrorMsg: document.getElementById('trackErrorMsg'),
    uploadTrackSubmitBtn: document.getElementById('uploadTrackSubmitBtn'),
  };

  let socket = null;

  function getActiveRoom() {
    return state.rooms.find((r) => r.id === state.activeRoomId) || state.rooms[0] || null;
  }

  function isDjOrAdmin() {
    return Boolean(state.user);
  }

  function canDeleteRoom(room) {
    if (!state.user || !room) return false;
    if (state.user.role === 'admin') return true;
    return !room.ownerUserId || room.ownerUserId === state.user.id;
  }

  function canManageRoom(room) {
    if (!state.user || !room) return false;
    if (state.user.role === 'admin') return true;
    return !room.ownerUserId || room.ownerUserId === state.user.id;
  }

  function openCreateRoomModal() {
    el.createRoomError.hidden = true;
    if (el.newRoomDjName && !el.newRoomDjName.value && state.user?.handle) {
      el.newRoomDjName.value = state.user.handle;
    }
    el.createRoomModal.hidden = false;
  }

  function safeColorHex(raw, fallback = '#C7FF45') {
    const val = String(raw || '').trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(val) ? val : fallback;
  }

  function safeSvgId(raw) {
    return String(raw || 'sw').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  function getCurrentTrack(room) {
    if (!room || !room.tracks || !room.tracks.length) return null;
    const preview = state.localPreviewByRoom[room.id];
    if (preview && room.tracks.some((t) => t.id === preview.track.id)) {
      return room.tracks.find((t) => t.id === preview.track.id) || preview.track;
    }
    return room.tracks[room.currentTrackIndex % room.tracks.length] || room.tracks[0];
  }

  function getUpNextTrack(room) {
    if (!room || !room.tracks || room.tracks.length < 2) return null;
    const preview = state.localPreviewByRoom[room.id];
    const baseIdx = preview ? Math.max(0, room.tracks.findIndex((t) => t.id === preview.track.id)) : room.currentTrackIndex;
    return room.tracks[(baseIdx + 1) % room.tracks.length];
  }

  function estimatedServerNowMs() {
    return Date.now() + state.offsetMs;
  }

  function computeSyncedPositionSec(room) {
    const track = getCurrentTrack(room);
    if (!room || !track) return 0;
    const durSec = Math.max(1, Number(track.durationSec) || 30);
    const preview = state.localPreviewByRoom[room.id];
    if (preview) {
      return Math.max(0, (Date.now() - preview.startedAtMs) / 1000) % durSec;
    }
    if (!room.isPlaying) {
      return Math.min(durSec, Math.max(0, (room.pausedOffsetMs || 0) / 1000));
    }
    const elapsedSec = Math.max(0, (estimatedServerNowMs() - room.startedAtMs) / 1000);
    return elapsedSec % durSec;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function formatClockLabel(iso) {
    const d = iso ? new Date(iso) : new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  // ========================================================================
  // Web Audio Synchronized Media Player + Analyser + Chime
  // ========================================================================
  class SyncedAudioPlayer {
    constructor(audioEl) {
      this.audioEl = audioEl;
      this.directAudioEl = document.createElement('audio');
      this.directAudioEl.preload = 'auto';
      this.directAudioEl.playsInline = true;
      this.corsFallbackUrls = new Set();
      this.usingFallback = false;
      this.ctx = null;
      this.sourceNode = null;
      this.gainNode = null;
      this.lowShelfFilter = null;
      this.highShelfFilter = null;
      this.analyser = null;
      this.freqData = null;
      this.pendingSyncRoom = null;

      this.audioEl.addEventListener('error', () => {
        const failedUrl = state.currentAudioUrl;
        if (!failedUrl || this.usingFallback) return;
        // Fallback cleanly to un-proxied direct playback when a third-party URL rejects CORS
        this.corsFallbackUrls.add(failedUrl);
        this.usingFallback = true;
        this.audioEl.pause();
        const activeRoom = getActiveRoom();
        if (activeRoom && state.audioUnlocked && !state.localStopped) {
          this.syncDirectFallback(activeRoom, failedUrl);
        }
      });

      this.directAudioEl.addEventListener('loadedmetadata', () => {
        if (this.usingFallback && this.pendingSyncRoom) {
          this.seekSafely(computeSyncedPositionSec(this.pendingSyncRoom));
          this.pendingSyncRoom = null;
        }
      });

      this.audioEl.addEventListener('loadedmetadata', () => {
        if (!this.usingFallback && this.pendingSyncRoom) {
          const freshTarget = computeSyncedPositionSec(this.pendingSyncRoom);
          this.seekSafely(freshTarget);
          this.pendingSyncRoom = null;
        }
      });
    }

    get activeElement() {
      return this.usingFallback ? this.directAudioEl : this.audioEl;
    }

    async syncDirectFallback(room, url) {
      this.directAudioEl.volume = state.isMuted ? 0 : state.volume;
      this.directAudioEl.muted = Boolean(state.isMuted);
      if (this.directAudioEl.getAttribute('src') !== url) {
        this.pendingSyncRoom = room;
        this.directAudioEl.src = url;
        this.directAudioEl.loop = true;
      }
      if (room?.isPlaying && !state.localStopped && state.audioUnlocked) {
        try {
          await this.directAudioEl.play();
          this.seekSafely(computeSyncedPositionSec(room));
        } catch {
          // Ignore autoplay restriction
        }
      }
    }

    pause() {
      this.audioEl.pause();
      this.directAudioEl.pause();
    }

    init() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioCtx();
        this.sourceNode = this.ctx.createMediaElementSource(this.audioEl);
        this.gainNode = this.ctx.createGain();
        this.lowShelfFilter = this.ctx.createBiquadFilter();
        this.lowShelfFilter.type = 'lowshelf';
        this.lowShelfFilter.frequency.value = 110;

        this.highShelfFilter = this.ctx.createBiquadFilter();
        this.highShelfFilter.type = 'highshelf';
        this.highShelfFilter.frequency.value = 8000;

        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 128;
        this.analyser.smoothingTimeConstant = 0.82;
        this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

        this.gainNode.gain.value = state.isMuted ? 0 : state.volume;
        this.sourceNode.connect(this.gainNode);
        this.gainNode.connect(this.lowShelfFilter);
        this.lowShelfFilter.connect(this.highShelfFilter);
        this.highShelfFilter.connect(this.analyser);
        this.analyser.connect(this.ctx.destination);
        this.setEqPreset(state.eqPreset);
      }

      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
    }

    setEqPreset(preset) {
      state.eqPreset = preset || 'studio';
      const curves = {
        studio: { low: 0, high: 0, label: 'Studio' },
        club: { low: 5.5, high: 1.5, label: 'Club Bass' },
        midnight: { low: -2.0, high: 3.5, label: 'Midnight' },
      };
      const curve = curves[state.eqPreset] || curves.studio;
      if (this.lowShelfFilter && this.highShelfFilter && this.ctx) {
        this.lowShelfFilter.gain.setTargetAtTime(curve.low, this.ctx.currentTime, 0.08);
        this.highShelfFilter.gain.setTargetAtTime(curve.high, this.ctx.currentTime, 0.08);
      }
      if (el.syncFooterStatus) {
        el.syncFooterStatus.textContent = `Socket.io clock locked · EQ ${curve.label}`;
      }
    }

    seekSafely(sec) {
      if (!Number.isFinite(sec) || sec < 0) return;
      const targetEl = this.activeElement;
      if (targetEl.readyState >= 1) {
        const dur = Number.isFinite(targetEl.duration) ? targetEl.duration : sec + 1;
        targetEl.currentTime = Math.min(Math.max(0, sec), Math.max(0, dur - 0.15));
      }
    }

    setVolume(vol, muted) {
      this.directAudioEl.volume = muted ? 0 : vol;
      this.directAudioEl.muted = Boolean(muted);
      if (!this.gainNode || !this.ctx) return;
      const target = muted ? 0 : vol;
      this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
    }

    async syncToRoom(room, crossfade = false) {
      if (!room) return;
      const track = getCurrentTrack(room);
      if (!track) return;

      const targetSec = computeSyncedPositionSec(room);
      const srcChanged = state.currentAudioUrl !== track.audioUrl;
      const useFallback = this.corsFallbackUrls.has(track.audioUrl);

      if (srcChanged || this.usingFallback !== useFallback) {
        state.currentAudioUrl = track.audioUrl;
        this.usingFallback = useFallback;

        if (useFallback) {
          this.audioEl.pause();
          if (state.audioUnlocked) {
            await this.syncDirectFallback(room, track.audioUrl);
          }
          return;
        }

        this.directAudioEl.pause();
        if (crossfade && this.gainNode && this.ctx && !state.isMuted) {
          const now = this.ctx.currentTime;
          this.gainNode.gain.cancelScheduledValues(now);
          this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
          this.gainNode.gain.linearRampToValueAtTime(0.04, now + 0.08);
          this.gainNode.gain.linearRampToValueAtTime(state.volume, now + 0.35);
        }
        this.audioEl.crossOrigin = 'anonymous';
        this.pendingSyncRoom = room;
        this.audioEl.src = track.audioUrl;
        this.audioEl.loop = true;
      } else {
        this.seekSafely(targetSec);
      }

      if (!state.audioUnlocked) return;
      this.init();

      const targetEl = this.activeElement;
      const shouldPlay = Boolean((room.isPlaying || state.localPreviewByRoom[room.id]) && !state.localStopped);

      if (shouldPlay) {
        try {
          await targetEl.play();
          // Re-align with fresh master clock immediately after mobile play() starts buffering
          const freshSec = computeSyncedPositionSec(room);
          if (targetEl.readyState >= 1 && Math.abs(targetEl.currentTime - freshSec) > 0.12) {
            this.seekSafely(freshSec);
          }
        } catch {
          // Ignore autoplay rejection until user interacts
        }
      } else {
        this.pause();
      }
    }

    correctDrift(room) {
      const targetEl = this.activeElement;
      if (
        !room ||
        (!room.isPlaying && !state.localPreviewByRoom[room.id]) ||
        state.localStopped ||
        !state.audioUnlocked ||
        targetEl.paused ||
        targetEl.seeking ||
        targetEl.readyState < 2
      ) {
        state.driftMs = 0;
        state.playbackRate = 1.0;
        return;
      }

      const track = getCurrentTrack(room);
      if (!track) return;
      const durSec = Math.max(1, Number(track.durationSec) || 30);
      const expectedSec = computeSyncedPositionSec(room);
      let diffSec = targetEl.currentTime - expectedSec;

      // Handle seamless loop wrap-around comparison
      if (diffSec > durSec / 2) diffSec -= durSec;
      if (diffSec < -durSec / 2) diffSec += durSec;

      const driftMs = diffSec * 1000;
      state.driftMs = driftMs;

      if (Math.abs(driftMs) <= 50) {
        state.playbackRate = 1.0;
      } else if (Math.abs(driftMs) <= 250) {
        state.playbackRate = driftMs > 0 ? 0.96 : 1.04;
      } else {
        this.seekSafely(expectedSec);
        state.playbackRate = 1.0;
      }

      if (Math.abs(targetEl.playbackRate - state.playbackRate) > 0.001) {
        targetEl.playbackRate = state.playbackRate;
      }
    }

    playTipChime() {
      if (!this.ctx || !this.gainNode || state.isMuted) return;
      const now = this.ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.045);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.045);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.045 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.045 + 0.7);
        osc.connect(gain);
        gain.connect(this.gainNode);
        osc.start(now + idx * 0.045);
        osc.stop(now + idx * 0.045 + 0.75);
      });
    }

    getSpectrumBins() {
      if (this.analyser && this.ctx && this.ctx.state === 'running' && !state.isMuted && !this.usingFallback && !this.audioEl.paused) {
        this.analyser.getByteFrequencyData(this.freqData);
        return this.freqData;
      }
      return null;
    }

    getAudioEnergy() {
      const bins = this.getSpectrumBins();
      const room = getActiveRoom();
      const playing = Boolean(room?.isPlaying && state.audioUnlocked && !state.localStopped);
      if (!bins) {
        return { bass: playing ? 0.22 : 0.1, mid: playing ? 0.18 : 0.08, treble: 0.08, isPlaying: playing };
      }
      let bass = 0;
      let mid = 0;
      for (let i = 0; i < 8; i += 1) bass += bins[i] / 255;
      for (let i = 8; i < 24; i += 1) mid += bins[i] / 255;
      return {
        bass: bass / 8,
        mid: mid / 16,
        treble: (bins[28] || 0) / 255,
        isPlaying: true,
      };
    }
  }

  const audioPlayer = new SyncedAudioPlayer(el.roomAudio);
  if (window.SoundWaveScene) {
    window.SoundWaveScene.setAudioEnergySource(() => audioPlayer.getAudioEnergy());
  }

  // ========================================================================
  // High-DPI Studio Spectrum & Orbital Ring Canvas Visualizer
  // ========================================================================
  function drawVisualizer(ts) {
    const canvas = el.spectrumCanvas;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displaySize = canvas.clientWidth || 360;
    const targetPx = Math.round(displaySize * dpr);

    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, displaySize, displaySize);

    const room = getActiveRoom();
    const tSec = ts * 0.001;
    if (!room) {
      window.requestAnimationFrame(drawVisualizer);
      return;
    }

    const track = getCurrentTrack(room);
    const bpm = track?.bpm || 120;
    const cx = displaySize / 2;
    const cy = displaySize / 2;
    const bins = audioPlayer.getSpectrumBins();
    const bars = 68;
    const baseRadius = displaySize * 0.295;
    const maxSpike = displaySize * 0.14;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tSec * 0.16);
    ctx.strokeStyle = 'rgba(245, 245, 245, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, baseRadius * 1.36, baseRadius * 0.56, 0.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.rotate(-tSec * 0.32);
    ctx.strokeStyle = 'rgba(199, 255, 69, 0.22)';
    ctx.beginPath();
    ctx.ellipse(0, 0, baseRadius * 1.44, baseRadius * 0.48, -0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = `rgba(${room.accentRgb}, 0.14)`;
    ctx.lineWidth = 1;
    [baseRadius * 1.15, baseRadius * 1.38].forEach((r) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    });

    for (let i = 0; i < bars; i += 1) {
      const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
      let targetMag;
      if (bins) {
        const binIdx = Math.floor((i / bars) * (bins.length * 0.72));
        targetMag = bins[binIdx] / 255;
      } else {
        const beatFreq = room.isPlaying ? bpm / 60 : 0.3;
        targetMag =
          (room.isPlaying ? 0.18 : 0.06) +
          (room.isPlaying ? 0.16 : 0.03) * Math.sin(tSec * beatFreq * Math.PI + i * 0.35);
      }

      const prevMag = state.smoothedBins[i] || 0;
      const magnitude = prevMag * 0.76 + targetMag * 0.24;
      state.smoothedBins[i] = magnitude;

      const len = 6 + magnitude * maxSpike;
      const innerLen = 2 + magnitude * (maxSpike * 0.22);
      const x1 = cx + Math.cos(angle) * (baseRadius - innerLen);
      const y1 = cy + Math.sin(angle) * (baseRadius - innerLen);
      const x2 = cx + Math.cos(angle) * (baseRadius + len);
      const y2 = cy + Math.sin(angle) * (baseRadius + len);

      const useLime = i % 4 === 0 || magnitude > 0.68;
      ctx.strokeStyle = useLime
        ? `rgba(199, 255, 69, ${(0.3 + magnitude * 0.7).toFixed(2)})`
        : `rgba(${room.accentRgb}, ${(0.26 + magnitude * 0.68).toFixed(2)})`;
      ctx.lineWidth = useLime ? 2.6 : 2.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    let bassSum = 0;
    for (let i = 0; i < 8; i += 1) bassSum += state.smoothedBins[i] || 0;
    const bassAvg = bassSum / 8;
    if (el.turntableStage) {
      el.turntableStage.style.setProperty('--stage-glow', (0.14 + bassAvg * 0.52).toFixed(3));
    }

    for (let i = state.shockwaves.length - 1; i >= 0; i -= 1) {
      const wave = state.shockwaves[i];
      wave.progress += 0.016;
      if (wave.progress >= 1) {
        state.shockwaves.splice(i, 1);
        continue;
      }
      const r = baseRadius + wave.progress * (displaySize * 0.25);
      const alpha = (1 - wave.progress) * 0.8;
      ctx.strokeStyle = `rgba(199, 255, 69, ${alpha})`;
      ctx.lineWidth = 2.6 * (1 - wave.progress * 0.6);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    window.requestAnimationFrame(drawVisualizer);
  }

  // ========================================================================
  // NTP Clock Synchronization over Socket.io (with HTTP Live Sync fallback)
  // ========================================================================
  async function runNtpProbe() {
    if (socket && socket.connected) {
      return new Promise((resolve) => {
        const t1 = Date.now();
        socket.emit('time:ping', t1, (res) => {
          const t4 = Date.now();
          if (!res) return resolve(null);
          const { clientT1, serverT2, serverT3 } = res;
          const rtt = Math.max(0, t4 - clientT1 - (serverT3 - serverT2));
          const offset = (serverT2 - clientT1 + (serverT3 - t4)) / 2;
          resolve({ rtt, offset, mode: 'socket' });
        });
      });
    }

    try {
      const t1 = Date.now();
      const res = await fetch(`/api/time?t1=${t1}`, { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      const t4 = Date.now();
      const serverT2 = Number(data.serverT2);
      const serverT3 = Number(data.serverT3);
      if (!Number.isFinite(serverT2) || !Number.isFinite(serverT3)) return null;
      const rtt = Math.max(0, t4 - t1 - (serverT3 - serverT2));
      const offset = (serverT2 - t1 + (serverT3 - t4)) / 2;
      return { rtt, offset, mode: 'http' };
    } catch {
      return null;
    }
  }

  async function runClockSyncBurst(sampleCount = 6) {
    const samples = [];
    for (let i = 0; i < sampleCount; i += 1) {
      const sample = await runNtpProbe();
      if (sample) samples.push(sample);
      if (i < sampleCount - 1) await new Promise((r) => window.setTimeout(r, 90));
    }
    if (!samples.length) return;
    samples.sort((a, b) => a.rtt - b.rtt);
    const best = samples.slice(0, Math.min(3, samples.length));
    state.rttMs = best.reduce((acc, s) => acc + s.rtt, 0) / best.length;
    state.offsetMs = best.reduce((acc, s) => acc + s.offset, 0) / best.length;
    if (!state.socketConnected && samples[0].mode === 'http') {
      if (el.syncPillLabel) el.syncPillLabel.textContent = 'HTTP LIVE SYNC';
      if (el.syncStatusBadge) el.syncStatusBadge.textContent = 'LIVE SYNC';
      if (el.syncPulseDot) el.syncPulseDot.style.background = '#C7FF45';
    }
    updateSyncTelemetryUI();
  }

  function updateSyncTelemetryUI() {
    el.rttReadout.textContent = `${Math.round(state.rttMs)} ms`;
    const sign = state.driftMs >= 0 ? '+' : '';
    el.driftReadout.textContent = `${sign}${state.driftMs.toFixed(1)} ms`;

    const offSign = state.offsetMs >= 0 ? '+' : '';
    const modeLabel =
      Math.abs(state.playbackRate - 1.0) > 0.001
        ? `Elastic (${state.playbackRate.toFixed(3)}x)`
        : 'Locked (1.000x)';

    el.popOffset.textContent = `${offSign}${state.offsetMs.toFixed(1)} ms`;
    el.popRtt.textContent = `${state.rttMs.toFixed(1)} ms`;
    el.popDriftMode.textContent = modeLabel;
    el.popMasterClock.textContent = new Date(estimatedServerNowMs()).toTimeString().slice(0, 8);

    if (el.syncMetricRtt) el.syncMetricRtt.textContent = `${Math.round(state.rttMs)} ms`;
    if (el.syncMetricOffset) el.syncMetricOffset.textContent = `${offSign}${state.offsetMs.toFixed(1)} ms`;
    if (el.syncMetricDrift) el.syncMetricDrift.textContent = `${sign}${state.driftMs.toFixed(1)} ms`;
    if (el.syncMetricMode) el.syncMetricMode.textContent = modeLabel;
  }

  function buildRoomArtworkSvg(room) {
    const genreKey = String(room.genre || '').toLowerCase();
    const accent = safeColorHex(room.accentHex);
    if (genreKey.includes('tech')) {
      return {
        artClass: 'room-art--techno',
        svg: `<svg class="room-art-svg" viewBox="0 0 600 340" preserveAspectRatio="xMidYMid slice">
          <g fill="none" stroke="rgba(245,245,245,0.16)" stroke-width="1">
            <circle cx="300" cy="170" r="56"/><circle cx="300" cy="170" r="102"/>
            <circle cx="300" cy="170" r="148"/><circle cx="300" cy="170" r="196"/>
          </g>
          <circle cx="300" cy="170" r="24" fill="${accent}" fill-opacity="0.75"/>
          <line x1="60" y1="170" x2="540" y2="170" stroke="rgba(199,255,69,0.28)" stroke-width="1"/>
        </svg>`,
      };
    }
    if (genreKey.includes('lo-fi') || genreKey.includes('lofi')) {
      return {
        artClass: 'room-art--lofi',
        svg: `<svg class="room-art-svg" viewBox="0 0 600 340" preserveAspectRatio="xMidYMid slice">
          <circle cx="215" cy="170" r="88" fill="none" stroke="rgba(245,245,245,0.18)" stroke-width="1.5"/>
          <circle cx="215" cy="170" r="32" fill="${accent}" fill-opacity="0.65"/>
          <circle cx="385" cy="170" r="88" fill="none" stroke="rgba(245,245,245,0.18)" stroke-width="1.5"/>
          <path d="M90 255 Q210 215 300 250 T510 245" fill="none" stroke="rgba(199,255,69,0.4)" stroke-width="1.5"/>
        </svg>`,
      };
    }
    if (genreKey.includes('disco')) {
      return {
        artClass: 'room-art--disco',
        svg: `<svg class="room-art-svg" viewBox="0 0 600 340" preserveAspectRatio="xMidYMid slice">
          <polygon points="300,30 480,310 120,310" fill="none" stroke="rgba(245,245,245,0.18)" stroke-width="1.2"/>
          <polygon points="300,75 430,285 170,285" fill="none" stroke="rgba(199,255,69,0.35)" stroke-width="1"/>
          <circle cx="300" cy="185" r="46" fill="${accent}" fill-opacity="0.6"/>
        </svg>`,
      };
    }
    return {
      artClass: 'room-art--ambient',
      svg: `<svg class="room-art-svg" viewBox="0 0 600 340" preserveAspectRatio="xMidYMid slice">
        <ellipse cx="300" cy="170" rx="210" ry="74" fill="none" stroke="rgba(245,245,245,0.16)" stroke-width="1.2"/>
        <ellipse cx="300" cy="170" rx="145" ry="118" fill="none" stroke="rgba(138,92,255,0.38)" stroke-width="1.2"/>
        <circle cx="300" cy="170" r="34" fill="${accent}" fill-opacity="0.55"/>
      </svg>`,
    };
  }

  async function handleDeleteRoom(roomId) {
    if (!roomId) return;
    const room = state.rooms.find((r) => r.id === roomId);
    const label = room ? `${room.code} · ${room.name}` : 'this channel';
    if (!window.confirm(`Delete ${label}? All queued tracks, chat history, and room tips will be removed.`)) {
      return;
    }
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not delete channel');

      delete state.localPreviewByRoom[roomId];
      delete state.messagesByRoom[roomId];
      delete state.tipsByRoom[roomId];
      state.rooms = Array.isArray(data.rooms) ? data.rooms : state.rooms.filter((r) => r.id !== roomId);

      if (state.activeRoomId === roomId || !state.rooms.some((r) => r.id === state.activeRoomId)) {
        state.activeRoomId = state.rooms[0]?.id || '';
        if (state.activeRoomId) {
          await joinRoom(state.activeRoomId);
        } else {
          audioPlayer.pause();
          state.currentAudioUrl = '';
          syncRoomUI();
        }
      } else {
        syncRoomUI();
      }
    } catch (err) {
      el.tipStatusLog.hidden = false;
      el.tipStatusLog.textContent = err.message;
    }
  }

  function renderRoomShowcase() {
    if (!el.roomShowcaseGrid) return;
    el.roomShowcaseGrid.innerHTML = '';
    const isDj = isDjOrAdmin();

    if (!state.rooms.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-rooms-panel';
      const emptyIdx = document.createElement('span');
      emptyIdx.className = 'mono-index';
      emptyIdx.textContent = '(EMPTY)';
      const emptyTitle = document.createElement('h3');
      emptyTitle.textContent = 'No Active Channels';
      const emptyDesc = document.createElement('p');
      emptyDesc.textContent = isDj
        ? 'Starter channels have been cleared. Host your own synchronized listening room and upload tracks to start streaming.'
        : 'Waiting for a DJ operator to launch a live synchronized listening room.';
      empty.appendChild(emptyIdx);
      empty.appendChild(emptyTitle);
      empty.appendChild(emptyDesc);

      if (isDj) {
        const hostBtn = document.createElement('button');
        hostBtn.type = 'button';
        hostBtn.className = 'btn-lime';
        hostBtn.textContent = '+ HOST A ROOM →';
        hostBtn.addEventListener('click', openCreateRoomModal);
        empty.appendChild(hostBtn);
      }
      el.roomShowcaseGrid.appendChild(empty);
      return;
    }

    state.rooms.forEach((room, idx) => {
      const track = getCurrentTrack(room);
      const liveCount = state.presence.counts?.[room.id] ?? 0;
      const isActive = room.id === state.activeRoomId;
      const art = buildRoomArtworkSvg(room);
      const accentHex = safeColorHex(room.accentHex);

      const card = document.createElement('article');
      card.className = `room-showcase-card${isActive ? ' is-active-showcase' : ''}`;

      const visual = document.createElement('div');
      visual.className = 'room-showcase-visual';

      const artWrap = document.createElement('div');
      artWrap.className = `room-showcase-art ${art.artClass}`;
      artWrap.innerHTML = art.svg;

      const overlay = document.createElement('div');
      overlay.className = 'room-showcase-badge-overlay';
      const dot = document.createElement('span');
      dot.className = `live-dot${room.isPlaying ? ' live-dot--pulse' : ''}`;
      dot.style.background = accentHex;
      const badgeLabel = document.createElement('span');
      badgeLabel.textContent = `${room.code} · ${String(room.genre || '').toUpperCase()}`;
      overlay.appendChild(dot);
      overlay.appendChild(badgeLabel);
      if (room.isPlaying) {
        const bars = document.createElement('span');
        bars.className = 'mini-bars';
        bars.setAttribute('aria-hidden', 'true');
        bars.appendChild(document.createElement('span'));
        bars.appendChild(document.createElement('span'));
        bars.appendChild(document.createElement('span'));
        overlay.appendChild(bars);
      }

      visual.appendChild(artWrap);
      visual.appendChild(overlay);

      const meta = document.createElement('div');
      meta.className = 'room-showcase-meta';

      const topRow = document.createElement('div');
      topRow.className = 'room-showcase-meta__top';
      const numSpan = document.createElement('span');
      numSpan.className = 'mono-index';
      numSpan.textContent = `0${idx + 1}`;
      const countSpan = document.createElement('span');
      const hostTag = canDeleteRoom(room) ? ' · YOUR ROOM' : '';
      countSpan.textContent = `${liveCount} ${liveCount === 1 ? 'LISTENER' : 'LISTENERS'} LIVE${hostTag}`;
      topRow.appendChild(numSpan);
      topRow.appendChild(countSpan);

      const title = document.createElement('h3');
      title.className = 'room-showcase-title';
      title.textContent = room.name;

      const desc = document.createElement('p');
      desc.className = 'room-showcase-desc';
      desc.textContent = room.dj.bio || 'Curated synchronized silent disco set.';

      const facts = document.createElement('div');
      facts.className = 'room-showcase-facts';
      facts.innerHTML = `
        <div><span class="meta-label">RESIDENT DJ</span><strong></strong></div>
        <div><span class="meta-label">NOW STREAMING</span><strong></strong></div>
      `;
      const strongs = facts.querySelectorAll('strong');
      strongs[0].textContent = room.dj.name;
      strongs[1].textContent = track ? `${track.title} — ${track.artist}` : 'Queue empty';

      const foot = document.createElement('div');
      foot.className = 'room-showcase-foot';
      const bpmChip = document.createElement('span');
      bpmChip.className = 'pill-control mono-num';
      const trackTotal = room.tracks?.length || 0;
      bpmChip.textContent = `${trackTotal} ${trackTotal === 1 ? 'TRACK' : 'TRACKS'} · ${track?.bpm || 120} BPM · ${room.isPlaying ? 'PLAYING' : 'PAUSED'}`;

      const btnWrap = document.createElement('div');
      btnWrap.className = 'channel-card__actions';

      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.className = isActive ? 'btn-lime btn-lime--compact' : 'btn-outline';
      joinBtn.textContent = isActive ? 'ACTIVE ROOM · OPEN DECK →' : 'JOIN ROOM →';

      const handleJoinShowcase = () => {
        if (!state.audioUnlocked) {
          dismissEntryGate(false, true);
        }
        joinRoom(room.id);
        el.studioSection?.scrollIntoView({ behavior: 'smooth' });
      };

      visual.addEventListener('click', handleJoinShowcase);
      joinBtn.addEventListener('click', handleJoinShowcase);

      btnWrap.appendChild(joinBtn);
      const qrCardBtn = document.createElement('button');
      qrCardBtn.type = 'button';
      qrCardBtn.className = 'pill-control';
      qrCardBtn.textContent = 'QR SHARE';
      qrCardBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openQrShareModal(room);
      });
      btnWrap.appendChild(qrCardBtn);
      if (canDeleteRoom(room)) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'pill-control pill-control--danger';
        delBtn.textContent = '✕ DELETE';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          handleDeleteRoom(room.id);
        });
        btnWrap.appendChild(delBtn);
      }

      foot.appendChild(bpmChip);
      foot.appendChild(btnWrap);
      meta.appendChild(topRow);
      meta.appendChild(title);
      meta.appendChild(desc);
      meta.appendChild(facts);
      meta.appendChild(foot);

      card.appendChild(visual);
      card.appendChild(meta);
      el.roomShowcaseGrid.appendChild(card);
    });
  }

  // ========================================================================
  // UI Rendering Helpers
  // ========================================================================
  function renderVinylLabel(room, track) {
    const bpm = track?.bpm || 120;
    const gradId = `vg-${safeSvgId(room.id)}`;
    const accent = safeColorHex(room.accentHex);
    el.vinylCenterArt.innerHTML = `
      <svg viewBox="0 0 120 120" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="${gradId}" cx="35%" cy="30%" r="75%">
            <stop offset="0%" stop-color="${accent}" stop-opacity="0.95"/>
            <stop offset="55%" stop-color="#141824" stop-opacity="1"/>
            <stop offset="100%" stop-color="#07080d" stop-opacity="1"/>
          </radialGradient>
        </defs>
        <rect width="120" height="120" fill="url(#${gradId})"/>
        <circle cx="60" cy="60" r="46" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="0.8" stroke-dasharray="3 3"/>
        <circle cx="60" cy="60" r="30" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="1"/>
        <text data-vinyl="code" x="60" y="34" text-anchor="middle" fill="#f5f6fa" font-family="monospace" font-size="8" letter-spacing="2"></text>
        <text data-vinyl="bpm" x="60" y="92" text-anchor="middle" fill="rgba(245,246,250,0.75)" font-family="monospace" font-size="7" letter-spacing="1.5"></text>
      </svg>
    `;
    const codeText = el.vinylCenterArt.querySelector('[data-vinyl="code"]');
    const bpmText = el.vinylCenterArt.querySelector('[data-vinyl="bpm"]');
    if (codeText) codeText.textContent = String(room.code || '');
    if (bpmText) bpmText.textContent = `${bpm} BPM`;
  }

  function renderChannelList() {
    el.channelList.innerHTML = '';
    const isDj = isDjOrAdmin();

    if (!state.rooms.length) {
      if (isDj) {
        const hostPill = document.createElement('button');
        hostPill.type = 'button';
        hostPill.className = 'pill-control';
        hostPill.textContent = '+ No active channels — Host your own room';
        hostPill.addEventListener('click', openCreateRoomModal);
        el.channelList.appendChild(hostPill);
      } else {
        const waitPill = document.createElement('div');
        waitPill.className = 'pill-control';
        waitPill.textContent = 'No active channels — Awaiting DJ host';
        el.channelList.appendChild(waitPill);
      }
      return;
    }

    state.rooms.forEach((room) => {
      const track = getCurrentTrack(room);
      const liveCount = state.presence.counts?.[room.id] ?? 0;
      const btn = document.createElement('div');
      btn.className = `channel-card${room.id === state.activeRoomId ? ' is-active' : ''}`;
      btn.style.setProperty('--ch-rgb', room.accentRgb || '199, 255, 69');
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(room.id === state.activeRoomId));

      const top = document.createElement('div');
      top.className = 'channel-card__top';

      const codeWrap = document.createElement('span');
      codeWrap.className = 'channel-card__code';
      const led = document.createElement('span');
      led.className = 'channel-led';
      const label = document.createElement('span');
      label.className = 'channel-card__label';
      label.textContent = `${room.code} · ${String(room.genre || '').toUpperCase()}`;
      codeWrap.appendChild(led);
      codeWrap.appendChild(label);

      const actions = document.createElement('span');
      actions.className = 'channel-card__actions';
      const bpmEl = document.createElement('span');
      bpmEl.className = 'channel-card__bpm';
      bpmEl.textContent = `${track?.bpm || 120} BPM`;
      actions.appendChild(bpmEl);

      if (canDeleteRoom(room)) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'channel-del-btn';
        delBtn.title = 'Delete channel';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          handleDeleteRoom(room.id);
        });
        actions.appendChild(delBtn);
      }

      top.appendChild(codeWrap);
      top.appendChild(actions);

      const nameEl = document.createElement('div');
      nameEl.className = 'channel-card__name';
      nameEl.textContent = room.name;

      const trackEl = document.createElement('div');
      trackEl.className = 'channel-card__track';
      trackEl.textContent = track ? `${track.title} — ${track.artist}` : 'Queue empty';

      const foot = document.createElement('div');
      foot.className = 'channel-card__foot';
      const footText = document.createElement('span');
      footText.textContent = `${room.dj.name} · ${liveCount} ${liveCount === 1 ? 'listener' : 'listeners'}`;
      const bars = document.createElement('span');
      bars.className = 'mini-bars';
      bars.setAttribute('aria-hidden', 'true');
      bars.appendChild(document.createElement('span'));
      bars.appendChild(document.createElement('span'));
      bars.appendChild(document.createElement('span'));
      foot.appendChild(footText);
      foot.appendChild(bars);

      btn.appendChild(top);
      btn.appendChild(nameEl);
      btn.appendChild(trackEl);
      btn.appendChild(foot);

      btn.addEventListener('click', () => joinRoom(room.id));
      el.channelList.appendChild(btn);
    });

    if (isDj) {
      const hostMorePill = document.createElement('button');
      hostMorePill.type = 'button';
      hostMorePill.className = 'pill-control';
      hostMorePill.textContent = '+ Host New Room';
      hostMorePill.addEventListener('click', openCreateRoomModal);
      el.channelList.appendChild(hostMorePill);
    }
  }

  function renderCrowdAura() {
    el.crowdDots.innerHTML = '';
    const active = getActiveRoom();
    el.totalListenersCount.textContent = String(state.presence.totalOnline || 0);
    if (!active) {
      el.crowdChannelBadge.textContent = '--';
      el.stageListeners.textContent = '0';
      if (el.syncRoomListenerCount) el.syncRoomListenerCount.textContent = '0 LIVE';
      return;
    }
    const roomCount = state.presence.counts?.[active.id] ?? 1;
    el.crowdChannelBadge.textContent = active.code;
    el.stageListeners.textContent = String(roomCount);
    if (el.syncRoomListenerCount) {
      el.syncRoomListenerCount.textContent = `${roomCount} LIVE IN ${active.code}`;
    }

    const dots = state.presence.dots?.length
      ? state.presence.dots
      : [{ roomId: active.id, handle: state.user.handle, role: state.user.role, accentHex: active.accentHex }];

    dots.slice(0, 48).forEach((entry) => {
      const dot = document.createElement('span');
      dot.className = `crowd-dot${entry.roomId === active.id ? ' is-current-room' : ''}`;
      dot.style.background = entry.accentHex;
      dot.style.opacity = entry.roomId === active.id ? '1' : '0.35';
      dot.title = `${entry.handle} (${entry.roomId})`;
      el.crowdDots.appendChild(dot);
    });
  }

  function renderParticipantList(room) {
    if (!el.participantList || !room) return;
    const canMod = canManageRoom(room);
    const roomDots = (state.presence.dots || []).filter((d) => d.roomId === room.id);
    const list = roomDots.length
      ? roomDots
      : [{ roomId: room.id, userId: state.user?.id || null, handle: state.user.handle, role: state.user.role, accentHex: room.accentHex }];

    if (el.peopleCountBadge) el.peopleCountBadge.textContent = String(list.length);
    if (el.moderationHint) {
      el.moderationHint.textContent = canMod ? 'DJ MODERATION ENABLED' : 'LIVE ROOM PRESENCE';
    }

    const mutedList = new Set((state.presence.muted?.[room.id] || []).map((h) => h.toLowerCase()));
    el.participantList.innerHTML = '';

    list.forEach((member, idx) => {
      const isMemberMuted = mutedList.has(String(member.handle || '').toLowerCase());
      const row = document.createElement('div');
      row.className = 'queue-item';

      const avatar = document.createElement('span');
      avatar.className = 'queue-item__index';
      avatar.textContent = String(idx + 1);

      const body = document.createElement('div');
      body.className = 'queue-item__body';
      const title = document.createElement('div');
      title.className = 'queue-item__title';
      title.textContent = member.handle;
      const meta = document.createElement('div');
      meta.className = 'queue-item__meta';
      const isHost = Boolean(room.ownerUserId && member.userId && member.userId === room.ownerUserId);
      const roleLabel = isHost
        ? 'ROOM HOST'
        : member.role === 'admin'
          ? 'ADMIN'
          : member.role === 'dj'
            ? 'DJ'
            : 'LISTENER';
      meta.textContent = `${roleLabel}${isMemberMuted ? ' · MUTED' : ''}`;
      body.appendChild(title);
      body.appendChild(meta);

      row.appendChild(avatar);
      row.appendChild(body);

      if (canMod && member.handle.toLowerCase() !== state.user.handle.toLowerCase()) {
        const actions = document.createElement('div');
        actions.className = 'queue-item__actions';
        const modBtn = document.createElement('button');
        modBtn.type = 'button';
        modBtn.className = `queue-icon-btn${isMemberMuted ? '' : ' queue-icon-btn--danger'}`;
        modBtn.textContent = isMemberMuted ? 'Unmute' : 'Mute';
        modBtn.addEventListener('click', () => {
          emitModeration({
            roomId: room.id,
            action: isMemberMuted ? 'unmute' : 'mute',
            targetHandle: member.handle,
          });
        });
        actions.appendChild(modBtn);
        row.appendChild(actions);
      }

      el.participantList.appendChild(row);
    });
  }

  function appendChatMessageNode(msg) {
    const item = document.createElement('div');
    item.className = `chat-msg${msg.isTip ? ' chat-msg--tip' : ''}`;
    if (msg.id) item.dataset.messageId = msg.id;

    const head = document.createElement('div');
    head.className = 'chat-msg__head';

    const userSpan = document.createElement('span');
    userSpan.className = `chat-msg__user${msg.isDj ? ' is-dj' : ''}`;
    userSpan.textContent = msg.isTip
      ? `⚡ ${msg.user} tipped $${(Number(msg.amountCents || 0) / 100).toFixed(0)}`
      : msg.user;

    const rightBox = document.createElement('div');
    rightBox.className = 'chat-msg__right';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'chat-msg__time';
    timeSpan.textContent = formatClockLabel(msg.createdAt);
    rightBox.appendChild(timeSpan);

    const canMod = canManageRoom(getActiveRoom());
    if (canMod && msg.id) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'chat-del-btn';
      delBtn.textContent = '✕';
      delBtn.title = 'Remove message';
      delBtn.addEventListener('click', () => {
        emitModeration({ roomId: msg.roomId, action: 'delete_message', messageId: msg.id });
      });
      rightBox.appendChild(delBtn);
    }

    head.appendChild(userSpan);
    head.appendChild(rightBox);

    const body = document.createElement('p');
    body.className = 'chat-msg__text';
    body.textContent = msg.text;

    item.appendChild(head);
    item.appendChild(body);
    el.chatMessages.appendChild(item);
  }

  function renderChatFeed(roomId) {
    const list = state.messagesByRoom[roomId] || [];
    el.chatMessages.innerHTML = '';
    list.forEach(appendChatMessageNode);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  function updateTipJarDisplay(room) {
    const totalDollars = (room.dj.tipTotalCents || 0) / 100;
    const goalDollars = Math.max(1, (room.dj.tipGoalCents || 20000) / 100);
    el.roomTipTotal.textContent = `$${totalDollars.toFixed(2)}`;
    const pct = Math.min(100, Math.round((totalDollars / goalDollars) * 100));
    el.roomTipBarFill.style.width = `${pct}%`;
  }

  function updateMasterTimelineUI() {
    const room = getActiveRoom();
    const track = getCurrentTrack(room);
    if (!room || !track) {
      el.elapsedTime.textContent = '00:00';
      el.totalTime.textContent = '00:00';
      el.timelineFill.style.width = '0%';
      if (el.syncElapsedTime) el.syncElapsedTime.textContent = '00:00';
      if (el.syncTotalTime) el.syncTotalTime.textContent = '00:00';
      if (el.syncTimelineFill) el.syncTimelineFill.style.width = '0%';
      if (el.syncPlayhead) el.syncPlayhead.style.left = '0%';
      if (el.progressArc) el.progressArc.style.strokeDashoffset = '716.28';
      return;
    }

    const durSec = Math.max(1, Number(track.durationSec) || 30);
    const posSec = computeSyncedPositionSec(room);
    const progress = Math.min(1, Math.max(0, posSec / durSec));
    const pctStr = `${(progress * 100).toFixed(2)}%`;

    el.elapsedTime.textContent = formatDuration(posSec);
    el.totalTime.textContent = formatDuration(durSec);
    el.timelineFill.style.width = pctStr;

    if (el.syncElapsedTime) el.syncElapsedTime.textContent = formatDuration(posSec);
    if (el.syncTotalTime) el.syncTotalTime.textContent = formatDuration(durSec);
    if (el.syncTimelineFill) el.syncTimelineFill.style.width = pctStr;
    if (el.syncPlayhead) el.syncPlayhead.style.left = pctStr;

    const circumference = 716.28;
    el.progressArc.style.strokeDashoffset = String((circumference * (1 - progress)).toFixed(2));
  }

  const ROOM_SECONDARY_PALETTE = {
    '#ff3b5c': '#ff7854',
    '#a855f7': '#ec4899',
    '#b47aff': '#ec4899',
    '#10e5a4': '#38bdf8',
    '#ffb020': '#ff5e3a',
    '#38bdf8': '#6366f1',
    '#5c8dff': '#7dd3fc',
  };

  function applyRoomTheme(room) {
    if (!room) return;
    const accent = room.accentHex || '#ff3b5c';
    const rgb = room.accentRgb || '255, 59, 92';
    const secondary = ROOM_SECONDARY_PALETTE[accent.toLowerCase()] || '#ff7854';
    el.html.style.setProperty('--room-accent', accent);
    el.html.style.setProperty('--room-accent-rgb', rgb);
    el.html.style.setProperty('--room-secondary', secondary);
  }

  function syncUserUI() {
    const user = state.user;
    if (!user) {
      el.userHandleLabel.textContent = '@wave';
      el.djControlsBar.hidden = false;
      if (el.openCreateRoomRailBtn) el.openCreateRoomRailBtn.hidden = false;
      if (el.heroHostRoomBtn) el.heroHostRoomBtn.hidden = false;
      if (el.studioHostRoomBtn) el.studioHostRoomBtn.hidden = false;
      return;
    }

    el.userHandleLabel.textContent = user.handle;
    const active = getActiveRoom();
    const canControl = canManageRoom(active);
    el.djControlsBar.hidden = !canControl;
    if (el.openCreateRoomRailBtn) el.openCreateRoomRailBtn.hidden = false;
    if (el.heroHostRoomBtn) el.heroHostRoomBtn.hidden = false;
    if (el.studioHostRoomBtn) el.studioHostRoomBtn.hidden = false;
    if (el.timelineTrack) {
      el.timelineTrack.classList.toggle('is-dj-scrubbable', canControl);
    }

    if (el.profileHandleInput) el.profileHandleInput.value = user.handle || '';

    if (active) renderQueueList(active);
    if (el.deleteActiveRoomBtn) el.deleteActiveRoomBtn.hidden = !canDeleteRoom(active);
    renderChannelList();
    renderRoomShowcase();
  }

  async function handleDeleteTrack(room, track) {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(room.id)}/tracks/${encodeURIComponent(track.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not remove track');
      if (data.room) {
        const idx = state.rooms.findIndex((r) => r.id === data.room.id);
        if (idx !== -1) state.rooms[idx] = data.room;
        syncRoomUI();
        audioPlayer.syncToRoom(data.room, false);
      }
    } catch (err) {
      el.tipStatusLog.hidden = false;
      el.tipStatusLog.textContent = err.message;
    }
  }

  function renderQueueList(room) {
    if (!el.queueList) return;
    const tracks = room.tracks || [];
    if (el.queueCountBadge) {
      el.queueCountBadge.textContent = String(tracks.length);
    }
    el.queueList.innerHTML = '';
    const canControl = canManageRoom(room);
    const activeTrack = getCurrentTrack(room);

    tracks.forEach((trk, idx) => {
      const isPlaying = activeTrack ? trk.id === activeTrack.id : idx === (room.currentTrackIndex % tracks.length);
      const row = document.createElement('div');
      row.className = `queue-item${isPlaying ? ' is-playing' : ''}`;

      const badge = document.createElement('span');
      badge.className = 'queue-item__index';
      badge.textContent = isPlaying ? '▶' : String(idx + 1);

      const body = document.createElement('div');
      body.className = 'queue-item__body';

      const title = document.createElement('div');
      title.className = 'queue-item__title';
      title.textContent = trk.title;

      const meta = document.createElement('div');
      meta.className = 'queue-item__meta';
      meta.textContent = `${trk.artist} · ${formatDuration(trk.durationSec || 0)} · ${trk.bpm || 120} BPM`;

      body.appendChild(title);
      body.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'queue-item__actions';

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'queue-icon-btn';
      playBtn.textContent = isPlaying ? '◉' : '▶';
      playBtn.title = canControl ? `Play ${trk.title} for room` : `Listen to ${trk.title}`;
      playBtn.addEventListener('click', () => {
        state.localStopped = false;
        if (!state.audioUnlocked) dismissEntryGate(false, true);
        if (canControl) {
          delete state.localPreviewByRoom[room.id];
          emitDjControl({ roomId: room.id, action: 'select', trackIndex: idx });
        } else {
          state.localPreviewByRoom[room.id] = { track: trk, startedAtMs: Date.now() };
          syncRoomUI();
          audioPlayer.syncToRoom(getActiveRoom(), true);
        }
      });
      actions.appendChild(playBtn);

      if (canDeleteRoom(room) && tracks.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'queue-icon-btn queue-icon-btn--danger';
        delBtn.textContent = '✕';
        delBtn.title = `Remove ${trk.title} from queue`;
        delBtn.addEventListener('click', () => handleDeleteTrack(room, trk));
        actions.appendChild(delBtn);
      }

      row.appendChild(badge);
      row.appendChild(body);
      row.appendChild(actions);
      el.queueList.appendChild(row);
    });
  }

  async function fetchDjFollowState(djName, force = false) {
    if (!djName || !el.followDjBtn || !el.djFollowerCount || !state.user) return;
    const now = Date.now();
    if (!force && state.lastFollowFetch.djName === djName && now - state.lastFollowFetch.atMs < 5000) {
      return;
    }
    state.lastFollowFetch = { djName, atMs: now };
    try {
      const res = await fetch(`/api/djs/${encodeURIComponent(djName)}/follow?viewer=${encodeURIComponent(state.user.handle)}`);
      const data = await res.json();
      if (res.ok) {
        el.djFollowerCount.textContent = String(data.followers ?? 0);
        el.followDjBtn.classList.toggle('is-following', Boolean(data.following));
        el.followDjBtn.firstChild.textContent = data.following ? 'Following · ' : 'Follow · ';
      }
    } catch {
      // Non-critical follow status read
    }
  }

  async function toggleFollowDj() {
    const room = getActiveRoom();
    if (!room || !el.followDjBtn || !state.user) return;
    try {
      const res = await fetch(`/api/djs/${encodeURIComponent(room.dj.name)}/follow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerHandle: state.user.handle }),
      });
      const data = await res.json();
      if (res.ok) {
        state.lastFollowFetch = { djName: room.dj.name, atMs: Date.now() };
        el.djFollowerCount.textContent = String(data.followers ?? 0);
        el.followDjBtn.classList.toggle('is-following', Boolean(data.following));
        el.followDjBtn.firstChild.textContent = data.following ? 'Following · ' : 'Follow · ';
      }
    } catch {
      // Ignore transient network errors
    }
  }

  function updateLocalPlaybackUI(room) {
    if (!el.localStopPlayBtn) return;
    const stoppedOrLocked = state.localStopped || !state.audioUnlocked;
    const playingNow = Boolean(room?.isPlaying && !stoppedOrLocked);
    el.localStopPlayBtn.textContent = stoppedOrLocked ? '▶ Listen' : '⏹ Stop';
    if (el.stickyStopPlayBtn) {
      el.stickyStopPlayBtn.textContent = stoppedOrLocked ? '▶ Listen' : '⏹ Stop';
    }
    if (el.miniStopPlayBtn) {
      el.miniStopPlayBtn.textContent = stoppedOrLocked ? '▶' : '⏹';
    }
    if (el.mobileMiniBar) {
      el.mobileMiniBar.hidden = !room;
    }
    el.vinylHousing.classList.toggle('is-spinning', playingNow);
  }

  function syncRoomUI() {
    const room = getActiveRoom();
    const isDj = isDjOrAdmin();
    if (el.deleteActiveRoomBtn) el.deleteActiveRoomBtn.hidden = !canDeleteRoom(room);
    if (el.openUploadTopBtn) el.openUploadTopBtn.hidden = !room;
    if (el.openTipModalTopBtn) el.openTipModalTopBtn.hidden = !room;
    if (el.openUploadQueueBtn) el.openUploadQueueBtn.hidden = !room;
    if (el.shareRoomBtn) el.shareRoomBtn.hidden = !room;
    if (el.shareQrBtn) el.shareQrBtn.hidden = !room;
    if (el.stickyPlayerBar) el.stickyPlayerBar.hidden = !room;

    if (!room) {
      el.stageChannelCode.textContent = '--';
      el.stageRoomName.textContent = 'NO ACTIVE CHANNEL';
      el.stageBpm.textContent = '-- BPM';
      if (el.trackEyebrow) el.trackEyebrow.textContent = isDj ? 'STANDBY · HOST A ROOM TO BEGIN' : 'STANDBY · AWAITING DJ CHANNEL';
      if (el.syncTheaterRoomLabel) el.syncTheaterRoomLabel.textContent = 'NO ACTIVE ROOM · AWAITING CHANNEL LAUNCH';
      el.trackTitle.textContent = 'No Channel Selected';
      el.trackArtist.textContent = isDj ? 'Click + Host New Room above to launch audio' : 'Approved DJs can launch a live channel';
      el.stageDjName.textContent = 'SoundWave';
      el.upNextTrack.textContent = 'Waiting for room queue';
      if (el.stickyTrackTitle) el.stickyTrackTitle.textContent = 'No active channel';
      if (el.stickyTrackSub) el.stickyTrackSub.textContent = 'Host a room to start listening';
      if (el.miniTrackTitle) el.miniTrackTitle.textContent = 'No active channel';
      if (el.miniTrackSub) el.miniTrackSub.textContent = 'Tap Rooms to host one';
      el.djAvatar.textContent = 'SW';
      el.boothDjName.textContent = 'No Host Active';
      el.boothDjBio.textContent = 'Join or host a room to unlock live chat, queue & verified tipping.';
      el.tipPanelDjName.textContent = 'Room DJ';
      el.roomTipTotal.textContent = '$0.00';
      el.roomTipBarFill.style.width = '0%';
      if (el.queueCountBadge) el.queueCountBadge.textContent = '0';
      if (el.queueList) el.queueList.innerHTML = '<div class="queue-item"><div class="queue-item__body"><div class="queue-item__title">No active room</div><div class="queue-item__meta">Join or host a live channel to queue songs</div></div></div>';
      if (el.participantList) el.participantList.innerHTML = '';
      if (el.peopleCountBadge) el.peopleCountBadge.textContent = '0';
      if (el.enterDiscoBtn && !state.audioUnlocked) {
        el.enterDiscoBtn.innerHTML = isDj
          ? '<span class="btn-lime__dot" aria-hidden="true"></span><span>HOST YOUR FIRST ROOM</span><span aria-hidden="true">→</span>'
          : '<span class="btn-lime__dot" aria-hidden="true"></span><span>EXPLORE LIVE STAGE</span><span aria-hidden="true">→</span>';
      }
      updateLocalPlaybackUI(null);
      renderChannelList();
      renderRoomShowcase();
      renderCrowdAura();
      updateMasterTimelineUI();
      return;
    }

    const track = getCurrentTrack(room);
    const upNext = getUpNextTrack(room);

    el.html.setAttribute('data-room', room.id);
    applyRoomTheme(room);
    el.stageChannelCode.textContent = room.code;
    el.stageRoomName.textContent = room.name.toUpperCase();
    el.stageBpm.textContent = `${track?.bpm || 120} BPM`;
    if (el.trackEyebrow) {
      el.trackEyebrow.textContent = room.isPlaying ? 'NOW SPINNING · CURATED SET' : 'DECK PAUSED · STANDBY';
    }
    if (el.syncTheaterRoomLabel) {
      el.syncTheaterRoomLabel.textContent = `${room.code} · ${room.name.toUpperCase()} — ${(track?.title || 'SET').toUpperCase()}`;
    }

    el.trackTitle.textContent = track?.title || 'No track loaded';
    el.trackArtist.textContent = track?.artist || room.dj.name;
    el.stageDjName.textContent = room.dj.name;
    el.upNextTrack.textContent = upNext ? `${upNext.title} — ${upNext.artist}` : 'Loops seamlessly';
    if (el.stickyTrackTitle) el.stickyTrackTitle.textContent = track?.title || room.name;
    if (el.stickyTrackSub) el.stickyTrackSub.textContent = `${room.code} · ${room.name}`;
    if (el.stickyRoomDot) el.stickyRoomDot.style.background = room.accentHex || '#C7FF45';
    if (el.miniTrackTitle) el.miniTrackTitle.textContent = track?.title || room.name;
    if (el.miniTrackSub) el.miniTrackSub.textContent = `${room.code} · ${room.name}`;

    el.djAvatar.textContent = room.dj.initials;
    el.boothDjName.textContent = room.dj.name;
    el.boothDjBio.textContent = room.dj.bio;
    el.tipPanelDjName.textContent = room.dj.name;

    const canControl = canManageRoom(room);
    el.djControlsBar.hidden = !canControl;
    if (el.timelineTrack) {
      el.timelineTrack.classList.toggle('is-dj-scrubbable', canControl);
    }

    el.djPlayPauseBtn.textContent = room.isPlaying ? '⏸' : '▶';
    updateLocalPlaybackUI(room);

    updateTipJarDisplay(room);
    renderVinylLabel(room, track);
    renderChannelList();
    renderRoomShowcase();
    renderCrowdAura();
    renderParticipantList(room);
    renderChatFeed(room.id);
    renderQueueList(room);
    renderTipLedger(room.id);
    fetchDjFollowState(room.dj.name);
    updateMasterTimelineUI();
  }

  function pushUniqueChatMessage(msg) {
    if (!msg || !msg.roomId) return;
    if (!state.messagesByRoom[msg.roomId]) state.messagesByRoom[msg.roomId] = [];
    const list = state.messagesByRoom[msg.roomId];
    if (msg.id && list.some((m) => m.id === msg.id)) return;
    list.push(msg);
    if (msg.roomId === state.activeRoomId) {
      appendChatMessageNode(msg);
      el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
      if (el.panelChat.hidden) {
        el.chatUnreadDot.hidden = false;
      }
    }
  }

  async function fetchRoomTips(roomId) {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/tips`);
      const data = await res.json();
      if (res.ok) {
        state.tipsByRoom[roomId] = {
          tips: Array.isArray(data.tips) ? data.tips : [],
          topSupporters: Array.isArray(data.topSupporters) ? data.topSupporters : [],
        };
        if (state.activeRoomId === roomId) renderTipLedger(roomId);
      }
    } catch {
      // Non-critical tip ledger fetch failure
    }
  }

  function renderTipLedger(roomId) {
    if (!el.tipLeaderboard || !el.recentTipsList) return;
    const ledger = state.tipsByRoom[roomId] || { tips: [], topSupporters: [] };

    el.tipLeaderboard.innerHTML = '';
    if (!ledger.topSupporters.length) {
      const empty = document.createElement('div');
      empty.className = 'supporter-row';
      empty.textContent = 'Be the first verified supporter in this room.';
      el.tipLeaderboard.appendChild(empty);
    } else {
      ledger.topSupporters.forEach((sup, idx) => {
        const row = document.createElement('div');
        row.className = 'supporter-row';
        const left = document.createElement('span');
        left.textContent = `#${idx + 1} ${sup.senderHandle} (${sup.tipCount}×)`;
        const right = document.createElement('strong');
        right.className = 'mono-num';
        right.textContent = `$${(sup.totalCents / 100).toFixed(2)}`;
        row.appendChild(left);
        row.appendChild(right);
        el.tipLeaderboard.appendChild(row);
      });
    }

    el.recentTipsList.innerHTML = '';
    if (!ledger.tips.length) {
      const empty = document.createElement('div');
      empty.className = 'recent-tip-row';
      empty.textContent = 'No webhook-verified tips recorded yet.';
      el.recentTipsList.appendChild(empty);
    } else {
      ledger.tips.slice(0, 5).forEach((tip) => {
        const row = document.createElement('div');
        row.className = 'recent-tip-row';
        const top = document.createElement('div');
        top.className = 'recent-tip-row__top';
        const who = document.createElement('strong');
        who.textContent = tip.senderHandle;
        const amt = document.createElement('span');
        amt.className = 'mono-num';
        amt.textContent = `$${(tip.amountCents / 100).toFixed(2)}`;
        top.appendChild(who);
        top.appendChild(amt);
        row.appendChild(top);
        if (tip.shoutout) {
          const msg = document.createElement('div');
          msg.className = 'recent-tip-row__msg';
          msg.textContent = tip.shoutout;
          row.appendChild(msg);
        }
        el.recentTipsList.appendChild(row);
      });
    }
  }

  // ========================================================================
  // Room Switching, Reactions, Booth Tabs & Tipping
  // ========================================================================
  async function joinRoom(roomId) {
    const switched = state.activeRoomId !== roomId;
    state.activeRoomId = roomId;

    // Update URL query cleanly for shareable room deep links
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', roomId);
    window.history.replaceState({}, '', nextUrl.toString());

    // Update UI & audio immediately even if WebSocket is reconnecting
    const cachedRoom = getActiveRoom();
    if (cachedRoom) {
      syncRoomUI();
      audioPlayer.syncToRoom(cachedRoom, switched);
    }
    fetchRoomTips(roomId);

    if (socket && socket.connected) {
      socket.emit('room:join', { roomId }, (res) => {
        if (!res?.ok) return;
        const idx = state.rooms.findIndex((r) => r.id === res.room.id);
        if (idx !== -1) state.rooms[idx] = res.room;
        else state.rooms.push(res.room);

        state.messagesByRoom[res.room.id] = res.messages || [];
        if (res.presence) state.presence = res.presence;

        syncRoomUI();
        audioPlayer.syncToRoom(res.room, false);
      });
    } else {
      try {
        const res = await fetch(`/api/rooms/${roomId}/messages`);
        const data = await res.json();
        if (Array.isArray(data.messages)) {
          state.messagesByRoom[roomId] = data.messages;
          if (state.activeRoomId === roomId) renderChatFeed(roomId);
        }
      } catch {
        // Ignore offline fallback failure
      }
    }
  }

  function spawnFloatingReaction(emoji) {
    const span = document.createElement('span');
    span.className = 'floating-react';
    span.textContent = emoji;
    span.style.left = `${22 + Math.random() * 56}%`;
    el.reactionLayer.appendChild(span);
    window.setTimeout(() => span.remove(), 2150);
  }

  function setMobileView(view) {
    state.mobileView = view;
    document.body.dataset.mobileView = view;
    if (el.mobileNavBar) {
      el.mobileNavBar.querySelectorAll('.mobile-nav__item').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.mobileTab === view);
      });
    }
    if (view === 'rooms') {
      document.getElementById('roomsSection')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (view === 'queue') {
      switchBoothTab('queue');
      el.tabQueueBtn?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (view === 'booth') {
      if (state.activeBoothTab === 'queue') switchBoothTab('chat');
      document.querySelector('.studio-booth-panel')?.scrollIntoView({ behavior: 'smooth' });
    } else if (view === 'stage') {
      el.studioSection?.scrollIntoView({ behavior: 'smooth' });
    }
  }

  function switchBoothTab(tabName) {
    state.activeBoothTab = tabName;
    const isChat = tabName === 'chat';
    const isPeople = tabName === 'people';
    const isQueue = tabName === 'queue';
    const isTip = tabName === 'tip';

    el.tabChatBtn.classList.toggle('is-active', isChat);
    el.tabChatBtn.setAttribute('aria-selected', String(isChat));
    if (el.tabPeopleBtn) {
      el.tabPeopleBtn.classList.toggle('is-active', isPeople);
      el.tabPeopleBtn.setAttribute('aria-selected', String(isPeople));
    }
    el.tabQueueBtn.classList.toggle('is-active', isQueue);
    el.tabQueueBtn.setAttribute('aria-selected', String(isQueue));
    el.tabTipBtn.classList.toggle('is-active', isTip);
    el.tabTipBtn.setAttribute('aria-selected', String(isTip));

    el.panelChat.classList.toggle('is-active', isChat);
    el.panelChat.hidden = !isChat;
    if (el.panelPeople) {
      el.panelPeople.classList.toggle('is-active', isPeople);
      el.panelPeople.hidden = !isPeople;
    }
    el.panelQueue.classList.toggle('is-active', isQueue);
    el.panelQueue.hidden = !isQueue;
    el.panelTip.classList.toggle('is-active', isTip);
    el.panelTip.hidden = !isTip;

    if (isChat) {
      el.chatUnreadDot.hidden = true;
      el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    } else if (isPeople) {
      renderParticipantList(getActiveRoom());
    } else if (isTip) {
      fetchRoomTips(state.activeRoomId);
    }
  }

  function setSelectedTipAmount(amt) {
    const clean = Math.max(1, Math.min(500, Math.round(Number(amt) || 5)));
    state.selectedTipAmount = clean;
    el.customTipInput.value = String(clean);
    el.sendTipBtnText.textContent = `Send $${clean} Tip Wave`;

    document.querySelectorAll('.tip-chip').forEach((chip) => {
      chip.classList.toggle('is-selected', Number(chip.dataset.amount) === clean);
    });
  }

  function showTipToast(tip) {
    const dollars = (tip.amountCents / 100).toFixed(0);
    state.shockwaves.push({ progress: 0 }, { progress: -0.18 });
    audioPlayer.playTipChime();
    spawnFloatingReaction('⚡');
    spawnFloatingReaction('✨');

    el.tipToastTitle.textContent = `Webhook Verified · $${dollars} Tip to ${tip.djName}`;
    el.tipToastMsg.textContent = tip.shoutout;
    el.tipToastOverlay.hidden = false;

    window.clearTimeout(showTipToast.timer);
    showTipToast.timer = window.setTimeout(() => {
      el.tipToastOverlay.hidden = true;
    }, 4500);
  }

  async function handleSendTip() {
    const room = getActiveRoom();
    if (!room) return;
    const amountDollars = state.selectedTipAmount;
    const shoutout = el.tipShoutoutInput.value.trim();

    el.sendTipBtn.disabled = true;
    el.tipStatusLog.hidden = false;
    el.tipStatusLog.textContent = '1/3 Creating idempotent PaymentIntent...';

    try {
      const intentRes = await fetch('/api/tips/create-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId: room.id,
          amountDollars,
          shoutout,
          senderHandle: state.user.handle,
        }),
      });
      const intentData = await intentRes.json();
      if (!intentRes.ok) throw new Error(intentData.error || 'Failed to create tip intent');

      if (intentData.demoWebhook) {
        el.tipStatusLog.textContent = '2/3 Verifying HMAC webhook signature & DB ledger...';
        const hookRes = await fetch('/api/webhooks/payment', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-soundwave-signature': intentData.demoWebhook.signature,
          },
          body: JSON.stringify(intentData.demoWebhook.payload),
        });
        const hookData = await hookRes.json();
        if (!hookRes.ok) throw new Error(hookData.error || 'Webhook verification failed');

        el.tipStatusLog.textContent = `3/3 Confirmed & broadcasted to ${room.code}!`;
        el.tipShoutoutInput.value = '';
        if (hookData.tip && typeof hookData.tipTotalCents === 'number') {
          room.dj.tipTotalCents = hookData.tipTotalCents;
          updateTipJarDisplay(room);
          if (!socket?.connected) showTipToast(hookData.tip);
        }
        await fetchRoomTips(room.id);
        switchBoothTab('chat');
      } else {
        el.tipStatusLog.textContent = 'Payment intent created; awaiting live gateway webhook.';
      }
    } catch (err) {
      el.tipStatusLog.textContent = `Error: ${err.message}`;
    } finally {
      el.sendTipBtn.disabled = false;
    }
  }

  // ========================================================================
  // Passwordless Visitor Session & Display Handle Customization
  // ========================================================================
  function reconnectSocketWithSession() {
    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
      socket = null;
    }
    if (state.user) {
      connectSocket();
    }
  }

  async function completeSessionEntry(user) {
    state.user = user;
    el.authModal.hidden = true;

    try {
      const roomsRes = await fetch('/api/rooms');
      if (roomsRes.ok) {
        const roomsData = await roomsRes.json();
        if (Array.isArray(roomsData.rooms)) state.rooms = roomsData.rooms;
        if (roomsData.presence) state.presence = roomsData.presence;
        state.blobUploadEnabled = Boolean(roomsData.blobUploadEnabled);

        const requestedRoom = new URLSearchParams(window.location.search).get('room');
        if (requestedRoom && state.rooms.some((r) => r.id === requestedRoom)) {
          state.activeRoomId = requestedRoom;
        } else if (!state.rooms.some((r) => r.id === state.activeRoomId)) {
          state.activeRoomId = state.rooms[0]?.id || '';
        }
      }
    } catch {
      // Non-fatal initial room refresh
    }

    syncUserUI();
    syncRoomUI();
    if (state.activeRoomId) fetchRoomTips(state.activeRoomId);
    reconnectSocketWithSession();
  }

  async function handleProfileSave(e) {
    e.preventDefault();
    el.profileMsg.hidden = true;
    el.profileMsg.classList.remove('modal-success');
    const body = {
      handle: el.profileHandleInput.value.trim(),
    };

    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update handle');
      state.user = data.user;
      el.profileMsg.textContent = `Updated handle to ${data.user.handle}`;
      el.profileMsg.classList.add('modal-success');
      el.profileMsg.hidden = false;
      syncUserUI();
      reconnectSocketWithSession();
    } catch (err) {
      el.profileMsg.textContent = err.message;
      el.profileMsg.hidden = false;
    }
  }

  async function handleRandomizeHandle() {
    el.profileMsg.hidden = true;
    el.profileMsg.classList.remove('modal-success');
    try {
      const res = await fetch('/api/auth/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate handle');
      state.user = data.user;
      el.profileHandleInput.value = data.user.handle;
      el.profileMsg.textContent = `Switched handle to ${data.user.handle}`;
      el.profileMsg.classList.add('modal-success');
      el.profileMsg.hidden = false;
      syncUserUI();
      reconnectSocketWithSession();
    } catch (err) {
      el.profileMsg.textContent = err.message;
      el.profileMsg.hidden = false;
    }
  }

  function setTrackModalMode(mode) {
    state.trackModalMode = mode;
    const isFile = mode === 'file';
    el.trackTabFile.classList.toggle('is-active', isFile);
    el.trackTabUrl.classList.toggle('is-active', !isFile);
    el.trackFileField.hidden = !isFile;
    el.trackUrlField.hidden = isFile;
    el.trackErrorMsg.hidden = true;
  }

  function decodeId3Text(bytes) {
    if (!bytes || !bytes.length) return '';
    const enc = bytes[0];
    const data = bytes.subarray(1);
    const clean = (str) => String(str || '').replace(/[\u0000\uFEFF]+/g, '').trim();
    try {
      if (enc === 2) {
        return clean(new TextDecoder('utf-16be').decode(data));
      }
      if (enc === 1) {
        if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
          return clean(new TextDecoder('utf-16be').decode(data.subarray(2)));
        }
        if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) {
          return clean(new TextDecoder('utf-16le').decode(data.subarray(2)));
        }
        return clean(new TextDecoder('utf-16le').decode(data));
      }
      if (enc === 3) {
        return clean(new TextDecoder('utf-8').decode(data));
      }
      return clean(new TextDecoder('latin1').decode(data));
    } catch {
      return '';
    }
  }

  async function readClientId3Tags(file) {
    const out = { title: '', artist: '', bpm: null };
    try {
      const head = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
      if (head.length >= 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
        const ver = head[3];
        const tagSize =
          ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
        let pos = 10;
        if (ver >= 3 && (head[5] & 0x40)) {
          const extSize = (head[10] << 24) | (head[11] << 16) | (head[12] << 8) | head[13];
          pos += Math.max(0, extSize);
        }
        const limit = Math.min(head.length, 10 + tagSize);
        while (pos + 10 <= limit) {
          const frameId = String.fromCharCode(head[pos], head[pos + 1], head[pos + 2], head[pos + 3]);
          if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
          const frameSize =
            ver === 4
              ? ((head[pos + 4] & 0x7f) << 21) |
                ((head[pos + 5] & 0x7f) << 14) |
                ((head[pos + 6] & 0x7f) << 7) |
                (head[pos + 7] & 0x7f)
              : (head[pos + 4] << 24) | (head[pos + 5] << 16) | (head[pos + 6] << 8) | head[pos + 7];
          if (frameSize <= 0 || pos + 10 + frameSize > limit) break;
          const val = decodeId3Text(head.subarray(pos + 10, pos + 10 + frameSize));
          if (frameId === 'TIT2' && val) out.title = val;
          if ((frameId === 'TPE1' || frameId === 'TPE2') && !out.artist && val) out.artist = val;
          if (frameId === 'TBPM' && val) {
            const b = Number.parseInt(val, 10);
            if (b >= 50 && b <= 220) out.bpm = b;
          }
          pos += 10 + frameSize;
        }
      }

      if (!out.title && file.size >= 128) {
        const tail = new Uint8Array(await file.slice(file.size - 128).arrayBuffer());
        if (tail[0] === 0x54 && tail[1] === 0x41 && tail[2] === 0x47) {
          const dec = new TextDecoder('latin1');
          out.title = dec.decode(tail.subarray(3, 33)).replace(/\0+$/, '').trim();
          out.artist = dec.decode(tail.subarray(33, 63)).replace(/\0+$/, '').trim();
        }
      }
    } catch {
      // Ignore client tag parse errors
    }
    return out;
  }

  function readClientAudioDuration(file) {
    return new Promise((resolve) => {
      const objUrl = URL.createObjectURL(file);
      const probe = new Audio();
      const finish = (dur) => {
        URL.revokeObjectURL(objUrl);
        resolve(Number.isFinite(dur) && dur > 0 ? Number(dur.toFixed(2)) : 180);
      };
      probe.preload = 'metadata';
      probe.addEventListener('loadedmetadata', () => finish(probe.duration), { once: true });
      probe.addEventListener('error', () => finish(180), { once: true });
      probe.src = objUrl;
    });
  }

  function parseFilenameClientFallback(filename) {
    const base = String(filename || '').replace(/\.[^/.]+$/, '').trim();
    const cleaned = base.replace(/^\d{1,2}\s*[-._)]\s*/, '').replace(/_-_/g, ' - ').trim();
    const match = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (match) return { artist: match[1].trim(), title: match[2].trim() };
    return { artist: '', title: cleaned.replace(/_/g, ' ') };
  }

  async function handleTrackFileSelected() {
    const file = el.newTrackFile.files?.[0];
    if (!file) {
      el.trackMetaBadge.hidden = true;
      return;
    }

    el.trackErrorMsg.hidden = true;
    const quick = parseFilenameClientFallback(file.name);
    el.newTrackTitle.value = quick.title;
    el.newTrackArtist.value = quick.artist;
    el.trackMetaBadge.hidden = false;
    el.trackMetaBadge.textContent = 'Reading embedded audio tags...';

    const [id3, durationSec] = await Promise.all([readClientId3Tags(file), readClientAudioDuration(file)]);
    state.detectedDurationSec = durationSec;

    if (id3.title || id3.artist || id3.bpm) {
      if (id3.title) el.newTrackTitle.value = id3.title;
      if (id3.artist) el.newTrackArtist.value = id3.artist;
      if (id3.bpm) el.newTrackBpm.value = String(id3.bpm);
      const label = id3.title && id3.artist ? 'Detected from embedded audio tags' : 'Detected from tags + filename';
      el.trackMetaBadge.textContent = `${label} · ${formatDuration(durationSec)}`;
      return;
    }

    // Fallback to server inspect only for files <= 3.5 MB (for M4A/FLAC/OGG containers)
    if (file.size <= 3.5 * 1024 * 1024) {
      try {
        const fd = new FormData();
        fd.append('audio', file);
        const res = await fetch('/api/tracks/inspect', { method: 'POST', body: fd });
        if (res.ok) {
          const { metadata } = await res.json();
          if (metadata) {
            el.newTrackTitle.value = metadata.title || quick.title;
            el.newTrackArtist.value = metadata.artist || quick.artist;
            if (metadata.bpm) el.newTrackBpm.value = String(metadata.bpm);
            state.detectedDurationSec = metadata.durationSec || durationSec;
            const sourceText =
              metadata.source === 'embedded_tags'
                ? 'Detected from embedded audio tags'
                : metadata.source === 'mixed'
                  ? 'Detected from tags + filename'
                  : 'Auto-parsed from filename';
            el.trackMetaBadge.textContent = `${sourceText} · ${formatDuration(state.detectedDurationSec)}`;
            return;
          }
        }
      } catch {
        // Fall through to filename badge
      }
    }

    el.trackMetaBadge.textContent = `Auto-parsed from filename · ${formatDuration(durationSec)}`;
  }

  async function handleUploadTrackSubmit(e) {
    e.preventDefault();
    const room = getActiveRoom();
    if (!room) return;
    el.trackErrorMsg.hidden = true;
    el.uploadTrackSubmitBtn.disabled = true;

    try {
      const titleVal = el.newTrackTitle.value.trim();
      const artistVal = el.newTrackArtist.value.trim();
      const bpmVal = el.newTrackBpm.value.trim();
      let uploadedResult = null;

      if (state.trackModalMode === 'url') {
        const audioUrl = el.newTrackUrl.value.trim();
        if (!audioUrl) throw new Error('Enter a direct audio URL');
        const res = await fetch(`/api/rooms/${room.id}/tracks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: titleVal || 'Stream Track',
            artist: artistVal || room.dj.name,
            bpm: bpmVal || 124,
            durationSec: 180,
            audioUrl,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to queue URL');
        uploadedResult = data;
      } else {
        const file = el.newTrackFile.files?.[0];
        if (!file) throw new Error('Select an audio file first');

        if (state.blobUploadEnabled) {
          el.trackMetaBadge.hidden = false;
          el.trackMetaBadge.textContent = 'Uploading audio directly to Blob CDN...';

          const presignRes = await fetch('/api/blob/presign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: file.name }),
          });
          const presignData = await presignRes.json();
          if (!presignRes.ok) throw new Error(presignData.error || 'Failed to get Blob upload URL');

          const putRes = await fetch(presignData.presignedUrl, {
            method: 'PUT',
            headers: { 'content-type': file.type || 'audio/mpeg' },
            body: file,
          });
          if (!putRes.ok) throw new Error('Direct Blob upload failed');
          const blobResult = await putRes.json();

          const regRes = await fetch(`/api/rooms/${room.id}/tracks`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: titleVal || parseFilenameClientFallback(file.name).title,
              artist: artistVal || room.dj.name,
              bpm: bpmVal || 124,
              durationSec: state.detectedDurationSec || 180,
              audioUrl: blobResult.url,
            }),
          });
          const regData = await regRes.json();
          if (!regRes.ok) throw new Error(regData.error || 'Failed to queue uploaded track');
          uploadedResult = regData;
        } else {
          const formData = new FormData();
          if (titleVal) formData.append('title', titleVal);
          if (artistVal) formData.append('artist', artistVal);
          if (bpmVal) formData.append('bpm', bpmVal);
          formData.append('audio', file);

          const res = await fetch(`/api/rooms/${room.id}/tracks`, {
            method: 'POST',
            body: formData,
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Upload failed');
          uploadedResult = data;
        }
      }

      if (uploadedResult?.room) {
        const idx = state.rooms.findIndex((r) => r.id === uploadedResult.room.id);
        if (idx !== -1) state.rooms[idx] = uploadedResult.room;
      }

      el.trackForm.reset();
      el.trackMetaBadge.hidden = true;
      el.trackModal.hidden = true;

      // Immediately cue & play the uploaded song so sound begins right away
      const activeRoom = getActiveRoom();
      const addedTrack = uploadedResult?.track;
      if (activeRoom && addedTrack) {
        state.localStopped = false;
        if (!state.audioUnlocked) dismissEntryGate(false, true);
        const canControl = canManageRoom(activeRoom);
        const addedIdx = (activeRoom.tracks || []).findIndex((t) => t.id === addedTrack.id);
        switchBoothTab('queue');
        if (canControl && addedIdx !== -1) {
          delete state.localPreviewByRoom[activeRoom.id];
          emitDjControl({ roomId: activeRoom.id, action: 'select', trackIndex: addedIdx });
        } else {
          state.localPreviewByRoom[activeRoom.id] = { track: addedTrack, startedAtMs: Date.now() };
          syncRoomUI();
          audioPlayer.syncToRoom(activeRoom, true);
        }
      }
    } catch (err) {
      el.trackErrorMsg.textContent = err.message;
      el.trackErrorMsg.hidden = false;
    } finally {
      el.uploadTrackSubmitBtn.disabled = false;
    }
  }

  async function handleCreateRoomSubmit(e) {
    e.preventDefault();
    el.createRoomError.hidden = true;
    const name = el.newRoomName.value.trim();
    const genre = el.newRoomGenre.value.trim() || 'Electronic';
    const themeKey = el.newRoomTheme.value || 'violet';
    const djName = el.newRoomDjName.value.trim() || state.user.handle;
    const djBio = el.newRoomBio.value.trim() || 'Live curated silent disco set';

    if (!name) {
      el.createRoomError.textContent = 'Please provide a room name.';
      el.createRoomError.hidden = false;
      return;
    }

    el.createRoomSubmitBtn.disabled = true;
    ensureAudioUnlockedFromGesture();
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, genre, themeKey, djName, djBio }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create room');

      if (data.room) {
        const shouldOpenQr = Boolean(el.openQrAfterCreate?.checked);
        const exists = state.rooms.some((r) => r.id === data.room.id);
        if (!exists) state.rooms.push(data.room);
        el.createRoomForm.reset();
        if (el.openQrAfterCreate) el.openQrAfterCreate.checked = true;
        el.createRoomModal.hidden = true;
        await joinRoom(data.room.id);
        audioPlayer.syncToRoom(data.room, false);
        updateLocalPlaybackUI(data.room);
        setMobileView('stage');
        if (shouldOpenQr) {
          openQrShareModal(data.room);
        }
      }
    } catch (err) {
      el.createRoomError.textContent = err.message;
      el.createRoomError.hidden = false;
    } finally {
      el.createRoomSubmitBtn.disabled = false;
    }
  }

  // ========================================================================
  // Unified Real-Time Control, Chat, Moderation & Live Sync (Socket + HTTP)
  // ========================================================================
  function applySyncedRoomUpdate(room, forceSeek = true) {
    if (!room) return;
    delete state.localPreviewByRoom[room.id];
    const idx = state.rooms.findIndex((r) => r.id === room.id);
    if (idx !== -1) state.rooms[idx] = room;
    else state.rooms.push(room);
    if (room.id === state.activeRoomId) {
      syncRoomUI();
      audioPlayer.syncToRoom(room, forceSeek);
    } else {
      renderChannelList();
      renderRoomShowcase();
    }
  }

  async function emitDjControl({ roomId, action, seekMs, trackIndex }) {
    const targetId = roomId || state.activeRoomId;
    if (!targetId) return;
    if (socket && socket.connected) {
      socket.emit('dj:control', { roomId: targetId, action, seekMs, trackIndex });
      return;
    }
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(targetId)}/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, seekMs, trackIndex }),
      });
      const data = await res.json();
      if (res.ok && data.room) {
        applySyncedRoomUpdate(data.room, true);
      }
    } catch {
      // Ignore transient HTTP control error
    }
  }

  async function sendChatMessage(roomId, body) {
    const targetId = roomId || state.activeRoomId;
    if (!targetId || !body) return { ok: false };
    if (socket && socket.connected) {
      return new Promise((resolve) => {
        socket.emit('chat:send', { roomId: targetId, body }, (res) => resolve(res || { ok: false }));
      });
    }
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(targetId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, error: data.error || 'Chat failed' };
      if (data.message) pushUniqueChatMessage(data.message);
      return { ok: true, message: data.message };
    } catch {
      return { ok: false, error: 'Network error' };
    }
  }

  async function emitModeration({ roomId, action, targetHandle, messageId }) {
    const targetId = roomId || state.activeRoomId;
    if (!targetId) return;
    if (socket && socket.connected) {
      socket.emit('dj:moderate', { roomId: targetId, action, targetHandle, messageId });
      return;
    }
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(targetId)}/moderate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, targetHandle, messageId }),
      });
      if (res.ok && action === 'delete_message' && messageId) {
        const list = state.messagesByRoom[targetId] || [];
        state.messagesByRoom[targetId] = list.filter((m) => m.id !== messageId);
        if (targetId === state.activeRoomId) {
          el.chatMessages.querySelector(`[data-message-id="${messageId}"]`)?.remove();
        }
      } else if (res.ok) {
        await pollLiveRoomState();
      }
    } catch {
      // Ignore transient moderation error
    }
  }

  async function emitReaction(emoji) {
    if (!emoji || !state.activeRoomId) return;
    if (socket && socket.connected) {
      socket.emit('reaction:send', { roomId: state.activeRoomId, emoji });
      return;
    }
    spawnFloatingReaction(emoji);
    fetch(`/api/rooms/${encodeURIComponent(state.activeRoomId)}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emoji }),
    }).catch(() => {});
  }

  async function pollLiveRoomState() {
    if (state.socketConnected || !state.user || !state.activeRoomId || document.hidden || state.livePollInFlight) {
      return;
    }
    state.livePollInFlight = true;
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(state.activeRoomId)}/state`, { cache: 'no-store' });
      if (!res.ok) {
        if (res.status === 404) await refreshRoomsCatalog(false);
        return;
      }
      const data = await res.json();
      if (!data.room) return;

      const prevRoom = state.rooms.find((r) => r.id === data.room.id);
      const roomChanged =
        !prevRoom ||
        prevRoom.currentTrackIndex !== data.room.currentTrackIndex ||
        prevRoom.isPlaying !== data.room.isPlaying ||
        prevRoom.startedAtMs !== data.room.startedAtMs ||
        prevRoom.pausedOffsetMs !== data.room.pausedOffsetMs ||
        (prevRoom.tracks?.length || 0) !== (data.room.tracks?.length || 0) ||
        prevRoom.dj?.tipTotalCents !== data.room.dj?.tipTotalCents;

      const prevCount = state.presence.counts?.[data.room.id] ?? -1;
      if (data.presence) state.presence = data.presence;
      const nextCount = state.presence.counts?.[data.room.id] ?? -1;

      if (Array.isArray(data.messages)) {
        const existingIds = new Set((state.messagesByRoom[data.room.id] || []).map((m) => m.id));
        const hasNewMsgs =
          data.messages.some((m) => !existingIds.has(m.id)) ||
          data.messages.length !== existingIds.size;
        if (hasNewMsgs) {
          state.messagesByRoom[data.room.id] = data.messages;
          if (!roomChanged && data.room.id === state.activeRoomId) {
            renderChatFeed(data.room.id);
          }
        }
      }

      if (roomChanged) {
        applySyncedRoomUpdate(data.room, true);
      } else if (prevCount !== nextCount) {
        renderCrowdAura();
        renderParticipantList(data.room);
        renderChannelList();
      }
    } catch {
      // Ignore transient poll hiccups
    } finally {
      state.livePollInFlight = false;
    }
  }

  // ========================================================================
  // Socket.io Connection & Event Subscriptions
  // ========================================================================
  function connectSocket() {
    if (!state.user) return;
    socket = io({
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => {
      state.socketConnected = true;
      el.syncPillLabel.textContent = 'SOCKET SYNC LOCKED';
      el.syncStatusBadge.textContent = 'CONNECTED';
      el.syncPulseDot.style.background = '#10e5a4';
      runClockSyncBurst(6);
      if (state.activeRoomId) joinRoom(state.activeRoomId);
    });

    socket.on('auth:role-updated', async ({ user }) => {
      if (user) {
        state.user = user;
        await fetch('/api/auth/me').catch(() => {});
        syncUserUI();
        syncRoomUI();
      }
    });

    socket.on('disconnect', () => {
      state.socketConnected = false;
      el.syncPillLabel.textContent = 'HTTP LIVE SYNC';
      el.syncStatusBadge.textContent = 'LIVE SYNC';
      el.syncPulseDot.style.background = '#C7FF45';
    });

    socket.on('presence:update', (presence) => {
      state.presence = presence;
      renderChannelList();
      renderRoomShowcase();
      renderCrowdAura();
      renderParticipantList(getActiveRoom());
    });

    socket.on('room:sync', ({ room }) => {
      delete state.localPreviewByRoom[room.id];
      const idx = state.rooms.findIndex((r) => r.id === room.id);
      if (idx !== -1) state.rooms[idx] = room;
      if (room.id === state.activeRoomId) {
        syncRoomUI();
        audioPlayer.syncToRoom(room, true);
      } else {
        renderChannelList();
        renderRoomShowcase();
      }
    });

    socket.on('room:deleted', ({ roomId }) => {
      delete state.localPreviewByRoom[roomId];
      delete state.messagesByRoom[roomId];
      delete state.tipsByRoom[roomId];
      state.rooms = state.rooms.filter((r) => r.id !== roomId);
      if (state.activeRoomId === roomId) {
        state.activeRoomId = state.rooms[0]?.id || '';
        if (state.activeRoomId) {
          joinRoom(state.activeRoomId);
        } else {
          audioPlayer.pause();
          state.currentAudioUrl = '';
          syncRoomUI();
        }
      }
    });

    socket.on('rooms:catalog-update', ({ rooms }) => {
      if (!Array.isArray(rooms)) return;
      state.rooms = rooms;
      if (!state.rooms.some((r) => r.id === state.activeRoomId)) {
        state.activeRoomId = state.rooms[0]?.id || '';
      }
      syncRoomUI();
    });

    socket.on('chat:message', (msg) => {
      pushUniqueChatMessage(msg);
    });

    socket.on('chat:deleted', ({ roomId, messageId }) => {
      const list = state.messagesByRoom[roomId] || [];
      state.messagesByRoom[roomId] = list.filter((m) => m.id !== messageId);
      if (roomId === state.activeRoomId) {
        el.chatMessages.querySelector(`[data-message-id="${messageId}"]`)?.remove();
      }
    });

    socket.on('room:moderation', ({ roomId, action, targetHandle }) => {
      if (roomId === state.activeRoomId && String(targetHandle || '').toLowerCase() === state.user.handle.toLowerCase()) {
        el.chatInput.placeholder = action === 'mute' ? 'Muted in this room by the DJ.' : 'Speak to the room...';
      }
    });

    socket.on('reaction:burst', ({ roomId, emoji }) => {
      if (roomId === state.activeRoomId) {
        spawnFloatingReaction(emoji);
      }
    });

    socket.on('tip:confirmed', ({ tip, tipTotalCents }) => {
      const room = state.rooms.find((r) => r.id === tip.roomId);
      if (room) {
        room.dj.tipTotalCents = tipTotalCents;
        if (room.id === state.activeRoomId) {
          updateTipJarDisplay(room);
          showTipToast(tip);
          fetchRoomTips(room.id);
        }
      }
    });
  }

  // ========================================================================
  // Entry & DOM Bindings
  // ========================================================================
  function ensureAudioUnlockedFromGesture() {
    state.localStopped = false;
    if (!state.audioUnlocked) {
      state.isMuted = false;
      state.audioUnlocked = true;
      el.iconUnmuted?.classList.remove('hidden');
      el.iconMuted?.classList.add('hidden');
      if (el.enterDiscoBtn) {
        el.enterDiscoBtn.innerHTML = '<span class="btn-lime__dot" aria-hidden="true"></span><span>LIVE IN STUDIO · JUMP TO DECK</span><span aria-hidden="true">→</span>';
      }
    }
    audioPlayer.init();
    audioPlayer.setVolume(state.volume, state.isMuted);
  }

  function dismissEntryGate(mutedMode, skipScroll = false) {
    state.isMuted = mutedMode;
    state.audioUnlocked = true;
    state.localStopped = false;
    audioPlayer.init();
    audioPlayer.setVolume(state.volume, state.isMuted);
    runClockSyncBurst(4).then(() => {
      audioPlayer.syncToRoom(getActiveRoom(), false);
    });
    audioPlayer.syncToRoom(getActiveRoom(), false);

    el.iconUnmuted.classList.toggle('hidden', state.isMuted);
    el.iconMuted.classList.toggle('hidden', !state.isMuted);

    if (!state.rooms.length && !skipScroll) {
      if (isDjOrAdmin()) {
        el.createRoomError.hidden = true;
        el.createRoomModal.hidden = false;
        return;
      }
      syncRoomUI();
      document.getElementById('roomsSection')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    if (el.enterDiscoBtn) {
      el.enterDiscoBtn.innerHTML = '<span class="btn-lime__dot" aria-hidden="true"></span><span>LIVE IN STUDIO · JUMP TO DECK</span><span aria-hidden="true">→</span>';
    }
    syncRoomUI();
    if (!skipScroll && el.studioSection) {
      el.studioSection.scrollIntoView({ behavior: 'smooth' });
    }
  }

  function bindEvents() {
    el.enterDiscoBtn.addEventListener('click', () => dismissEntryGate(false));
    el.enterMutedBtn.addEventListener('click', () => dismissEntryGate(true));
    if (el.deleteActiveRoomBtn) {
      el.deleteActiveRoomBtn.addEventListener('click', () => {
        if (state.activeRoomId) handleDeleteRoom(state.activeRoomId);
      });
    }
    if (el.exploreRoomsHeroBtn) {
      el.exploreRoomsHeroBtn.addEventListener('click', () => {
        document.getElementById('roomsSection')?.scrollIntoView({ behavior: 'smooth' });
      });
    }
    if (el.syncSectionBurstBtn) {
      el.syncSectionBurstBtn.addEventListener('click', () => runClockSyncBurst(5));
    }
    if (el.stickyJumpStudioBtn) {
      el.stickyJumpStudioBtn.addEventListener('click', () => {
        el.studioSection?.scrollIntoView({ behavior: 'smooth' });
      });
    }
    if (el.followDjBtn) {
      el.followDjBtn.addEventListener('click', toggleFollowDj);
    }

    el.muteToggleBtn.addEventListener('click', () => {
      if (!state.audioUnlocked) {
        dismissEntryGate(false);
        return;
      }
      state.isMuted = !state.isMuted;
      audioPlayer.setVolume(state.volume, state.isMuted);
      el.iconUnmuted.classList.toggle('hidden', state.isMuted);
      el.iconMuted.classList.toggle('hidden', !state.isMuted);
    });

    el.masterVolume.addEventListener('input', (e) => {
      state.volume = Number(e.target.value) / 100;
      if (state.volume > 0 && state.isMuted) {
        state.isMuted = false;
        el.iconUnmuted.classList.remove('hidden');
        el.iconMuted.classList.add('hidden');
      }
      audioPlayer.setVolume(state.volume, state.isMuted);
    });

    el.syncPillBtn.addEventListener('click', () => {
      const willOpen = el.syncPopover.hidden;
      el.syncPopover.hidden = !willOpen;
      el.syncPillBtn.setAttribute('aria-expanded', String(willOpen));
    });

    document.addEventListener('click', (e) => {
      if (!el.syncPopover.hidden && !el.syncPillBtn.contains(e.target) && !el.syncPopover.contains(e.target)) {
        el.syncPopover.hidden = true;
        el.syncPillBtn.setAttribute('aria-expanded', 'false');
      }
    });

    document.querySelectorAll('.react-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        emitReaction(btn.dataset.react || '✨');
      });
    });

    el.tabChatBtn.addEventListener('click', () => switchBoothTab('chat'));
    if (el.tabPeopleBtn) {
      el.tabPeopleBtn.addEventListener('click', () => switchBoothTab('people'));
    }
    el.tabQueueBtn.addEventListener('click', () => switchBoothTab('queue'));
    el.tabTipBtn.addEventListener('click', () => switchBoothTab('tip'));
    el.openTipModalTopBtn.addEventListener('click', () => {
      switchBoothTab('tip');
      el.studioSection?.scrollIntoView({ behavior: 'smooth' });
      setMobileView('booth');
    });

    // Web Audio 3-Band EQ Presets
    document.querySelectorAll('.eq-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.eq || 'studio';
        document.querySelectorAll('.eq-chip').forEach((b) => {
          b.classList.toggle('is-active', b === btn);
        });
        audioPlayer.setEqPreset(preset);
      });
    });

    // Share / Copy Invite Deep Link & QR Share Modal
    async function copyTextWithFallback(text) {
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch {
        // Fallback to execCommand below
      }
      if (!copied) {
        try {
          const tmp = document.createElement('input');
          tmp.value = text;
          tmp.style.position = 'fixed';
          tmp.style.opacity = '0';
          document.body.appendChild(tmp);
          tmp.select();
          copied = document.execCommand('copy');
          tmp.remove();
        } catch {
          copied = false;
        }
      }
      return copied;
    }

    el.shareRoomBtn.addEventListener('click', async () => {
      const room = getActiveRoom();
      const shareUrl = `${window.location.origin}/?room=${encodeURIComponent(room?.id || state.activeRoomId)}`;
      const copied = await copyTextWithFallback(shareUrl);
      el.shareRoomLabel.textContent = copied ? 'Copied!' : 'Invite Ready';
      window.clearTimeout(el.shareRoomBtn._copyTimer);
      el.shareRoomBtn._copyTimer = window.setTimeout(() => {
        el.shareRoomLabel.textContent = 'COPY INVITE';
      }, 1800);
    });

    if (el.shareQrBtn) {
      el.shareQrBtn.addEventListener('click', () => {
        const room = getActiveRoom();
        if (room) openQrShareModal(room);
      });
    }
    if (el.closeQrModalBtn) {
      el.closeQrModalBtn.addEventListener('click', () => {
        el.qrShareModal.hidden = true;
      });
    }
    if (el.qrShareModal) {
      el.qrShareModal.addEventListener('click', (e) => {
        if (e.target === el.qrShareModal) el.qrShareModal.hidden = true;
      });
    }
    if (el.qrCopyLinkBtn) {
      el.qrCopyLinkBtn.addEventListener('click', async () => {
        const copied = await copyTextWithFallback(el.qrShareUrlInput.value);
        setQrStatus(copied ? 'Invite link copied to clipboard!' : 'Select and copy the link above.');
      });
    }
    if (el.qrNativeShareBtn) {
      el.qrNativeShareBtn.addEventListener('click', handleQrNativeShare);
    }
    if (el.qrCopyImageBtn) {
      el.qrCopyImageBtn.addEventListener('click', handleQrCopyImage);
    }
    if (el.qrDownloadBtn) {
      el.qrDownloadBtn.addEventListener('click', handleQrDownload);
    }

    el.chatForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = el.chatInput.value.trim();
      if (!body) return;
      const res = await sendChatMessage(state.activeRoomId, body);
      if (res?.ok) {
        el.chatInput.value = '';
      } else if (res?.error) {
        el.chatInput.value = '';
        el.chatInput.placeholder = res.error;
      }
    });

    document.querySelectorAll('.tip-chip').forEach((chip) => {
      chip.addEventListener('click', () => setSelectedTipAmount(chip.dataset.amount));
    });
    el.customTipInput.addEventListener('input', (e) => setSelectedTipAmount(e.target.value));
    el.sendTipBtn.addEventListener('click', handleSendTip);

    // Listener Playback Controls (Always visible: local Stop / Play & Re-Sync)
    const toggleLocalListen = () => {
      const room = getActiveRoom();
      if (!state.audioUnlocked) {
        state.localStopped = false;
        dismissEntryGate(false);
        return;
      }
      state.localStopped = !state.localStopped;
      if (state.localStopped) {
        audioPlayer.pause();
      } else {
        audioPlayer.init();
        runClockSyncBurst(3).then(() => audioPlayer.syncToRoom(room, false));
        audioPlayer.syncToRoom(room, false);
      }
      updateLocalPlaybackUI(room);
    };

    el.localStopPlayBtn.addEventListener('click', toggleLocalListen);
    if (el.stickyStopPlayBtn) {
      el.stickyStopPlayBtn.addEventListener('click', toggleLocalListen);
    }
    if (el.miniStopPlayBtn) {
      el.miniStopPlayBtn.addEventListener('click', toggleLocalListen);
    }
    if (el.mobileMiniJumpBtn) {
      el.mobileMiniJumpBtn.addEventListener('click', () => setMobileView('stage'));
    }
    if (el.mobileNavBar) {
      el.mobileNavBar.querySelectorAll('.mobile-nav__item').forEach((btn) => {
        btn.addEventListener('click', () => setMobileView(btn.dataset.mobileTab || 'stage'));
      });
    }

    el.resyncNowBtn.addEventListener('click', () => {
      const room = getActiveRoom();
      if (room) delete state.localPreviewByRoom[room.id];
      state.localStopped = false;
      if (!state.audioUnlocked) {
        dismissEntryGate(false);
        return;
      }
      syncRoomUI();
      runClockSyncBurst(4).then(() => audioPlayer.syncToRoom(room, false));
      updateLocalPlaybackUI(room);
    });

    // DJ Timeline Scrubbing
    if (el.timelineTrack) {
      el.timelineTrack.addEventListener('click', (e) => {
        const room = getActiveRoom();
        const track = getCurrentTrack(room);
        if (!canManageRoom(room) || !room || !track) return;
        ensureAudioUnlockedFromGesture();
        const rect = el.timelineTrack.getBoundingClientRect();
        if (!rect.width) return;
        const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        const seekMs = Math.round(frac * Math.max(1, Number(track.durationSec) || 30) * 1000);
        emitDjControl({ roomId: room.id, action: 'seek', seekMs });
      });
    }

    // DJ Playback Controls
    el.djPrevBtn.addEventListener('click', () => {
      ensureAudioUnlockedFromGesture();
      emitDjControl({ roomId: state.activeRoomId, action: 'prev' });
    });
    el.djNextBtn.addEventListener('click', () => {
      ensureAudioUnlockedFromGesture();
      emitDjControl({ roomId: state.activeRoomId, action: 'next' });
    });
    el.djStopBtn.addEventListener('click', () => emitDjControl({ roomId: state.activeRoomId, action: 'stop' }));
    el.djPlayPauseBtn.addEventListener('click', () => {
      const room = getActiveRoom();
      if (!room) return;
      if (!room.isPlaying) ensureAudioUnlockedFromGesture();
      emitDjControl({ roomId: room.id, action: room.isPlaying ? 'pause' : 'play' });
    });
    // Track Upload Modal (always accessible from topbar, console, or Queue tab)
    const openUploadModal = () => {
      setTrackModalMode('file');
      el.trackModal.hidden = false;
    };
    el.openUploadTopBtn.addEventListener('click', openUploadModal);
    el.openUploadConsoleBtn.addEventListener('click', openUploadModal);
    if (el.openUploadQueueBtn) {
      el.openUploadQueueBtn.addEventListener('click', openUploadModal);
    }

    // Create Custom Listening Room Modal
    if (el.refreshRoomsBtn) {
      el.refreshRoomsBtn.addEventListener('click', () => refreshRoomsCatalog(true));
    }
    if (el.openCreateRoomRailBtn) el.openCreateRoomRailBtn.addEventListener('click', openCreateRoomModal);
    if (el.heroHostRoomBtn) el.heroHostRoomBtn.addEventListener('click', openCreateRoomModal);
    if (el.studioHostRoomBtn) el.studioHostRoomBtn.addEventListener('click', openCreateRoomModal);
    if (el.closeCreateRoomBtn) {
      el.closeCreateRoomBtn.addEventListener('click', () => {
        el.createRoomModal.hidden = true;
      });
    }
    if (el.createRoomForm) {
      el.createRoomForm.addEventListener('submit', handleCreateRoomSubmit);
    }

    // Display Handle Customization Modal (No Sign-In / No Passwords)
    const openHandleModal = () => {
      if (el.profileMsg) el.profileMsg.hidden = true;
      if (el.profileHandleInput && state.user?.handle) {
        el.profileHandleInput.value = state.user.handle;
      }
      el.authModal.hidden = false;
    };
    el.userAuthBtn.addEventListener('click', openHandleModal);
    el.closeAuthModalBtn.addEventListener('click', () => {
      el.authModal.hidden = true;
    });
    if (el.authModal) {
      el.authModal.addEventListener('click', (e) => {
        if (e.target === el.authModal) el.authModal.hidden = true;
      });
    }
    if (el.profileForm) el.profileForm.addEventListener('submit', handleProfileSave);
    if (el.randomHandleBtn) el.randomHandleBtn.addEventListener('click', handleRandomizeHandle);

    // Track Upload Modal Tabs & Submit
    el.trackTabFile.addEventListener('click', () => setTrackModalMode('file'));
    el.trackTabUrl.addEventListener('click', () => setTrackModalMode('url'));
    el.closeTrackModalBtn.addEventListener('click', () => {
      el.trackModal.hidden = true;
    });
    el.newTrackFile.addEventListener('change', handleTrackFileSelected);
    el.trackForm.addEventListener('submit', handleUploadTrackSubmit);

    // Interactive 3D perspective tilt on vinyl chrome stage
    if (el.turntableStage) {
      el.turntableStage.addEventListener('pointermove', (e) => {
        const rect = el.turntableStage.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const nx = (e.clientX - rect.left) / rect.width - 0.5;
        const ny = (e.clientY - rect.top) / rect.height - 0.5;
        el.turntableStage.style.setProperty('--tilt-y', `${(nx * 16).toFixed(2)}deg`);
        el.turntableStage.style.setProperty('--tilt-x', `${(-ny * 16).toFixed(2)}deg`);
      });
      el.turntableStage.addEventListener('pointerleave', () => {
        el.turntableStage.style.setProperty('--tilt-y', '0deg');
        el.turntableStage.style.setProperty('--tilt-x', '0deg');
      });
    }
  }

  const qrShareState = {
    room: null,
    shareUrl: '',
    blob: null,
    dataUrl: '',
  };

  function setQrStatus(msg) {
    if (!el.qrShareStatus) return;
    el.qrShareStatus.textContent = msg;
    el.qrShareStatus.hidden = !msg;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function renderBrandedQrCard(room, shareUrl, rawQrDataUrl) {
    return new Promise((resolve, reject) => {
      const canvas = el.qrShareCanvas;
      if (!canvas) return resolve(null);
      const ctx = canvas.getContext('2d');
      const W = canvas.width;
      const H = canvas.height;
      const accent = safeColorHex(room?.accentHex, '#C7FF45');

      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = '#08080a';
        ctx.fillRect(0, 0, W, H);

        const grad = ctx.createRadialGradient(W * 0.5, 110, 20, W * 0.5, 160, 420);
        grad.addColorStop(0, `${accent}33`);
        grad.addColorStop(1, 'rgba(8, 8, 10, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        drawRoundedRect(ctx, 18, 18, W - 36, H - 36, 28);
        ctx.strokeStyle = 'rgba(245, 245, 245, 0.16)';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = '#C7FF45';
        ctx.font = '700 18px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`SOUNDWAVE  ·  ${room.code}  ·  ${String(room.genre || 'LIVE').toUpperCase()}`, W / 2, 74);

        ctx.fillStyle = '#F5F5F5';
        ctx.font = '700 34px sans-serif';
        ctx.fillText(String(room.name || 'Live Room').slice(0, 28), W / 2, 122);

        ctx.fillStyle = '#A0A0A0';
        ctx.font = '500 20px sans-serif';
        ctx.fillText(`Hosted by ${room.dj?.name || 'Resident DJ'}`, W / 2, 158);

        const boxSize = 440;
        const boxX = (W - boxSize) / 2;
        const boxY = 192;
        drawRoundedRect(ctx, boxX, boxY, boxSize, boxSize, 24);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();

        ctx.drawImage(img, boxX + 20, boxY + 20, boxSize - 40, boxSize - 40);

        ctx.fillStyle = '#F5F5F5';
        ctx.font = '600 20px sans-serif';
        ctx.fillText('Scan QR code to tune in live', W / 2, 682);

        ctx.fillStyle = '#A0A0A0';
        ctx.font = '400 15px monospace';
        const shortUrl = shareUrl.length > 52 ? `${shareUrl.slice(0, 49)}...` : shareUrl;
        ctx.fillText(shortUrl, W / 2, 718);

        const dataUrl = canvas.toDataURL('image/png');
        canvas.toBlob((blob) => resolve({ dataUrl, blob }), 'image/png');
      };
      img.onerror = reject;
      img.src = rawQrDataUrl;
    });
  }

  async function openQrShareModal(room) {
    if (!room || !el.qrShareModal) return;
    qrShareState.room = room;
    qrShareState.blob = null;
    qrShareState.dataUrl = '';
    const fallbackUrl = `${window.location.origin}/?room=${encodeURIComponent(room.id)}`;
    qrShareState.shareUrl = fallbackUrl;

    el.qrModalRoomTitle.textContent = `${room.code} · ${room.name}`;
    el.qrModalMeta.textContent = `Hosted by ${room.dj?.name || 'DJ'} · ${room.genre || 'Electronic'}`;
    el.qrShareUrlInput.value = fallbackUrl;
    if (el.qrPreviewImg) el.qrPreviewImg.removeAttribute('src');
    setQrStatus('Generating scannable room QR code...');
    el.qrShareModal.hidden = false;

    const shareMsg = `Join ${room.code} · ${room.name} (Hosted by ${room.dj?.name || 'DJ'}) live on SoundWave: ${fallbackUrl}`;
    if (el.qrWhatsappBtn) {
      el.qrWhatsappBtn.href = `https://wa.me/?text=${encodeURIComponent(shareMsg)}`;
    }

    try {
      const res = await fetch(
        `/api/rooms/${encodeURIComponent(room.id)}/qr?origin=${encodeURIComponent(window.location.origin)}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate QR code');

      qrShareState.shareUrl = data.shareUrl || fallbackUrl;
      el.qrShareUrlInput.value = qrShareState.shareUrl;
      const finalMsg = `Join ${room.code} · ${room.name} (Hosted by ${room.dj?.name || 'DJ'}) live on SoundWave: ${qrShareState.shareUrl}`;
      if (el.qrWhatsappBtn) {
        el.qrWhatsappBtn.href = `https://wa.me/?text=${encodeURIComponent(finalMsg)}`;
      }

      const card = await renderBrandedQrCard(room, qrShareState.shareUrl, data.qrDataUrl);
      if (card) {
        qrShareState.dataUrl = card.dataUrl;
        qrShareState.blob = card.blob;
        el.qrPreviewImg.src = card.dataUrl;
      } else {
        qrShareState.dataUrl = data.qrDataUrl;
        el.qrPreviewImg.src = data.qrDataUrl;
      }
      setQrStatus('');
    } catch (err) {
      setQrStatus(err.message || 'Failed to generate QR code.');
    }
  }

  async function handleQrNativeShare() {
    const room = qrShareState.room;
    const shareUrl = qrShareState.shareUrl;
    if (!room || !shareUrl) return;
    const title = `${room.code} · ${room.name} — SoundWave`;
    const text = `Join ${room.name} (Hosted by ${room.dj?.name || 'DJ'}) live on SoundWave!`;

    try {
      if (qrShareState.blob && typeof File === 'function') {
        const file = new File([qrShareState.blob], `soundwave-${room.id}-qr.png`, { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ title, text: `${text} ${shareUrl}`, files: [file] });
          setQrStatus('Shared room QR card!');
          return;
        }
      }
      if (navigator.share) {
        await navigator.share({ title, text, url: shareUrl });
        setQrStatus('Shared room invite!');
        return;
      }
      if (el.qrWhatsappBtn?.href) {
        window.open(el.qrWhatsappBtn.href, '_blank', 'noopener,noreferrer');
        setQrStatus('Opened WhatsApp share — use Copy QR Image to attach the QR PNG.');
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setQrStatus('Native share unavailable here — use WhatsApp, Copy QR Image, or Download PNG below.');
      }
    }
  }

  async function handleQrCopyImage() {
    if (!qrShareState.blob) {
      setQrStatus('QR image is still rendering...');
      return;
    }
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': qrShareState.blob })]);
        setQrStatus('QR image copied — paste directly into WhatsApp or any app!');
        return;
      }
      setQrStatus('Image clipboard unsupported in this browser — use Download PNG.');
    } catch {
      setQrStatus('Clipboard blocked — use Download PNG or WhatsApp button.');
    }
  }

  function handleQrDownload() {
    const url = qrShareState.dataUrl;
    const room = qrShareState.room;
    if (!url || !room) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `soundwave-${room.id}-qr.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setQrStatus(`Downloaded soundwave-${room.id}-qr.png`);
  }

  async function refreshRoomsCatalog(showFeedback = false) {
    try {
      const res = await fetch('/api/rooms');
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data.rooms)) return;

      const prevSig = JSON.stringify(
        state.rooms.map((r) => [r.id, r.currentTrackIndex, r.isPlaying, r.startedAtMs, r.tracks?.length || 0])
      );
      const nextSig = JSON.stringify(
        data.rooms.map((r) => [r.id, r.currentTrackIndex, r.isPlaying, r.startedAtMs, r.tracks?.length || 0])
      );

      state.rooms = data.rooms;
      if (data.presence && !state.socketConnected) {
        state.presence = data.presence;
      }
      state.blobUploadEnabled = Boolean(data.blobUploadEnabled);

      if (!state.rooms.some((r) => r.id === state.activeRoomId)) {
        state.activeRoomId = state.rooms[0]?.id || '';
      }

      if (prevSig !== nextSig || showFeedback) {
        syncRoomUI();
        const active = getActiveRoom();
        if (active) audioPlayer.syncToRoom(active, false);
      }

      if (showFeedback && el.refreshRoomsBtn) {
        el.refreshRoomsBtn.textContent = `${state.rooms.length} LIVE`;
        window.clearTimeout(el.refreshRoomsBtn._timer);
        el.refreshRoomsBtn._timer = window.setTimeout(() => {
          el.refreshRoomsBtn.textContent = '↻ REFRESH';
        }, 1600);
      }
    } catch {
      // Ignore transient refresh errors
    }
  }

  async function loadHeroInvitePreview() {
    if (!el.heroInviteBanner) return;
    const requestedRoom = new URLSearchParams(window.location.search).get('room');
    if (!requestedRoom) {
      el.heroInviteBanner.hidden = true;
      return;
    }
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(requestedRoom)}/invite`);
      if (!res.ok) return;
      const { room } = await res.json();
      if (!room) return;
      el.heroInviteBanner.textContent = `INVITED TO ${room.code} · ${room.name.toUpperCase()} (${room.djName.toUpperCase()}) — CLICK ENTER SOUNDWAVE TO LISTEN`;
      el.heroInviteBanner.hidden = false;
    } catch {
      // Non-critical invite preview
    }
  }

  async function init() {
    bindEvents();
    window.requestAnimationFrame(drawVisualizer);
    loadHeroInvitePreview();

    try {
      const meRes = await fetch('/api/auth/me');
      const meData = await meRes.json();

      if (meData.user) {
        await completeSessionEntry(meData.user);
      } else {
        const guestRes = await fetch('/api/auth/guest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const guestData = await guestRes.json();
        await completeSessionEntry(guestData.user || { id: 'u-visitor', handle: '@wave.live', role: 'dj', isGuest: true });
      }
    } catch (err) {
      console.error('Failed initial session setup:', err);
      await completeSessionEntry({ id: 'u-visitor', handle: '@wave.live', role: 'dj', isGuest: true });
    }

    // Continuous UI timeline & audio drift correction loops
    async function maybeRequestServerAdvance(room) {
      if (!state.user || !room || !room.isPlaying || !room.tracks || room.tracks.length <= 1) return;
      if (state.localPreviewByRoom[room.id]) return;
      const track = room.tracks[room.currentTrackIndex % room.tracks.length] || room.tracks[0];
      const durMs = Math.max(1000, (Number(track?.durationSec) || 30) * 1000);
      if (estimatedServerNowMs() - room.startedAtMs < durMs + 600) return;

      const key = `${room.id}:${room.startedAtMs}`;
      const now = Date.now();
      if (state.lastAdvanceCheck.key === key && now - state.lastAdvanceCheck.atMs < 4000) return;
      state.lastAdvanceCheck = { key, atMs: now };

      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(room.id)}/advance`, { method: 'POST' });
        if (res.ok) {
          const data = await res.json();
          if (data.advanced && data.room) {
            const idx = state.rooms.findIndex((r) => r.id === data.room.id);
            if (idx !== -1) state.rooms[idx] = data.room;
            if (state.activeRoomId === data.room.id) {
              syncRoomUI();
              audioPlayer.syncToRoom(data.room, true);
            }
          }
        }
      } catch {
        // Ignore transient advance errors
      }
    }

    window.setInterval(() => {
      const active = getActiveRoom();
      updateMasterTimelineUI();
      audioPlayer.correctDrift(active);
      updateSyncTelemetryUI();
      maybeRequestServerAdvance(active);
    }, 500);

    window.setInterval(() => {
      if (state.user) {
        pollLiveRoomState();
      }
    }, 2500);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.user) {
        runClockSyncBurst(3);
        pollLiveRoomState();
      }
    });

    window.setInterval(() => {
      if (state.user) {
        runClockSyncBurst(3);
        refreshRoomsCatalog(false);
      }
    }, 15000);
  }

  init();
})();
