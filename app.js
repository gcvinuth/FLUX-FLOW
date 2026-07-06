/* ===================================================================
   FLUX FLOW — app.js
   Main application logic: routing, IndexedDB, UI rendering, events
   =================================================================== */

// ── Service Worker ──
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ── PWA Install ──
let deferredInstall;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });

// ── DOM Helpers ──
const $ = id => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);

// ── Audio Engine ──
const engine = new AudioEngine();

// ── IndexedDB ──
const DB_NAME = 'FluxFlowDB';
const DB_VER = 1;
const STORE_TRACKS = 'tracks';
const STORE_PREFS = 'prefs';
let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = e => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains(STORE_TRACKS)) {
        d.createObjectStore(STORE_TRACKS, { keyPath: 'id', autoIncrement: true });
      }
      if (!d.objectStoreNames.contains(STORE_PREFS)) {
        d.createObjectStore(STORE_PREFS, { keyPath: 'key' });
      }
    };
    req.onsuccess = e => { db = e.target.result; resolve(); };
    req.onerror = () => reject(new Error('DB open failed'));
  });
}

function dbGetAll() {
  return new Promise(resolve => {
    const tx = db.transaction(STORE_TRACKS, 'readonly');
    tx.objectStore(STORE_TRACKS).getAll().onsuccess = e => resolve(e.target.result);
  });
}

function dbAdd(record) {
  return new Promise(resolve => {
    const tx = db.transaction(STORE_TRACKS, 'readwrite');
    tx.objectStore(STORE_TRACKS).add(record).onsuccess = e => resolve(e.target.result);
  });
}

function dbDelete(id) {
  return new Promise(resolve => {
    const tx = db.transaction(STORE_TRACKS, 'readwrite');
    tx.objectStore(STORE_TRACKS).delete(id).onsuccess = () => resolve();
  });
}

function dbSavePref(key, value) {
  return new Promise(resolve => {
    const tx = db.transaction(STORE_PREFS, 'readwrite');
    tx.objectStore(STORE_PREFS).put({ key, value }).onsuccess = () => resolve();
  });
}

function dbGetPref(key) {
  return new Promise(resolve => {
    const tx = db.transaction(STORE_PREFS, 'readonly');
    const req = tx.objectStore(STORE_PREFS).get(key);
    req.onsuccess = e => resolve(e.target.result?.value ?? null);
    req.onerror = () => resolve(null);
  });
}

// ── Utilities ──
function fmt(s) {
  if (!s || isNaN(s) || !isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60).toString().padStart(2, '0');
  return `${m}:${sec}`;
}

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2800);
}

function parseFilename(name) {
  const clean = name.replace(/\.[^.]+$/, '');
  if (clean.includes(' - ')) {
    const parts = clean.split(' - ', 2);
    return { artist: parts[0].trim(), title: parts[1].trim() };
  }
  return { artist: 'Unknown Artist', title: clean };
}

async function getFileDuration(blob) {
  return new Promise(resolve => {
    const a = new Audio();
    a.preload = 'metadata';
    const url = URL.createObjectURL(blob);
    a.src = url;
    a.onloadedmetadata = () => { resolve(a.duration); URL.revokeObjectURL(url); };
    a.onerror = () => { resolve(0); URL.revokeObjectURL(url); };
    setTimeout(() => resolve(0), 5000);
  });
}

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Morning';
  if (h < 17) return 'Afternoon';
  return 'Evening';
}

