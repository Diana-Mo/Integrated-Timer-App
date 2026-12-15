import {
  saveUploadedTrack,
  loadUploadedTracks,
  loadPersistedState,
  savePersistedState,
} from './db.js';

// ---------- Constants & Helpers ----------
let repoTracks = [
  {
    id: 'default-focus',
    name: 'Chill Lo-Fi & Ambient Instrumental (Focus)',
    url: './assets/audio/focus-default.mp3',
    isDefault: true,
  },
  {
    id: 'default-break',
    name: 'Relaxing Ambient Interlude (Break)',
    url: './assets/audio/break-default.mp3',
    isDefault: true,
  },
];

const NO_TRACK = {
  id: 'none',
  name: 'None (Silent)',
  url: null,
  isDefault: true,
};

function computeDefaultBreakIncrement(breakMins) {
  if (breakMins <= 5) return 1;
  return Math.max(2, Math.round(breakMins / 3));
}

function uid(prefix = 'id') {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function formatMMSS(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatTimeHM(date) {
  const h = date.getHours();
  const m = date.getMinutes().toString().padStart(2, '0');
  const h12 = h % 12 || 12;
  return `${h12}:${m}`;
}

function formatDurationBadge(mins) {
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}<span>h</span>${m}<span>m</span>` : `${h}<span>h</span>`;
  }
  return `${mins}<span>m</span>`;
}

function formatTodayHeading() {
  const now = new Date();
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' });
  const month = now.toLocaleDateString('en-US', { month: 'long' });
  const day = now.getDate();
  const mod100 = day % 100;
  let suffix = 'th';
  if (mod100 < 11 || mod100 > 13) {
    if (day % 10 === 1) suffix = 'st';
    else if (day % 10 === 2) suffix = 'nd';
    else if (day % 10 === 3) suffix = 'rd';
  }
  return `${weekday}, ${month} ${day}${suffix}`;
}

// ---------- App State ----------
const defaultState = {
  mode: 'focus', // 'focus' | 'break'
  focusDurationMin: 25,
  breakDurationMin: 5,
  focusIncrementMin: 5,
  breakIncrementMin: 1,
  breakIncrementCustom: false,

  // Per-session runtime values (not persisted globally)
  currentSessionMin: 25,
  remainingSec: 25 * 60,
  totalSec: 25 * 60,
  sessionElapsedSec: 0,
  isRunning: false,
  sessionStartTime: null,

  categories: [
    { id: 'ungrouped', name: 'Focus Project 1', isDefault: true },
  ],
  selectedCategoryId: 'ungrouped',
  tasks: [], // { id, categoryId, text, completed }
  selectedTaskIds: [], // up to 3
  activeTaskId: null,

  focusVolume: 0.30, // 30% default
  breakVolume: 0.55, // 55% default
  isMusicPlaying: false,
  focusMusicId: 'default-focus',
  breakMusicId: 'default-break',
  trackPositions: {}, // { [trackId]: seconds }

  sequenceEnabled: false,
  sequenceSteps: [
    { type: 'focus', minutes: 25 },
    { type: 'break', minutes: 5 },
    { type: 'focus', minutes: 25 },
    { type: 'break', minutes: 5 },
  ],
  sequenceIndex: 0,

  logs: [], // { id, type, durationMin, interval, name, tasks: [{text, completed}], reflection, rating }
};

let state = loadInitialState();
let uploadedTracks = []; // { id, name, url, role }
let timerInterval = null;
let reflectionInterval = null;
let reflectionSecondsLeft = 90;
let reflectionMode = 'focus'; // 'focus' | 'break'
let pendingReflectionRating = 0;
let pendingConfirmAction = null;
let isInitialTaskPrompt = true;

function closeTasksModal() {
  el.modalTasks.classList.add('hidden');
  if (isInitialTaskPrompt) {
    isInitialTaskPrompt = false;
    if (state.mode === 'focus' && !state.isRunning) {
      startTimer();
    }
  }
}

// Dedicated Audio instances per mode so switching modes pauses in place without reloading src
const focusAudio = new Audio();
focusAudio.loop = true;
const breakAudio = new Audio();
breakAudio.loop = true;

function loadInitialState() {
  const saved = loadPersistedState();
  if (!saved) return structuredClone(defaultState);

  const merged = {
    ...structuredClone(defaultState),
    ...saved,
    isRunning: false,
    isMusicPlaying: false,
    sessionStartTime: null,
    sessionElapsedSec: 0,
  };

  // Migrate old default category name & break music if needed
  const defCat = merged.categories.find((c) => c.id === 'ungrouped');
  if (defCat && defCat.name === 'Ungrouped') {
    defCat.name = 'Focus Project 1';
  }
  if (!merged.breakMusicId || merged.breakMusicId === 'none') {
    merged.breakMusicId = 'default-break';
  }
  if (!merged.breakIncrementCustom) {
    merged.breakIncrementMin = computeDefaultBreakIncrement(merged.breakDurationMin);
  }

  merged.currentSessionMin = merged.mode === 'break' ? merged.breakDurationMin : merged.focusDurationMin;
  merged.remainingSec = merged.currentSessionMin * 60;
  merged.totalSec = merged.currentSessionMin * 60;
  return merged;
}

function persist() {
  savePersistedState({
    focusDurationMin: state.focusDurationMin,
    breakDurationMin: state.breakDurationMin,
    focusIncrementMin: state.focusIncrementMin,
    breakIncrementMin: state.breakIncrementMin,
    breakIncrementCustom: state.breakIncrementCustom,
    categories: state.categories,
    selectedCategoryId: state.selectedCategoryId,
    tasks: state.tasks,
    selectedTaskIds: state.selectedTaskIds,
    activeTaskId: state.activeTaskId,
    focusVolume: state.focusVolume,
    breakVolume: state.breakVolume,
    focusMusicId: state.focusMusicId,
    breakMusicId: state.breakMusicId,
    trackPositions: state.trackPositions,
    sequenceEnabled: state.sequenceEnabled,
    sequenceSteps: state.sequenceSteps,
    logs: state.logs,
  });
}

// ---------- DOM References ----------
const el = {
  body: document.body,
  timerSvg: document.getElementById('timer-svg'),
  svgFocusGroup: document.getElementById('svg-focus-group'),
  svgBreakGroup: document.getElementById('svg-break-group'),
  focusFillCircle: document.getElementById('focus-fill-circle'),
  breakFillCircle: document.getElementById('break-fill-circle'),
  focusArc: document.getElementById('focus-progress-arc'),
  breakArc: document.getElementById('break-progress-arc'),
  focusTitleTextpath: document.getElementById('focus-title-textpath'),
  focusTimeHandle: document.getElementById('focus-time-handle'),
  breakTimeHandle: document.getElementById('break-time-handle'),

  focusVolTrack: document.getElementById('focus-vol-track'),
  focusVolFill: document.getElementById('focus-vol-fill'),
  focusVolThumb: document.getElementById('focus-vol-thumb'),
  focusVolPlayIcon: document.getElementById('focus-vol-play-icon'),
  focusVolPauseIcon: document.getElementById('focus-vol-pause-icon'),

  breakVolTrack: document.getElementById('break-vol-track'),
  breakVolFill: document.getElementById('break-vol-fill'),
  breakVolThumb: document.getElementById('break-vol-thumb'),
  breakVolPlayIcon: document.getElementById('break-vol-play-icon'),
  breakVolPauseIcon: document.getElementById('break-vol-pause-icon'),

  focusTasksList: document.getElementById('focus-tasks-list'),
  focusTimeDisplay: document.getElementById('focus-time-display'),
  focusDurationNum: document.getElementById('focus-duration-num'),
  focusMinus: document.getElementById('focus-minus'),
  focusPlus: document.getElementById('focus-plus'),
  focusStatusHint: document.getElementById('focus-status-hint'),

  breakTimeDisplay: document.getElementById('break-time-display'),
  breakDurationNum: document.getElementById('break-duration-num'),
  breakMinus: document.getElementById('break-minus'),
  breakPlus: document.getElementById('break-plus'),
  breakStatusHint: document.getElementById('break-status-hint'),

  sequenceBanner: document.getElementById('sequence-banner'),
  sequenceStepLabel: document.getElementById('sequence-step-label'),
  btnStopSequence: document.getElementById('btn-stop-sequence'),

  activityLogPanel: document.getElementById('activity-log-panel'),
  logPullHandle: document.getElementById('log-pull-handle'),
  btnToggleLog: document.getElementById('btn-toggle-log'),
  logDateHeading: document.getElementById('log-date-heading'),
  logEntries: document.getElementById('log-entries'),

  btnSettings: document.getElementById('btn-settings'),
  btnTasks: document.getElementById('btn-tasks'),

  // Tasks Modal
  modalTasks: document.getElementById('modal-tasks'),
  categoryPills: document.getElementById('category-pills'),
  inputNewCategory: document.getElementById('input-new-category'),
  btnAddCategory: document.getElementById('btn-add-category'),
  selectedCatLabel: document.getElementById('selected-cat-label'),
  selectedCountBadge: document.getElementById('selected-count-badge'),
  modalTaskList: document.getElementById('modal-task-list'),
  inputNewTask: document.getElementById('input-new-task'),
  btnAddTask: document.getElementById('btn-add-task'),
  tasksSelectFocusMusic: document.getElementById('tasks-select-focus-music'),
  tasksSelectBreakMusic: document.getElementById('tasks-select-break-music'),
  tasksUploadFocusMp3: document.getElementById('tasks-upload-focus-mp3'),
  tasksUploadBreakMp3: document.getElementById('tasks-upload-break-mp3'),
  btnStartWithTasks: document.getElementById('btn-start-with-tasks'),

  // Settings Modal
  modalSettings: document.getElementById('modal-settings'),
  settingFocusDur: document.getElementById('setting-focus-dur'),
  settingFocusInc: document.getElementById('setting-focus-inc'),
  settingBreakDur: document.getElementById('setting-break-dur'),
  settingBreakInc: document.getElementById('setting-break-inc'),
  selectFocusMusic: document.getElementById('select-focus-music'),
  selectBreakMusic: document.getElementById('select-break-music'),
  uploadFocusMp3: document.getElementById('upload-focus-mp3'),
  uploadBreakMp3: document.getElementById('upload-break-mp3'),
  toggleSequence: document.getElementById('toggle-sequence'),
  sequenceBuilder: document.getElementById('sequence-builder'),
  sequenceStepsList: document.getElementById('sequence-steps-list'),
  newStepType: document.getElementById('new-step-type'),
  newStepMins: document.getElementById('new-step-mins'),
  btnAddSeqStep: document.getElementById('btn-add-seq-step'),
  btnSaveSettings: document.getElementById('btn-save-settings'),

  // Confirm Modal
  modalConfirm: document.getElementById('modal-confirm'),
  modalConfirmTitle: document.getElementById('modal-confirm-title'),
  modalConfirmMsg: document.getElementById('modal-confirm-msg'),
  btnConfirmYes: document.getElementById('btn-confirm-yes'),

  // Reflection Modal
  modalReflection: document.getElementById('modal-reflection'),
  modalReflectionTitle: document.getElementById('modal-reflection-title'),
  reflectionSubtitle: document.querySelector('#modal-reflection .modal-subtitle'),
  reflectionCountdown: document.getElementById('reflection-countdown'),
  reflectionTasksBlock: document.getElementById('reflection-tasks-block'),
  reflectionTasksList: document.getElementById('reflection-tasks-list'),
  reflectionNotes: document.getElementById('reflection-notes'),
  reflectionRatingBlock: document.getElementById('reflection-rating-block'),
  reflectionStars: document.getElementById('reflection-stars'),
  reflectionNextTasksBlock: document.getElementById('reflection-next-tasks-block'),
  reflectionNextCount: document.getElementById('reflection-next-count'),
  reflectionCatPills: document.getElementById('reflection-cat-pills'),
  reflectionNextTaskList: document.getElementById('reflection-next-task-list'),
  reflectionNewTask: document.getElementById('reflection-new-task'),
  btnReflectionAddTask: document.getElementById('btn-reflection-add-task'),
  btnSubmitReflection: document.getElementById('btn-submit-reflection'),
};

// ---------- Geometry Helpers for SVG Arcs & Sliders ----------
const FOCUS_GEOM = { cx: 355, cy: 370, r: 280, volR: 332, volStartDeg: -76, volEndDeg: -6 };
const BREAK_GEOM = { cx: 445, cy: 535, r: 188, volR: 234, volStartDeg: -18, volEndDeg: 48 };

function polarToXY(cx, cy, r, deg) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx, cy, r, startDeg, endDeg) {
  const start = polarToXY(cx, cy, r, startDeg);
  const end = polarToXY(cx, cy, r, endDeg);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  const sweep = endDeg >= startDeg ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweep} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function updateRingsAndHandles() {
  const focusCircum = 2 * Math.PI * FOCUS_GEOM.r;
  const breakCircum = 2 * Math.PI * BREAK_GEOM.r;
  const progress = state.totalSec > 0 ? Math.max(0, Math.min(1, state.remainingSec / state.totalSec)) : 0;

  if (state.mode === 'focus') {
    el.focusArc.style.strokeDasharray = `${focusCircum}`;
    el.focusArc.style.strokeDashoffset = `${focusCircum * (1 - progress)}`;
    const deg = -90 + progress * 360;
    const pos = polarToXY(FOCUS_GEOM.cx, FOCUS_GEOM.cy, FOCUS_GEOM.r, deg);
    el.focusTimeHandle.setAttribute('transform', `translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) rotate(${deg + 90})`);

    el.breakArc.style.strokeDasharray = `${breakCircum}`;
    el.breakArc.style.strokeDashoffset = `0`;
    const bPos = polarToXY(BREAK_GEOM.cx, BREAK_GEOM.cy, BREAK_GEOM.r, 0);
    el.breakTimeHandle.setAttribute('transform', `translate(${bPos.x.toFixed(1)}, ${bPos.y.toFixed(1)}) rotate(90)`);
  } else {
    el.breakArc.style.strokeDasharray = `${breakCircum}`;
    el.breakArc.style.strokeDashoffset = `${breakCircum * (1 - progress)}`;
    const deg = -90 + progress * 360;
    const pos = polarToXY(BREAK_GEOM.cx, BREAK_GEOM.cy, BREAK_GEOM.r, deg);
    el.breakTimeHandle.setAttribute('transform', `translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}) rotate(${deg + 90})`);

    el.focusArc.style.strokeDasharray = `${focusCircum}`;
    el.focusArc.style.strokeDashoffset = `0`;
    const fPos = polarToXY(FOCUS_GEOM.cx, FOCUS_GEOM.cy, FOCUS_GEOM.r, 0);
    el.focusTimeHandle.setAttribute('transform', `translate(${fPos.x.toFixed(1)}, ${fPos.y.toFixed(1)}) rotate(90)`);
  }
}

function updateVolumeSliderVisuals() {
  const fVol = Math.max(0, Math.min(1, state.focusVolume));
  el.focusVolTrack.setAttribute('d', describeArc(FOCUS_GEOM.cx, FOCUS_GEOM.cy, FOCUS_GEOM.volR, FOCUS_GEOM.volStartDeg, FOCUS_GEOM.volEndDeg));
  const fVolDeg = FOCUS_GEOM.volEndDeg - fVol * (FOCUS_GEOM.volEndDeg - FOCUS_GEOM.volStartDeg);
  if (fVol > 0.01) {
    el.focusVolFill.setAttribute('d', describeArc(FOCUS_GEOM.cx, FOCUS_GEOM.cy, FOCUS_GEOM.volR, fVolDeg, FOCUS_GEOM.volEndDeg));
    el.focusVolFill.style.opacity = '1';
  } else {
    el.focusVolFill.style.opacity = '0';
  }
  const fThumbPos = polarToXY(FOCUS_GEOM.cx, FOCUS_GEOM.cy, FOCUS_GEOM.volR, fVolDeg);
  el.focusVolThumb.setAttribute('transform', `translate(${fThumbPos.x.toFixed(1)}, ${fThumbPos.y.toFixed(1)})`);

  const bVol = Math.max(0, Math.min(1, state.breakVolume));
  el.breakVolTrack.setAttribute('d', describeArc(BREAK_GEOM.cx, BREAK_GEOM.cy, BREAK_GEOM.volR, BREAK_GEOM.volStartDeg, BREAK_GEOM.volEndDeg));
  const bVolDeg = BREAK_GEOM.volEndDeg - bVol * (BREAK_GEOM.volEndDeg - BREAK_GEOM.volStartDeg);
  if (bVol > 0.01) {
    el.breakVolFill.setAttribute('d', describeArc(BREAK_GEOM.cx, BREAK_GEOM.cy, BREAK_GEOM.volR, bVolDeg, BREAK_GEOM.volEndDeg));
    el.breakVolFill.style.opacity = '1';
  } else {
    el.breakVolFill.style.opacity = '0';
  }
  const bThumbPos = polarToXY(BREAK_GEOM.cx, BREAK_GEOM.cy, BREAK_GEOM.volR, bVolDeg);
  el.breakVolThumb.setAttribute('transform', `translate(${bThumbPos.x.toFixed(1)}, ${bThumbPos.y.toFixed(1)})`);

  el.focusVolPlayIcon.classList.toggle('hidden', state.isMusicPlaying);
  el.focusVolPauseIcon.classList.toggle('hidden', !state.isMusicPlaying);
  el.breakVolPlayIcon.classList.toggle('hidden', state.isMusicPlaying);
  el.breakVolPauseIcon.classList.toggle('hidden', !state.isMusicPlaying);
}

// ---------- Render UI ----------
function getSessionTitle() {
  if (state.mode === 'break') return 'Break';
  const cat = state.categories.find((c) => c.id === state.selectedCategoryId);
  return cat ? cat.name : 'Focus Project 1';
}

function renderMode() {
  const isFocus = state.mode === 'focus';
  el.body.classList.toggle('mode-focus', isFocus);
  el.body.classList.toggle('mode-break', !isFocus);

  if (isFocus) {
    el.timerSvg.appendChild(el.svgBreakGroup);
    el.timerSvg.appendChild(el.svgFocusGroup);
  } else {
    el.timerSvg.appendChild(el.svgFocusGroup);
    el.timerSvg.appendChild(el.svgBreakGroup);
  }
}

function renderTimerText() {
  const formatted = formatMMSS(state.remainingSec);
  if (state.mode === 'focus') {
    el.focusTimeDisplay.textContent = formatted;
    el.focusDurationNum.textContent = state.currentSessionMin;
    el.focusStatusHint.textContent = state.isRunning ? 'Running · Click to pause' : 'Paused · Click time to start';
    el.focusTitleTextpath.textContent = getSessionTitle();
  } else {
    el.breakTimeDisplay.textContent = formatted;
    el.breakDurationNum.textContent = state.currentSessionMin;
    el.breakStatusHint.textContent = state.isRunning ? 'Running · Click to pause' : 'Paused · Click time to start';
  }
  document.title = `${formatted} · ${getSessionTitle()}`;
  updateRingsAndHandles();
}

function renderFocusTasks() {
  const selectedTasks = state.tasks.filter((t) => state.selectedTaskIds.includes(t.id));
  el.focusTasksList.innerHTML = '';

  if (selectedTasks.length === 0) {
    const emptyBtn = document.createElement('button');
    emptyBtn.className = 'focus-task-item';
    emptyBtn.style.border = 'none';
    emptyBtn.style.background = 'transparent';
    emptyBtn.innerHTML = `<span class="task-checkbox">+</span><span class="task-text">Select up to 3 tasks</span>`;
    emptyBtn.addEventListener('click', openTasksModal);
    el.focusTasksList.appendChild(emptyBtn);
    return;
  }

  if (!state.activeTaskId || !selectedTasks.some((t) => t.id === state.activeTaskId)) {
    state.activeTaskId = selectedTasks[0].id;
  }

  selectedTasks.forEach((task) => {
    const row = document.createElement('div');
    row.className = 'focus-task-item';
    if (task.id === state.activeTaskId) row.classList.add('active-task');
    if (task.completed) row.classList.add('completed');

    row.innerHTML = `
      <span class="task-checkbox">${task.completed ? '✓' : ''}</span>
      <span class="task-text">${escapeHtml(task.text)}</span>
    `;

    row.addEventListener('mouseenter', () => {
      if (state.activeTaskId !== task.id) {
        state.activeTaskId = task.id;
        renderFocusTasks();
        persist();
      }
    });

    row.addEventListener('click', () => {
      task.completed = !task.completed;
      renderFocusTasks();
      persist();
    });

    el.focusTasksList.appendChild(row);
  });
}

function renderSequenceBanner() {
  if (!state.sequenceEnabled || state.sequenceSteps.length === 0) {
    el.sequenceBanner.classList.add('hidden');
    return;
  }
  el.sequenceBanner.classList.remove('hidden');
  const step = state.sequenceSteps[state.sequenceIndex] || state.sequenceSteps[0];
  const label = step.type === 'focus' ? 'Focus' : 'Break';
  el.sequenceStepLabel.textContent = `Step ${state.sequenceIndex + 1} of ${state.sequenceSteps.length} · ${label} (${step.minutes}m)`;
}

function renderActivityLog() {
  el.logDateHeading.textContent = formatTodayHeading();
  el.logEntries.innerHTML = '';

  if (state.logs.length === 0) {
    el.logEntries.innerHTML = '<div class="log-empty">No completed sessions yet.<br/>Finish a Focus or Break session to see it logged here.</div>';
    return;
  }

  state.logs.forEach((entry) => {
    const item = document.createElement('div');
    item.className = `log-entry ${entry.type === 'break' ? 'is-break' : 'is-focus'}`;

    const tasksHtml =
      entry.type === 'focus' && entry.tasks && entry.tasks.length > 0
        ? `<div class="log-task-list">
            ${entry.tasks
              .map(
                (t) => `<div class="log-task-row">
                  <span class="log-task-box">${t.completed ? '✓' : ''}</span>
                  <span>${escapeHtml(t.text)}</span>
                </div>`
              )
              .join('')}
          </div>`
        : '';

    const reflectionText = entry.reflection
      ? escapeHtml(entry.reflection)
      : '<span class="log-reflection-placeholder">+ Add reflection...</span>';

    const starsHtml =
      entry.type === 'focus'
        ? `<div class="log-stars" data-log-id="${entry.id}">
            ${[1, 2, 3, 4, 5]
              .map(
                (n) =>
                  `<span class="log-star ${n <= (entry.rating || 0) ? 'filled' : ''}" data-star="${n}">★</span>`
              )
              .join('')}
          </div>`
        : '';

    item.innerHTML = `
      <div class="log-time-col">
        <div class="log-dur">${formatDurationBadge(entry.durationMin)}</div>
        <div class="log-interval">${escapeHtml(entry.interval)}</div>
      </div>
      <div class="log-dot-col"><div class="log-dot"></div></div>
      <div class="log-content-col">
        <div class="log-session-name">${escapeHtml(entry.name)}</div>
        ${tasksHtml}
        <div class="log-reflection-text" data-log-id="${entry.id}" title="Click to edit reflection">${reflectionText}</div>
        ${starsHtml}
      </div>
    `;

    const reflEl = item.querySelector('.log-reflection-text');
    reflEl.addEventListener('click', () => {
      const textarea = document.createElement('textarea');
      textarea.className = 'log-reflection-editor';
      textarea.rows = 2;
      textarea.value = entry.reflection || '';
      reflEl.replaceWith(textarea);
      textarea.focus();

      const saveEdit = () => {
        entry.reflection = textarea.value.trim();
        persist();
        renderActivityLog();
      };
      textarea.addEventListener('blur', saveEdit);
      textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          saveEdit();
        }
      });
    });

    const starsWrap = item.querySelector('.log-stars');
    if (starsWrap) {
      starsWrap.querySelectorAll('.log-star').forEach((starEl) => {
        starEl.addEventListener('click', () => {
          entry.rating = Number(starEl.dataset.star);
          persist();
          renderActivityLog();
        });
      });
    }

    el.logEntries.appendChild(item);
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------- Timer Engine ----------
function startTimer() {
  if (state.isRunning) return;
  state.isRunning = true;
  if (!state.sessionStartTime) {
    state.sessionStartTime = Date.now();
  }
  playMusicForCurrentMode();

  timerInterval = setInterval(() => {
    if (state.remainingSec > 0) {
      state.remainingSec -= 1;
      state.sessionElapsedSec += 1;
      renderTimerText();
    } else {
      handleTimerCompleted();
    }
  }, 1000);
  renderTimerText();
}

function pauseTimer() {
  state.isRunning = false;
  clearInterval(timerInterval);
  timerInterval = null;
  pauseMusicAndSavePosition();
  renderTimerText();
}

function toggleTimer() {
  if (state.isRunning) pauseTimer();
  else startTimer();
}

// Modifies ONLY the current session timer, without altering global settings
function adjustDuration(deltaMin) {
  const maxMin = state.mode === 'focus' ? 180 : 60;
  const nextMin = Math.max(1, Math.min(maxMin, state.currentSessionMin + deltaMin));
  const actualDeltaMin = nextMin - state.currentSessionMin;
  state.currentSessionMin = nextMin;

  if (!state.isRunning && state.sessionElapsedSec === 0) {
    state.totalSec = nextMin * 60;
    state.remainingSec = nextMin * 60;
  } else {
    state.totalSec = Math.max(60, state.totalSec + actualDeltaMin * 60);
    state.remainingSec = Math.max(1, state.remainingSec + actualDeltaMin * 60);
  }
  renderTimerText();
}

function handleTimerCompleted() {
  pauseTimer();
  openReflectionModal(state.mode);
}

function switchToMode(targetMode, customMinutes = null) {
  pauseTimer();
  state.mode = targetMode;
  const mins = customMinutes ?? (targetMode === 'focus' ? state.focusDurationMin : state.breakDurationMin);
  state.currentSessionMin = mins;
  state.totalSec = mins * 60;
  state.remainingSec = mins * 60;
  state.sessionElapsedSec = 0;
  state.sessionStartTime = null;

  renderMode();
  renderTimerText();
  renderSequenceBanner();
  updateVolumeSliderVisuals();
}

function advanceSequenceOrSwitchTo(fallbackMode) {
  if (state.sequenceEnabled && state.sequenceSteps.length > 0) {
    state.sequenceIndex = (state.sequenceIndex + 1) % state.sequenceSteps.length;
    const step = state.sequenceSteps[state.sequenceIndex];
    switchToMode(step.type, step.minutes);
  } else {
    switchToMode(fallbackMode);
  }
}

// ---------- Audio Player with Dual Audio Instances & Resume-From-Timestamp ----------
function getAllTracks() {
  return [...repoTracks, NO_TRACK, ...uploadedTracks];
}

function getModeAudio(mode = state.mode) {
  return mode === 'focus' ? focusAudio : breakAudio;
}

function getActiveTrack(mode = state.mode) {
  const trackId = mode === 'focus' ? state.focusMusicId : state.breakMusicId;
  return getAllTracks().find((t) => t.id === trackId) || NO_TRACK;
}

function saveCurrentTrackTimestamp(mode = state.mode) {
  const aud = getModeAudio(mode);
  const currentId = aud.dataset.trackId;
  if (currentId && aud.src && !Number.isNaN(aud.currentTime)) {
    state.trackPositions[currentId] = aud.currentTime;
    persist();
  }
}

function playMusicForCurrentMode() {
  const mode = state.mode;
  const otherMode = mode === 'focus' ? 'break' : 'focus';
  const otherAud = getModeAudio(otherMode);
  if (!otherAud.paused) {
    saveCurrentTrackTimestamp(otherMode);
    otherAud.pause();
  }

  const track = getActiveTrack(mode);
  if (!track || !track.url) {
    state.isMusicPlaying = false;
    updateVolumeSliderVisuals();
    return;
  }

  const aud = getModeAudio(mode);
  aud.volume = mode === 'focus' ? state.focusVolume : state.breakVolume;

  if (aud.dataset.trackId !== track.id) {
    saveCurrentTrackTimestamp(mode);
    aud.src = track.url;
    aud.dataset.trackId = track.id;
    const savedTime = state.trackPositions[track.id] || 0;
    if (savedTime > 0) {
      aud.addEventListener(
        'canplay',
        () => {
          if (savedTime < aud.duration) {
            aud.currentTime = savedTime;
          }
        },
        { once: true }
      );
    }
  }

  aud
    .play()
    .then(() => {
      state.isMusicPlaying = true;
      updateVolumeSliderVisuals();
    })
    .catch(() => {
      state.isMusicPlaying = false;
      updateVolumeSliderVisuals();
    });
}

function pauseMusicAndSavePosition() {
  saveCurrentTrackTimestamp(state.mode);
  getModeAudio(state.mode).pause();
  state.isMusicPlaying = false;
  updateVolumeSliderVisuals();
}

function toggleMusicPlayback() {
  if (state.isMusicPlaying) {
    pauseMusicAndSavePosition();
  } else {
    playMusicForCurrentMode();
  }
}

setInterval(() => {
  if (state.isMusicPlaying) saveCurrentTrackTimestamp(state.mode);
}, 3000);

// ---------- Interactive Curved Sliders (Time & Volume) ----------
function getSvgPoint(evt) {
  const pt = el.timerSvg.createSVGPoint();
  pt.x = evt.clientX;
  pt.y = evt.clientY;
  return pt.matrixTransform(el.timerSvg.getScreenCTM().inverse());
}

function setupTimeHandleDrag(handleEl, geom, isFocus) {
  let dragging = false;

  handleEl.addEventListener('pointerdown', (e) => {
    if ((state.mode === 'focus') !== isFocus) return;
    e.preventDefault();
    dragging = true;
    handleEl.setPointerCapture(e.pointerId);
    handleEl.style.cursor = 'grabbing';
  });

  handleEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const pt = getSvgPoint(e);
    let deg = (Math.atan2(pt.y - geom.cy, pt.x - geom.cx) * 180) / Math.PI;
    let cwFromTop = (deg + 90 + 360) % 360;
    let ratio = cwFromTop / 360;
    if (ratio < 0.02) ratio = 1;

    if (state.isRunning) {
      state.remainingSec = Math.max(10, Math.round(ratio * state.totalSec));
    } else {
      const maxDial = isFocus ? 60 : 30;
      const newMins = Math.max(1, Math.round(ratio * maxDial));
      state.currentSessionMin = newMins;
      state.totalSec = newMins * 60;
      state.remainingSec = newMins * 60;
    }
    renderTimerText();
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    handleEl.style.cursor = 'grab';
  };
  handleEl.addEventListener('pointerup', endDrag);
  handleEl.addEventListener('pointercancel', endDrag);
}

function setupVolumeThumbDrag(thumbEl, geom, isFocus) {
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;

  thumbEl.addEventListener('pointerdown', (e) => {
    if ((state.mode === 'focus') !== isFocus) return;
    e.preventDefault();
    dragging = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    thumbEl.setPointerCapture(e.pointerId);
    thumbEl.style.cursor = 'grabbing';
  });

  thumbEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 4) {
      moved = true;
    }
    const pt = getSvgPoint(e);
    let deg = (Math.atan2(pt.y - geom.cy, pt.x - geom.cx) * 180) / Math.PI;
    const clamped = Math.max(geom.volStartDeg, Math.min(geom.volEndDeg, deg));
    const vol = Math.max(0, Math.min(1, (geom.volEndDeg - clamped) / (geom.volEndDeg - geom.volStartDeg)));

    if (isFocus) {
      state.focusVolume = vol;
      focusAudio.volume = vol;
    } else {
      state.breakVolume = vol;
      breakAudio.volume = vol;
    }
    updateVolumeSliderVisuals();
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    thumbEl.style.cursor = 'grab';
    if (!moved) {
      toggleMusicPlayback();
    } else {
      persist();
    }
  };
  thumbEl.addEventListener('pointerup', endDrag);
  thumbEl.addEventListener('pointercancel', endDrag);
}

// ---------- Modals: Tasks & Categories ----------
function openTasksModal() {
  renderTasksModal();
  el.modalTasks.classList.remove('hidden');
}

function renderCategoryPillsInto(containerEl, onSelect) {
  containerEl.innerHTML = '';
  state.categories.forEach((cat) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cat-pill ${cat.id === state.selectedCategoryId ? 'active' : ''}`;
    btn.textContent = cat.name;
    btn.addEventListener('click', () => {
      if (state.selectedCategoryId !== cat.id) {
        state.selectedCategoryId = cat.id;
        state.selectedTaskIds = state.selectedTaskIds.filter((tid) => {
          const t = state.tasks.find((x) => x.id === tid);
          return t && t.categoryId === cat.id;
        });
        persist();
        onSelect();
      }
    });
    containerEl.appendChild(btn);
  });
}