// ── Generative Album Art ──
// Creates unique colorful abstract art for each track using canvas
function generateTrackArt(canvas, track, size) {
  const ctx = canvas.getContext('2d');
  canvas.width = size * 2; // 2x for retina
  canvas.height = size * 2;
  const w = canvas.width;
  const h = canvas.height;

  // Seed from track title/artist
  let seed = 0;
  const seedStr = (track.title || '') + (track.artist || '');
  for (let i = 0; i < seedStr.length; i++) {
    seed = ((seed << 5) - seed) + seedStr.charCodeAt(i);
    seed = seed & seed;
  }
  const rng = () => {
    seed = (seed * 16807 + 0) % 2147483647;
    return (seed & 0x7fffffff) / 0x7fffffff;
  };

  // Color palettes
  const palettes = [
    ['#ff3c78', '#7c3aed', '#06d6a0', '#00b4d8'],
    ['#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4'],
    ['#ec4899', '#6366f1', '#14b8a6', '#f97316'],
    ['#f43f5e', '#a855f7', '#22d3ee', '#84cc16'],
    ['#e11d48', '#7c3aed', '#0ea5e9', '#10b981'],
    ['#c026d3', '#2563eb', '#059669', '#d97706'],
    ['#db2777', '#4f46e5', '#0891b2', '#65a30d'],
    ['#be185d', '#6d28d9', '#0284c7', '#16a34a'],
  ];

  const palette = palettes[Math.abs(seed) % palettes.length];

  // Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, w, h);
  bgGrad.addColorStop(0, palette[0] + '40');
  bgGrad.addColorStop(0.5, palette[1] + '30');
  bgGrad.addColorStop(1, palette[2] + '40');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Abstract shapes
  const shapeCount = 4 + Math.floor(rng() * 4);
  for (let i = 0; i < shapeCount; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = (rng() * 0.4 + 0.15) * w;
    const color = palette[Math.floor(rng() * palette.length)];

    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, color + '80');
    grad.addColorStop(0.5, color + '30');
    grad.addColorStop(1, color + '00');

    ctx.fillStyle = grad;
    ctx.beginPath();

    if (rng() > 0.5) {
      // Circle
      ctx.arc(x, y, r, 0, Math.PI * 2);
    } else {
      // Blob
      ctx.moveTo(x + r, y);
      for (let a = 0; a < Math.PI * 2; a += 0.3) {
        const br = r * (0.7 + rng() * 0.6);
        ctx.lineTo(x + Math.cos(a) * br, y + Math.sin(a) * br);
      }
      ctx.closePath();
    }
    ctx.fill();
  }

  // Overlay blur-like effect
  ctx.fillStyle = 'rgba(0,0,0,0.15)';
  ctx.fillRect(0, 0, w, h);

  // Add some light streaks
  for (let i = 0; i < 3; i++) {
    const x1 = rng() * w;
    const y1 = rng() * h;
    const x2 = rng() * w;
    const y2 = rng() * h;
    const grad = ctx.createLinearGradient(x1, y1, x2, y2);
    const color = palette[Math.floor(rng() * palette.length)];
    grad.addColorStop(0, 'transparent');
    grad.addColorStop(0.5, color + '25');
    grad.addColorStop(1, 'transparent');
    ctx.strokeStyle = grad;
    ctx.lineWidth = rng() * 20 + 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(rng() * w, rng() * h, x2, y2);
    ctx.stroke();
  }
}

// ── State ──
let allTracks = [];
let currentView = 'home';
let currentSort = 'recent';

// ── View Navigation ──
function switchView(viewName) {
  if (currentView === viewName) return;
  currentView = viewName;

  // Update views
  $$('.view').forEach(v => v.classList.remove('active'));
  const target = document.querySelector(`[data-view="${viewName}"]`);
  if (target) target.classList.add('active');

  // Update tabs
  $$('.tab-item').forEach(t => t.classList.remove('active'));
  const tab = document.querySelector(`[data-tab="${viewName}"]`);
  if (tab) tab.classList.add('active');

  // Refresh view data
  if (viewName === 'library') renderLibrary();
  if (viewName === 'queue') renderQueue();
  if (viewName === 'search') $('searchInput').focus();
  if (viewName === 'home') renderHome();
}

// Tab bar
$$('.tab-item').forEach(tab => {
  tab.addEventListener('click', () => switchView(tab.dataset.tab));
});

// ── Render: Home View ──
function renderHome() {
  const emptyHero = $('emptyHero');
  const recentSection = $('recentSection');
  const quickPicksSection = $('quickPicksSection');

  if (allTracks.length === 0) {
    emptyHero.classList.add('show');
    recentSection.style.display = 'none';
    quickPicksSection.style.display = 'none';
    $('homeTrackList').innerHTML = '';
    return;
  }

  emptyHero.classList.remove('show');
  recentSection.style.display = 'block';
  quickPicksSection.style.display = 'block';

  // Recent grid (last 6)
  const recent = [...allTracks].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 6);
  const recentGrid = $('recentGrid');
  recentGrid.innerHTML = '';
  recent.forEach(t => {
    const idx = allTracks.indexOf(t);
    const card = document.createElement('div');
    card.className = 'recent-card animate-in';
    card.innerHTML = `
      <div class="recent-card-art"><canvas width="40" height="40"></canvas></div>
      <div class="recent-card-info">
        <div class="recent-card-title">${escHTML(t.title)}</div>
        <div class="recent-card-artist">${escHTML(t.artist)}</div>
      </div>
    `;
    generateTrackArt(card.querySelector('canvas'), t, 40);
    card.addEventListener('click', () => engine.playIndex(idx));
    recentGrid.appendChild(card);
  });

  // Quick picks (random 8)
  const shuffled = [...allTracks].sort(() => Math.random() - 0.5).slice(0, 8);
  const qpRow = $('quickPicksRow');
  qpRow.innerHTML = '';
  shuffled.forEach(t => {
    const idx = allTracks.indexOf(t);
    const card = document.createElement('div');
    card.className = 'quick-pick-card';
    card.innerHTML = `
      <div class="quick-pick-art"><canvas width="130" height="130"></canvas></div>
      <div class="quick-pick-title">${escHTML(t.title)}</div>
      <div class="quick-pick-artist">${escHTML(t.artist)}</div>
    `;
    generateTrackArt(card.querySelector('canvas'), t, 130);
    card.addEventListener('click', () => engine.playIndex(idx));
    qpRow.appendChild(card);
  });

  // All tracks in home
  renderTrackList($('homeTrackList'), allTracks.slice(0, 20));
}

// ── Render: Library View ──
function renderLibrary() {
  let sorted = [...allTracks];

  if (currentSort === 'recent') {
    sorted.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  } else if (currentSort === 'alpha') {
    sorted.sort((a, b) => a.title.localeCompare(b.title));
  } else if (currentSort === 'artist') {
    sorted.sort((a, b) => a.artist.localeCompare(b.artist));
  }

  $('trackCount').textContent = `${allTracks.length} track${allTracks.length !== 1 ? 's' : ''}`;
  renderTrackList($('libraryTrackList'), sorted, true);
}

// ── Render: Track List (reusable) ──
function renderTrackList(container, tracks, showDelete = false) {
  container.innerHTML = '';

  tracks.forEach(t => {
    const idx = allTracks.indexOf(t);
    const isPlaying = idx === engine.currentIdx;
    const row = document.createElement('div');
    row.className = 'track-row animate-in' + (isPlaying ? ' playing' : '');
    row.innerHTML = `
      <div class="tr-artwork">
        <canvas width="46" height="46"></canvas>
        <div class="tr-playing-indicator">
          <div class="tr-eq-bar"></div>
          <div class="tr-eq-bar"></div>
          <div class="tr-eq-bar"></div>
        </div>
      </div>
      <div class="tr-info">
        <div class="tr-title">${escHTML(t.title)}</div>
        <div class="tr-artist">${escHTML(t.artist)}</div>
      </div>
      <div class="tr-duration">${fmt(t.duration)}</div>
      ${showDelete ? `<button class="tr-more" data-id="${t.id}" aria-label="Delete"><svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg></button>` : ''}
    `;

    generateTrackArt(row.querySelector('canvas'), t, 46);

    row.addEventListener('click', e => {
      if (e.target.closest('.tr-more')) return;
      engine.playIndex(idx);
    });

    if (showDelete) {
      const delBtn = row.querySelector('.tr-more');
      if (delBtn) {
        delBtn.addEventListener('click', async e => {
          e.stopPropagation();
          const trackId = t.id;
          if (engine.currentIdx === idx) {
            engine.audio.pause();
            engine.audio.src = '';
            engine.isPlaying = false;
            engine.currentIdx = -1;
            if (engine.onPlayStateChange) engine.onPlayStateChange(false);
          }
          await dbDelete(trackId);
          toast('Track removed');
          await loadLibrary();
        });
      }
    }

    container.appendChild(row);
  });
}