function renderTaskSelectionListInto(listEl, countBadgeEl, onUpdate) {
  const activeCat = state.categories.find((c) => c.id === state.selectedCategoryId) || state.categories[0];
  countBadgeEl.textContent = `${state.selectedTaskIds.length} / 3 selected`;

  const catTasks = state.tasks.filter((t) => t.categoryId === activeCat.id && !t.completed);
  listEl.innerHTML = '';

  if (catTasks.length === 0) {
    listEl.innerHTML = '<div style="font-size:12px;color:#888;padding:8px 2px;">No pending tasks in this category yet. Add one below!</div>';
    return;
  }

  catTasks.forEach((task) => {
    const isSel = state.selectedTaskIds.includes(task.id);
    const row = document.createElement('div');
    row.className = `modal-task-row ${isSel ? 'selected' : ''}`;
    row.innerHTML = `
      <div class="modal-task-left">
        <span class="task-checkbox">${isSel ? '✓' : ''}</span>
        <span>${escapeHtml(task.text)}</span>
      </div>
      <button type="button" class="modal-task-del" title="Delete task" aria-label="Delete task">&times;</button>
    `;

    row.querySelector('.modal-task-left').addEventListener('click', () => {
      if (isSel) {
        state.selectedTaskIds = state.selectedTaskIds.filter((id) => id !== task.id);
      } else {
        if (state.selectedTaskIds.length >= 3) {
          alert('You can select up to 3 tasks per Focus session.');
          return;
        }
        state.selectedTaskIds.push(task.id);
      }
      persist();
      onUpdate();
    });

    row.querySelector('.modal-task-del').addEventListener('click', (e) => {
      e.stopPropagation();
      state.tasks = state.tasks.filter((t) => t.id !== task.id);
      state.selectedTaskIds = state.selectedTaskIds.filter((id) => id !== task.id);
      persist();
      onUpdate();
    });

    listEl.appendChild(row);
  });
}