// ── Render: Queue View ──
function renderQueue() {
  const currentTrack = engine.getCurrentTrack();
  const queueNow = $('queueNow');
  const queueNextSection = $('queueNextSection');
  const queueEmpty = $('queueEmpty');
  const queueCurrent = $('queueCurrent');
  const queueList = $('queueList');

  if (!currentTrack && engine.queue.length === 0) {
    queueNow.style.display = 'none';
    queueNextSection.style.display = 'none';
    queueEmpty.classList.add('show');
    return;
  }

  queueEmpty.classList.remove('show');

  if (currentTrack) {
    queueNow.style.display = 'block';
    queueCurrent.innerHTML = '';
    const row = document.createElement('div');
    row.className = 'track-row playing';
    row.innerHTML = `
      <div class="tr-artwork">
        <canvas width="46" height="46"></canvas>
        <div class="tr-playing-indicator">
          <div class="tr-eq-bar"></div>
          <div class="tr-eq-bar"></div>
          <div class="tr-eq-bar"></div>
        </div>
      </div>
      <div class="tr-info">
        <div class="tr-title">${escHTML(currentTrack.title)}</div>
        <div class="tr-artist">${escHTML(currentTrack.artist)}</div>
      </div>
      <div class="tr-duration">${fmt(currentTrack.duration)}</div>
    `;
    generateTrackArt(row.querySelector('canvas'), currentTrack, 46);
    queueCurrent.appendChild(row);
  } else {
    queueNow.style.display = 'none';
  }

  // Build up-next list
  const upNext = [];

  // First add explicit queue items
  engine.queue.forEach(idx => {
    if (allTracks[idx]) upNext.push(allTracks[idx]);
  });

  // Then add auto-next items
  if (allTracks.length > 0) {
    let startIdx = engine.currentIdx >= 0 ? engine.currentIdx + 1 : 0;
    for (let i = 0; i < Math.min(10, allTracks.length); i++) {
      const nextIdx = (startIdx + i) % allTracks.length;
      if (nextIdx !== engine.currentIdx && !engine.queue.includes(nextIdx)) {
        upNext.push(allTracks[nextIdx]);
      }
    }
  }

  if (upNext.length > 0) {
    queueNextSection.style.display = 'block';
    renderTrackList(queueList, upNext.slice(0, 15));
  } else {
    queueNextSection.style.display = 'none';
  }
}

// ── Render: Search ──
function handleSearch(query) {
  const resultsEl = $('searchResults');
  const emptyEl = $('searchEmpty');
  const clearBtn = $('searchClear');

  if (!query || query.length < 1) {
    resultsEl.innerHTML = '';
    resultsEl.appendChild(emptyEl);
    emptyEl.style.display = 'flex';
    clearBtn.classList.add('hide');
    return;
  }

  clearBtn.classList.remove('hide');
  emptyEl.style.display = 'none';

  const q = query.toLowerCase();
  const results = allTracks.filter(t =>
    t.title.toLowerCase().includes(q) ||
    t.artist.toLowerCase().includes(q)
  );

  resultsEl.innerHTML = '';

  if (results.length === 0) {
    resultsEl.innerHTML = `
      <div class="search-empty" style="display:flex">
        <svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
        <p>No results for "${escHTML(query)}"</p>
      </div>
    `;
    return;
  }

  renderTrackList(resultsEl, results);
}

// Search event listeners
$('searchInput').addEventListener('input', e => handleSearch(e.target.value));
$('searchClear').addEventListener('click', () => {
  $('searchInput').value = '';
  handleSearch('');
});

// ── Sort Buttons ──
$$('.sort-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('.sort-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentSort = btn.dataset.sort;
    renderLibrary();
  });
});

// ── Upload Handling ──
const uploadZone = $('uploadZone');
const fileInput = $('fileInput');

uploadZone.addEventListener('click', () => fileInput.click());
uploadZone.addEventListener('dragover', e => { e.preventDefault(); uploadZone.classList.add('drag-over'); });
uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('drag-over'));
uploadZone.addEventListener('drop', e => {
  e.preventDefault();
  uploadZone.classList.remove('drag-over');
  handleFiles(e.dataTransfer.files);
});
fileInput.addEventListener('change', e => handleFiles(e.target.files));

// Hero upload button
$('btnUploadHero').addEventListener('click', () => switchView('upload'));

async function handleFiles(fileList) {
  if (!fileList.length) return;
  const files = [...fileList].filter(f => f.type.startsWith('audio/'));
  if (!files.length) { toast('No audio files found'); return; }

  const wrap = $('uploadProgressWrap');
  const fill = $('uploadProgressFill');
  const statusText = $('uploadStatusText');
  const countText = $('uploadCountText');
  const fileName = $('uploadFileName');

  wrap.classList.remove('hide');
  fill.style.width = '0%';
  statusText.textContent = 'Uploading...';

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const { title, artist } = parseFilename(file.name);
    fileName.textContent = file.name;
    countText.textContent = `${i + 1}/${files.length}`;

    const duration = await getFileDuration(file);
    await dbAdd({ blob: file, title, artist, duration, addedAt: Date.now() });

    const pct = ((i + 1) / files.length) * 100;
    fill.style.width = pct + '%';
  }

  statusText.textContent = 'Complete!';
  toast(`${files.length} track${files.length > 1 ? 's' : ''} added`);
  await loadLibrary();

  setTimeout(() => {
    wrap.classList.add('hide');
    fileInput.value = '';
  }, 1200);
}

// ── Now Playing UI Updates ──
engine.onTrackChange = (track, idx) => {
  // Mini player
  $('miniPlayer').classList.add('show');
  $('miniTitle').textContent = track.title;
  $('miniArtist').textContent = track.artist;
  generateTrackArt($('miniArtCanvas'), track, 48);

  // Expanded player
  $('epTitle').textContent = track.title;
  $('epArtist').textContent = track.artist;
  generateTrackArt($('epArtCanvas'), track, 280);

  // Update up-next
  updateUpNext();

  // Re-render current view track lists to show playing state
  refreshTrackRows();
};

engine.onPlayStateChange = (playing) => {
  // Mini player
  const miniPlayIcon = $('miniPlayBtn').querySelector('.icon-play');
  const miniPauseIcon = $('miniPlayBtn').querySelector('.icon-pause');
  miniPlayIcon.classList.toggle('hide', playing);
  miniPauseIcon.classList.toggle('hide', !playing);

  // Expanded player
  const epPlayIcon = $('epPlayBtn').querySelector('.icon-play');
  const epPauseIcon = $('epPlayBtn').querySelector('.icon-pause');
  epPlayIcon.classList.toggle('hide', playing);
  epPauseIcon.classList.toggle('hide', !playing);
};

engine.onTimeUpdate = (cur, dur) => {
  const pct = dur > 0 ? (cur / dur) * 100 : 0;

  // Mini player progress
  $('miniProgress').style.width = pct + '%';

  // Expanded player
  $('epSeekFill').style.width = pct + '%';
  $('epSeekInput').value = dur > 0 ? (cur / dur) * 1000 : 0;
  $('epTimeCur').textContent = fmt(cur);
  $('epTimeDur').textContent = fmt(dur);
};

engine.onQueueChange = () => {
  if (currentView === 'queue') renderQueue();
  updateUpNext();
};

function updateUpNext() {
  const next = engine.getUpNext();
  $('epQueueNext').textContent = next ? `${next.title} — ${next.artist}` : '—';
}