function renderTasksModal() {
  renderCategoryPillsInto(el.categoryPills, () => {
    renderTasksModal();
    renderFocusTasks();
    renderTimerText();
  });
  const activeCat = state.categories.find((c) => c.id === state.selectedCategoryId) || state.categories[0];
  el.selectedCatLabel.textContent = activeCat.name;
  renderTaskSelectionListInto(el.modalTaskList, el.selectedCountBadge, () => {
    renderTasksModal();
    renderFocusTasks();
  });
  renderMusicSelectors();
}

function addCategory() {
  const name = el.inputNewCategory.value.trim();
  if (!name) return;
  const newCat = { id: uid('cat'), name, isDefault: false };
  state.categories.push(newCat);
  state.selectedCategoryId = newCat.id;
  state.selectedTaskIds = [];
  el.inputNewCategory.value = '';
  persist();
  renderTasksModal();
  renderFocusTasks();
  renderTimerText();
}

function createTaskInSelectedCategory(text) {
  if (!text) return;
  const newTask = {
    id: uid('task'),
    categoryId: state.selectedCategoryId,
    text,
    completed: false,
  };
  state.tasks.push(newTask);
  if (state.selectedTaskIds.length < 3) {
    state.selectedTaskIds.push(newTask.id);
  }
  persist();
}

function addTask() {
  const text = el.inputNewTask.value.trim();
  if (!text) return;
  createTaskInSelectedCategory(text);
  el.inputNewTask.value = '';
  renderTasksModal();
  renderFocusTasks();
}

// ---------- Modals: Settings ----------
function openSettingsModal() {
  el.settingFocusDur.value = state.focusDurationMin;
  el.settingFocusInc.value = state.focusIncrementMin;
  el.settingBreakDur.value = state.breakDurationMin;
  el.settingBreakInc.value = state.breakIncrementMin;
  el.toggleSequence.checked = state.sequenceEnabled;
  el.sequenceBuilder.classList.toggle('hidden', !state.sequenceEnabled);

  renderMusicSelectors();
  renderSequenceSteps();
  el.modalSettings.classList.remove('hidden');
}

function renderMusicSelectors() {
  const tracks = getAllTracks();
  [
    { select: el.selectFocusMusic, current: state.focusMusicId },
    { select: el.selectBreakMusic, current: state.breakMusicId },
    { select: el.tasksSelectFocusMusic, current: state.focusMusicId },
    { select: el.tasksSelectBreakMusic, current: state.breakMusicId },
  ].forEach(({ select, current }) => {
    if (!select) return;
    select.innerHTML = '';
    tracks.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.name;
      if (t.id === current) opt.selected = true;
      select.appendChild(opt);
    });
  });
}