function refreshTrackRows() {
  // Update playing state on visible rows
  document.querySelectorAll('.track-row').forEach(row => {
    // Simple approach: re-render active views
  });
  if (currentView === 'home') renderHome();
  if (currentView === 'library') renderLibrary();
  if (currentView === 'queue') renderQueue();
}

// ── Mini Player Controls ──
$('miniPlayBtn').addEventListener('click', e => { e.stopPropagation(); engine.togglePlay(); });
$('miniPrev').addEventListener('click', e => { e.stopPropagation(); engine.playPrev(); });
$('miniNext').addEventListener('click', e => { e.stopPropagation(); engine.playNext(); });

// Tap mini player to expand
$('miniPlayerContent').addEventListener('click', e => {
  if (e.target.closest('.mini-ctrl-btn')) return;
  $('expandedPlayer').classList.add('open');
});

// ── Expanded Player Controls ──
$('epPlayBtn').addEventListener('click', () => engine.togglePlay());
$('epPrev').addEventListener('click', () => engine.playPrev());
$('epNext').addEventListener('click', () => engine.playNext());
$('epCollapseBtn').addEventListener('click', () => $('expandedPlayer').classList.remove('open'));

// Shuffle
$('epShuffle').addEventListener('click', () => {
  const on = engine.toggleShuffle();
  $('epShuffle').classList.toggle('active', on);
  toast(on ? 'Shuffle on' : 'Shuffle off');
});

// Repeat
$('epRepeat').addEventListener('click', () => {
  const mode = engine.cycleRepeat();
  const btn = $('epRepeat');
  btn.classList.toggle('active', mode !== 'off');

  // Change icon for repeat one
  if (mode === 'one') {
    btn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z"/></svg>';
  } else {
    btn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>';
  }

  const msgs = { off: 'Repeat off', all: 'Repeat all', one: 'Repeat one' };
  toast(msgs[mode]);
});

// Seek in expanded player
const epSeekInput = $('epSeekInput');
epSeekInput.addEventListener('mousedown', () => engine.seekDragging = true);
epSeekInput.addEventListener('touchstart', () => engine.seekDragging = true, { passive: true });
epSeekInput.addEventListener('input', () => {
  const frac = epSeekInput.value / 1000;
  engine.seekTo(frac);
  $('epSeekFill').style.width = (frac * 100) + '%';
  $('epTimeCur').textContent = fmt(frac * engine.getDuration());
});
epSeekInput.addEventListener('mouseup', () => engine.seekDragging = false);
epSeekInput.addEventListener('touchend', () => engine.seekDragging = false);

// ── Volume Control ──
$('btnVolume').addEventListener('click', e => {
  e.stopPropagation();
  $('volumePopup').classList.toggle('open');
});

// Close volume popup when clicking outside
document.addEventListener('click', e => {
  if (!e.target.closest('#volumePopup') && !e.target.closest('#btnVolume')) {
    $('volumePopup').classList.remove('open');
  }
});

const volumeInput = $('volumeInput');
volumeInput.addEventListener('input', () => {
  const val = volumeInput.value / 100;
  engine.setVolume(val);
  $('volumeFill').style.width = (val * 100) + '%';
});

// ── Visualizer Rendering ──
engine.onVisualizerFrame(() => {
  const freqData = engine.freqData;
  if (!freqData) return;

  // Mini player canvas
  const miniCanvas = $('miniVizCanvas');
  const mCtx = miniCanvas.getContext('2d');
  miniCanvas.width = miniCanvas.offsetWidth * 2;
  miniCanvas.height = miniCanvas.offsetHeight * 2;
  mCtx.clearRect(0, 0, miniCanvas.width, miniCanvas.height);

  const bars = 40;
  const barW = miniCanvas.width / bars;
  for (let i = 0; i < bars; i++) {
    const idx = Math.floor(i * freqData.length / bars);
    const v = freqData[idx] / 255;
    const h = v * miniCanvas.height * 0.7;
    const grad = mCtx.createLinearGradient(0, miniCanvas.height, 0, miniCanvas.height - h);
    grad.addColorStop(0, 'rgba(255,60,120,0.5)');
    grad.addColorStop(1, 'rgba(0,180,216,0.2)');
    mCtx.fillStyle = grad;
    mCtx.fillRect(i * barW + 1, miniCanvas.height - h, barW - 2, h);
  }

  // Expanded player visualizer
  const epCanvas = $('epVizCanvas');
  if ($('expandedPlayer').classList.contains('open')) {
    const eCtx = epCanvas.getContext('2d');
    epCanvas.width = epCanvas.offsetWidth * 2;
    epCanvas.height = epCanvas.offsetHeight * 2;
    eCtx.clearRect(0, 0, epCanvas.width, epCanvas.height);

    const eBars = 64;
    const eBarW = epCanvas.width / eBars;
    for (let i = 0; i < eBars; i++) {
      const idx = Math.floor(i * freqData.length / eBars);
      const v = freqData[idx] / 255;
      const h = v * epCanvas.height * 0.9;
      const grad = eCtx.createLinearGradient(0, epCanvas.height, 0, epCanvas.height - h);
      grad.addColorStop(0, 'rgba(255,60,120,0.6)');
      grad.addColorStop(0.5, 'rgba(124,58,237,0.4)');
      grad.addColorStop(1, 'rgba(0,180,216,0.2)');
      eCtx.fillStyle = grad;
      eCtx.fillRect(i * eBarW + 1, epCanvas.height - h, eBarW - 3, h);
    }
  }
});

// ── HTML Escaping ──
function escHTML(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

// ── Load Library from DB ──
async function loadLibrary() {
  allTracks = await dbGetAll();
  engine.setTracks(allTracks);
  renderHome();
  if (currentView === 'library') renderLibrary();
  if (currentView === 'queue') renderQueue();
}

// ── Keyboard Shortcuts ──
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  switch (e.code) {
    case 'Space':
      e.preventDefault();
      engine.togglePlay();
      break;
    case 'ArrowRight':
      if (e.shiftKey) engine.playNext();
      else engine.seekTo(Math.min(1, (engine.getCurrentTime() + 5) / engine.getDuration()));
      break;
    case 'ArrowLeft':
      if (e.shiftKey) engine.playPrev();
      else engine.seekTo(Math.max(0, (engine.getCurrentTime() - 5) / engine.getDuration()));
      break;
    case 'ArrowUp':
      e.preventDefault();
      engine.setVolume(engine.volume + 0.05);
      volumeInput.value = engine.volume * 100;
      $('volumeFill').style.width = (engine.volume * 100) + '%';
      break;
    case 'ArrowDown':
      e.preventDefault();
      engine.setVolume(engine.volume - 0.05);
      volumeInput.value = engine.volume * 100;
      $('volumeFill').style.width = (engine.volume * 100) + '%';
      break;
  }
});

// ── Init ──
(async () => {
  try {
    // Set greeting
    $('greeting').textContent = getGreeting();

    await openDB();
    await loadLibrary();

    // Restore preferences
    const savedVol = await dbGetPref('volume');
    if (savedVol !== null) {
      engine.setVolume(savedVol);
      volumeInput.value = savedVol * 100;
      $('volumeFill').style.width = (savedVol * 100) + '%';
    }

    // Pre-select first track metadata if available
    if (allTracks.length > 0) {
      $('miniPlayer').classList.add('show');
      $('miniTitle').textContent = allTracks[0].title;
      $('miniArtist').textContent = allTracks[0].artist;
      generateTrackArt($('miniArtCanvas'), allTracks[0], 48);
      $('epTitle').textContent = allTracks[0].title;
      $('epArtist').textContent = allTracks[0].artist;
      generateTrackArt($('epArtCanvas'), allTracks[0], 280);
    }

    // Save volume on change
    volumeInput.addEventListener('change', () => {
      dbSavePref('volume', engine.volume);
    });

  } catch (e) {
    console.error('Init error:', e);
    toast('Storage error — try another browser');
  }
})();