function renderSequenceSteps() {
  el.sequenceStepsList.innerHTML = '';
  state.sequenceSteps.forEach((step, idx) => {
    const row = document.createElement('div');
    row.className = 'seq-step-item';
    row.innerHTML = `
      <span>${idx + 1}. ${step.type === 'focus' ? 'Focus' : 'Break'} — ${step.minutes} min</span>
      <button class="modal-task-del" title="Remove step">&times;</button>
    `;
    row.querySelector('button').addEventListener('click', () => {
      state.sequenceSteps.splice(idx, 1);
      renderSequenceSteps();
    });
    el.sequenceStepsList.appendChild(row);
  });
}

async function handleMp3Upload(file, role) {
  if (!file) return;
  const id = uid('mp3');
  await saveUploadedTrack({ id, name: file.name, blob: file, role });
  const url = URL.createObjectURL(file);
  uploadedTracks.push({ id, name: file.name, url, role });
  if (role === 'focus') state.focusMusicId = id;
  else state.breakMusicId = id;
  persist();
  renderMusicSelectors();
}

// ---------- Modals: Reflection (Focus -> Break & Break -> Focus) ----------
function openReflectionModal(modeOfCompletedSession) {
  reflectionMode = modeOfCompletedSession;
  reflectionSecondsLeft = 90;
  pendingReflectionRating = 0;
  el.reflectionNotes.value = '';
  el.reflectionCountdown.textContent = formatMMSS(reflectionSecondsLeft);

  if (reflectionMode === 'focus') {
    el.modalReflectionTitle.textContent = 'Focus Session Reflection';
    el.reflectionSubtitle.textContent = 'Take up to 1m 30s to reflect and rate your Focus session before Break begins.';
    el.btnSubmitReflection.textContent = 'Save & Start Break';
    el.reflectionRatingBlock.classList.remove('hidden');
    el.reflectionNextTasksBlock.classList.add('hidden');
    el.reflectionNotes.placeholder = 'How did this focus session go?';

    const selectedTasks = state.tasks.filter((t) => state.selectedTaskIds.includes(t.id));
    el.reflectionTasksBlock.classList.toggle('hidden', selectedTasks.length === 0);
    el.reflectionTasksList.innerHTML = '';

    selectedTasks.forEach((task) => {
      const lbl = document.createElement('label');
      lbl.className = 'reflection-task-check';
      lbl.innerHTML = `
        <input type="checkbox" ${task.completed ? 'checked' : ''} data-task-id="${task.id}" />
        <span>${escapeHtml(task.text)}</span>
      `;
      lbl.querySelector('input').addEventListener('change', (e) => {
        task.completed = e.target.checked;
        renderFocusTasks();
      });
      el.reflectionTasksList.appendChild(lbl);
    });

    renderReflectionStars();
  } else {
    el.modalReflectionTitle.textContent = 'Break Reflection & Next Focus';
    el.reflectionSubtitle.textContent = 'Reflect on your break and select tasks for your upcoming Focus session.';
    el.btnSubmitReflection.textContent = 'Save & Start Focus';
    el.reflectionTasksBlock.classList.add('hidden');
    el.reflectionRatingBlock.classList.add('hidden');
    el.reflectionNextTasksBlock.classList.remove('hidden');
    el.reflectionNotes.placeholder = 'How was your break? Ready to focus?';

    renderBreakNextTasksUI();
  }

  el.modalReflection.classList.remove('hidden');

  clearInterval(reflectionInterval);
  reflectionInterval = setInterval(() => {
    reflectionSecondsLeft -= 1;
    el.reflectionCountdown.textContent = formatMMSS(reflectionSecondsLeft);
    if (reflectionSecondsLeft <= 0) {
      submitReflection();
    }
  }, 1000);
}

function renderBreakNextTasksUI() {
  renderCategoryPillsInto(el.reflectionCatPills, () => {
    renderBreakNextTasksUI();
    renderFocusTasks();
    renderTimerText();
  });
  renderTaskSelectionListInto(el.reflectionNextTaskList, el.reflectionNextCount, () => {
    renderBreakNextTasksUI();
    renderFocusTasks();
  });
}

function renderReflectionStars() {
  el.reflectionStars.innerHTML = '';
  for (let i = 1; i <= 5; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `star-btn ${i <= pendingReflectionRating ? 'active' : ''}`;
    btn.textContent = '★';
    btn.setAttribute('aria-label', `${i} star`);
    btn.addEventListener('click', () => {
      pendingReflectionRating = i;
      renderReflectionStars();
    });
    el.reflectionStars.appendChild(btn);
  }
}

function submitReflection() {
  clearInterval(reflectionInterval);
  reflectionInterval = null;
  el.modalReflection.classList.add('hidden');

  const end = new Date();
  const elapsedSec = state.sessionElapsedSec;
  const elapsedMin = Math.max(1, Math.round(elapsedSec / 60));
  const start = state.sessionStartTime ? new Date(state.sessionStartTime) : new Date(end.getTime() - elapsedSec * 1000);

  if (reflectionMode === 'focus') {
    const selectedTasks = state.tasks
      .filter((t) => state.selectedTaskIds.includes(t.id))
      .map((t) => ({ text: t.text, completed: t.completed }));

    state.logs.unshift({
      id: uid('log'),
      type: 'focus',
      durationMin: elapsedMin,
      interval: `${formatTimeHM(start)}-${formatTimeHM(end)}`,
      name: getSessionTitle(),
      tasks: selectedTasks,
      reflection: el.reflectionNotes.value.trim(),
      rating: pendingReflectionRating,
    });

    // Completed tasks must not persist into the next focus session
    state.selectedTaskIds = state.selectedTaskIds.filter((tid) => {
      const t = state.tasks.find((x) => x.id === tid);
      return t && !t.completed;
    });
    state.activeTaskId = state.selectedTaskIds[0] || null;
    state.sessionStartTime = null;
    state.sessionElapsedSec = 0;

    persist();
    renderFocusTasks();
    renderActivityLog();

    advanceSequenceOrSwitchTo('break');
    startTimer();
  } else {
    state.logs.unshift({
      id: uid('log'),
      type: 'break',
      durationMin: elapsedMin,
      interval: `${formatTimeHM(start)}-${formatTimeHM(end)}`,
      name: 'Break',
      tasks: [],
      reflection: el.reflectionNotes.value.trim(),
      rating: 0,
    });

    state.sessionStartTime = null;
    state.sessionElapsedSec = 0;

    persist();
    renderFocusTasks();
    renderActivityLog();

    advanceSequenceOrSwitchTo('focus');
    // Auto-start Focus timer & resume Focus background music
    startTimer();
  }
}

// ---------- Confirm Modal ----------
function openConfirmModal(title, msg, onYes) {
  el.modalConfirmTitle.textContent = title;
  el.modalConfirmMsg.textContent = msg;
  pendingConfirmAction = onYes;
  el.modalConfirm.classList.remove('hidden');
}

// ---------- Event Bindings ----------
function bindEvents() {
  el.focusTimeDisplay.addEventListener('click', toggleTimer);
  el.breakTimeDisplay.addEventListener('click', toggleTimer);

  // Clicking empty interior of active timer circle pauses/resumes
  el.focusFillCircle.addEventListener('click', (e) => {
    if (state.mode === 'focus') {
      e.stopPropagation();
      toggleTimer();
    }
  });
  el.breakFillCircle.addEventListener('click', (e) => {
    if (state.mode === 'break') {
      e.stopPropagation();
      toggleTimer();
    }
  });

  // Prevent mis-clicks in the task buffer area from toggling the timer
  el.focusTasksList.addEventListener('click', (e) => e.stopPropagation());

  el.focusMinus.addEventListener('click', () => adjustDuration(-state.focusIncrementMin));
  el.focusPlus.addEventListener('click', () => adjustDuration(state.focusIncrementMin));
  el.breakMinus.addEventListener('click', () => {
    const inc = state.breakIncrementCustom
      ? state.breakIncrementMin
      : computeDefaultBreakIncrement(state.currentSessionMin);
    adjustDuration(-inc);
  });
  el.breakPlus.addEventListener('click', () => {
    const inc = state.breakIncrementCustom
      ? state.breakIncrementMin
      : computeDefaultBreakIncrement(state.currentSessionMin);
    adjustDuration(inc);
  });

  // Auto-update suggested Break increment in Settings when Break duration changes
  el.settingBreakDur.addEventListener('input', () => {
    const mins = Math.max(1, Number(el.settingBreakDur.value) || 5);
    el.settingBreakInc.value = computeDefaultBreakIncrement(mins);
  });

  el.svgBreakGroup.addEventListener('click', () => {
    if (state.mode !== 'focus') return;
    openConfirmModal('Start Break?', 'Do you wish to start the Break?', () => {
      pauseTimer();
      openReflectionModal('focus');
    });
  });

  el.svgFocusGroup.addEventListener('click', () => {
    if (state.mode !== 'break') return;
    openConfirmModal('Start Focus?', 'Do you wish to end the Break and start Focus?', () => {
      pauseTimer();
      openReflectionModal('break');
    });
  });

  el.btnConfirmYes.addEventListener('click', () => {
    el.modalConfirm.classList.add('hidden');
    if (pendingConfirmAction) {
      const fn = pendingConfirmAction;
      pendingConfirmAction = null;
      fn();
    }
  });

  el.btnTasks.addEventListener('click', openTasksModal);
  el.btnSettings.addEventListener('click', openSettingsModal);

  // Allow clicking outside Settings & Tasks modals to close them
  el.modalTasks.addEventListener('click', (e) => {
    if (e.target === el.modalTasks) {
      closeTasksModal();
    }
  });
  el.modalSettings.addEventListener('click', (e) => {
    if (e.target === el.modalSettings) {
      el.modalSettings.classList.add('hidden');
    }
  });

  el.btnAddCategory.addEventListener('click', addCategory);
  el.inputNewCategory.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addCategory();
  });

  el.btnAddTask.addEventListener('click', addTask);
  el.inputNewTask.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addTask();
  });

  el.btnReflectionAddTask.addEventListener('click', () => {
    const text = el.reflectionNewTask.value.trim();
    if (!text) return;
    createTaskInSelectedCategory(text);
    el.reflectionNewTask.value = '';
    renderBreakNextTasksUI();
    renderFocusTasks();
  });
  el.reflectionNewTask.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      el.btnReflectionAddTask.click();
    }
  });

  el.btnStartWithTasks.addEventListener('click', closeTasksModal);

  el.toggleSequence.addEventListener('change', () => {
    el.sequenceBuilder.classList.toggle('hidden', !el.toggleSequence.checked);
  });

  el.btnAddSeqStep.addEventListener('click', () => {
    const type = el.newStepType.value;
    const minutes = Math.max(1, Math.min(180, Number(el.newStepMins.value) || 25));
    state.sequenceSteps.push({ type, minutes });
    renderSequenceSteps();
  });

  el.uploadFocusMp3.addEventListener('change', (e) => handleMp3Upload(e.target.files[0], 'focus'));
  el.uploadBreakMp3.addEventListener('change', (e) => handleMp3Upload(e.target.files[0], 'break'));
  el.tasksUploadFocusMp3.addEventListener('change', (e) => handleMp3Upload(e.target.files[0], 'focus'));
  el.tasksUploadBreakMp3.addEventListener('change', (e) => handleMp3Upload(e.target.files[0], 'break'));
  el.tasksSelectFocusMusic.addEventListener('change', (e) => {
    state.focusMusicId = e.target.value;
    persist();
    renderMusicSelectors();
  });
  el.tasksSelectBreakMusic.addEventListener('change', (e) => {
    state.breakMusicId = e.target.value;
    persist();
    renderMusicSelectors();
  });

  el.btnSaveSettings.addEventListener('click', () => {
    state.focusDurationMin = Math.max(1, Math.min(180, Number(el.settingFocusDur.value) || 25));
    state.focusIncrementMin = Math.max(1, Math.min(30, Number(el.settingFocusInc.value) || 5));
    state.breakDurationMin = Math.max(1, Math.min(60, Number(el.settingBreakDur.value) || 5));
    const enteredBreakInc = Math.max(1, Math.min(20, Number(el.settingBreakInc.value) || computeDefaultBreakIncrement(state.breakDurationMin)));
    state.breakIncrementCustom = enteredBreakInc !== computeDefaultBreakIncrement(state.breakDurationMin);
    state.breakIncrementMin = enteredBreakInc;
    state.focusMusicId = el.selectFocusMusic.value;
    state.breakMusicId = el.selectBreakMusic.value;
    state.sequenceEnabled = el.toggleSequence.checked;

    if (!state.isRunning) {
      if (state.sequenceEnabled && state.sequenceSteps.length > 0) {
        state.sequenceIndex = 0;
        const first = state.sequenceSteps[0];
        switchToMode(first.type, first.minutes);
      } else {
        const mins = state.mode === 'focus' ? state.focusDurationMin : state.breakDurationMin;
        state.currentSessionMin = mins;
        state.totalSec = mins * 60;
        state.remainingSec = mins * 60;
        state.sessionElapsedSec = 0;
      }
    }

    persist();
    renderTimerText();
    renderSequenceBanner();
    el.modalSettings.classList.add('hidden');
  });

  el.btnStopSequence.addEventListener('click', () => {
    state.sequenceEnabled = false;
    persist();
    renderSequenceBanner();
  });

  el.btnSubmitReflection.addEventListener('click', submitReflection);

  el.btnToggleLog.addEventListener('click', () => {
    const isPortrait = window.matchMedia('(orientation: portrait)').matches;
    if (isPortrait) {
      el.activityLogPanel.style.height = '';
      el.activityLogPanel.classList.toggle('drawer-open');
      return;
    }
    if (el.activityLogPanel.classList.contains('collapsed')) {
      el.activityLogPanel.classList.remove('collapsed');
    } else if (el.activityLogPanel.classList.contains('expanded')) {
      el.activityLogPanel.classList.remove('expanded');
      el.activityLogPanel.classList.add('collapsed');
    } else {
      el.activityLogPanel.classList.add('expanded');
    }
  });

  // Portrait bottom drawer pull-up / pull-down gesture
  if (el.logPullHandle) {
    let draggingDrawer = false;
    let startY = 0;
    let startHeight = 76;
    let moved = false;

    el.logPullHandle.addEventListener('pointerdown', (e) => {
      if (!window.matchMedia('(orientation: portrait)').matches) return;
      draggingDrawer = true;
      moved = false;
      startY = e.clientY;
      startHeight = el.activityLogPanel.getBoundingClientRect().height;
      el.activityLogPanel.classList.add('dragging');
      el.logPullHandle.setPointerCapture(e.pointerId);
    });

    el.logPullHandle.addEventListener('pointermove', (e) => {
      if (!draggingDrawer) return;
      const dy = startY - e.clientY;
      if (Math.abs(dy) > 5) moved = true;
      const maxH = window.innerHeight * 0.82;
      const nextH = Math.max(76, Math.min(maxH, startHeight + dy));
      el.activityLogPanel.style.height = `${nextH}px`;
    });

    const endDrawerDrag = () => {
      if (!draggingDrawer) return;
      draggingDrawer = false;
      el.activityLogPanel.classList.remove('dragging');
      const currentH = el.activityLogPanel.getBoundingClientRect().height;
      el.activityLogPanel.style.height = '';
      if (!moved) {
        el.activityLogPanel.classList.toggle('drawer-open');
      } else {
        const shouldOpen = currentH > window.innerHeight * 0.28;
        el.activityLogPanel.classList.toggle('drawer-open', shouldOpen);
      }
    };

    el.logPullHandle.addEventListener('pointerup', endDrawerDrag);
    el.logPullHandle.addEventListener('pointercancel', endDrawerDrag);
  }

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.close === 'modal-tasks') {
        closeTasksModal();
      } else {
        document.getElementById(btn.dataset.close).classList.add('hidden');
      }
    });
  });

  setupTimeHandleDrag(el.focusTimeHandle, FOCUS_GEOM, true);
  setupTimeHandleDrag(el.breakTimeHandle, BREAK_GEOM, false);
  setupVolumeThumbDrag(el.focusVolThumb, FOCUS_GEOM, true);
  setupVolumeThumbDrag(el.breakVolThumb, BREAK_GEOM, false);
}

// ---------- Init ----------
async function init() {
  try {
    const res = await fetch('./assets/audio/tracks.json');
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0) {
        repoTracks = list.map((t) => ({ ...t, isDefault: true }));
      }
    }
  } catch (err) {
    console.warn('Using built-in default track list:', err);
  }

  try {
    const stored = await loadUploadedTracks();
    uploadedTracks = stored.map((item) => ({
      id: item.id,
      name: item.name,
      role: item.role,
      url: URL.createObjectURL(item.blob),
    }));
  } catch (err) {
    console.warn('IndexedDB unavailable:', err);
  }

  bindEvents();
  renderMode();
  renderTimerText();
  renderFocusTasks();
  renderSequenceBanner();
  updateVolumeSliderVisuals();
  renderActivityLog();

  openTasksModal();
}

init();
