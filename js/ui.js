/**
 * Lumi 2.0 Pro Max · Capa de UI Reactiva, Orbe Vivo (60 FPS), Drawers, TTS y Háptica
 */

import { ROOMS, ROOM_ORDER, SCENES, SCENE_ORDER, ENGINE_META } from './config.js';
import { RESULT_LABELS } from './metrics.js';

const RING_CIRCUMFERENCE = 565.49; // 2 * PI * 90

const ICONS = {
  washer: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="2" width="18" height="20" rx="3"/><circle cx="12" cy="13" r="5"/><path d="M7 6h2M15 6h2"/></svg>',
  kitchen: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>',
  bed: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9"/></svg>',
  bath: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16a1 1 0 0 1 1 1v3a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4v-3a1 1 0 0 1 1-1Z"/><path d="M6 12V5a2 2 0 0 1 2-2h3v2.25"/></svg>',
  sun: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-2.93 1.41-1.41M17.66 6.34l1.41-1.41M2 12h2M20 12h2m-2.93 7.07-1.41-1.41M6.34 6.34 4.93 4.93"/></svg>',
  home: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M9 22V12h6v10"/></svg>',
  moon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  power: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.36 6.64a9 9 0 1 1-12.73 0M12 2v10"/></svg>'
};

const FEMALE_VOICES = ['salome', 'dalia', 'paloma', 'elena', 'elvira', 'sabina', 'helena', 'laura', 'catalina', 'google español'];
const MALE_VOICES = ['gonzalo', 'jorge', 'alvaro', 'pablo', 'raul', 'diego', 'tomas', 'juan', 'pedro', 'carlos', 'enrique', 'alonso', 'arnau'];

export class LumiUI {
  constructor() {
    this.$ = id => document.getElementById(id);
    this.activeDrawer = null;
    this.toastTimer = null;

    // Estado del Orbe Vivo (Web Audio AnalyserNode)
    this._analyser = null;
    this._analyserBuf = null;
    this._rafId = null;
    this._smoothLevel = 0;
    this._reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;

    // TTS
    this.selectedVoice = null;
    this.speaking = false;
    this.deafUntil = 0;
  }

  get isDeaf() {
    return this.speaking || Date.now() < this.deafUntil;
  }

  /* ========================================================================
     RENDER INICIAL DEL PLANO Y ESCENAS
     ======================================================================== */
  renderFloorplan(onToggleRoom, onCancelTimer) {
    const grid = this.$('floorplanGrid');
    grid.innerHTML = '';

    for (const id of ROOM_ORDER) {
      const room = ROOMS[id];
      const card = document.createElement('div');
      card.className = 'room-card';
      card.dataset.room = id;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', `${room.name}: apagada. Toca para encender.`);

      card.innerHTML = `
        <div class="room-top">
          <div class="room-icon-wrap" aria-hidden="true">${ICONS[room.icon]}</div>
          <div class="room-switch" aria-hidden="true"><span class="room-switch-thumb"></span></div>
        </div>
        <div class="room-bottom">
          <div class="room-name">${room.name}</div>
          <div class="room-state" id="room-state-${id}">Apagada</div>
          <div class="room-timer-badge tabular" id="room-timer-${id}" hidden>
            <span id="room-timer-txt-${id}"></span>
            <button type="button" class="room-timer-cancel" data-cancel-room="${id}" aria-label="Cancelar temporizador de ${room.name}">✕</button>
          </div>
        </div>
      `;

      const trigger = ev => {
        if (ev.target.closest('.room-timer-cancel')) return;
        onToggleRoom(id);
      };
      card.addEventListener('click', trigger);
      card.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          trigger(ev);
        }
      });

      card.querySelector('.room-timer-cancel').addEventListener('click', ev => {
        ev.stopPropagation();
        onCancelTimer(id);
      });

      grid.appendChild(card);
    }
  }

  renderScenes(onSelectScene) {
    const grid = this.$('scenesGrid');
    grid.innerHTML = '';

    for (const id of SCENE_ORDER) {
      const scene = SCENES[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scene-btn';
      btn.dataset.scene = id;
      btn.innerHTML = `
        <span class="scene-icon" aria-hidden="true">${ICONS[scene.icon]}</span>
        <span class="scene-name">${scene.name}</span>
        <span class="scene-desc">${scene.description}</span>
      `;
      btn.addEventListener('click', () => onSelectScene(id));
      grid.appendChild(btn);
    }
  }

  /* ========================================================================
     ACTUALIZACIÓN DE HABITACIONES, AMBIENTE Y TEMPORIZADORES
     ======================================================================== */
  updateRoom(roomId, isOn, note = '', allStates = null) {
    const card = document.querySelector(`.room-card[data-room="${roomId}"]`);
    if (!card) return;
    const room = ROOMS[roomId];
    card.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    card.setAttribute(
      'aria-label',
      `${room.name}: ${isOn ? 'encendida' : 'apagada'}${note ? ` (${note})` : ''}. Toca para ${isOn ? 'apagar' : 'encender'}.`
    );

    const stateEl = this.$(`room-state-${roomId}`);
    if (stateEl) {
      stateEl.innerHTML = (isOn ? 'Encendida' : 'Apagada') + (note ? ` <span class="room-state-note">· ${note}</span>` : '');
    }

    if (allStates) {
      const litCount = ROOM_ORDER.filter(id => allStates[id]).length;
      document.documentElement.style.setProperty('--ambient', String(litCount / ROOM_ORDER.length));
      this.$('txtHomeSummary').textContent = `${litCount} de ${ROOM_ORDER.length} luces encendidas · Toca una zona para alternar`;
      this._highlightMatchingScene(allStates);
    }
  }

  _highlightMatchingScene(states) {
    for (const id of SCENE_ORDER) {
      const scene = SCENES[id];
      const matches = ROOM_ORDER.every(r => Boolean(states[r]) === Boolean(scene.states[r]));
      const btn = document.querySelector(`.scene-btn[data-scene="${id}"]`);
      if (btn) btn.dataset.active = matches ? 'true' : 'false';
    }
  }

  updateRoomTimer(roomId, timerInfo) {
    const badge = this.$(`room-timer-${roomId}`);
    const txt = this.$(`room-timer-txt-${roomId}`);
    if (!badge || !txt) return;

    if (!timerInfo) {
      badge.hidden = true;
      return;
    }

    const mins = Math.floor(timerInfo.remainingSec / 60);
    const secs = timerInfo.remainingSec % 60;
    const clock = mins > 0
      ? `${mins}:${String(secs).padStart(2, '0')}`
      : `${secs}s`;
    const actionTxt = timerInfo.on ? 'Encender' : 'Apagar';
    txt.textContent = `⏱ ${actionTxt} en ${clock}`;
    badge.hidden = false;
  }

  /* ========================================================================
     ORBE VIVO (Web Audio AnalyserNode a 60 FPS, solo transform y opacity)
     ======================================================================== */
  setOrbState(state) {
    this.$('orbStage').dataset.state = state;
    if (state !== 'listening') {
      this._resetOrbTransforms();
    }
  }

  attachAnalyser(analyser) {
    this._analyser = analyser;
    this._stopOrbLoop();
    if (!analyser || this._reducedMotion) {
      this._resetOrbTransforms();
      return;
    }
    this._analyserBuf = new Uint8Array(analyser.fftSize);
    this._startOrbLoop();
  }

  _startOrbLoop() {
    const orbBtn = this.$('btnOrb');
    const orbHalo = this.$('orbHalo');
    const orbStage = this.$('orbStage');

    const tick = () => {
      if (!this._analyser) return;

      if (orbStage.dataset.state === 'listening' && !this.isDeaf) {
        this._analyser.getByteTimeDomainData(this._analyserBuf);
        let sumSq = 0;
        for (let i = 0; i < this._analyserBuf.length; i += 2) {
          const v = (this._analyserBuf[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / (this._analyserBuf.length / 2));
        const target = Math.min(1, rms * 5.2);
        this._smoothLevel += (target - this._smoothLevel) * 0.22;

        const btnScale = 1 + this._smoothLevel * 0.14;
        const haloScale = 1.04 + this._smoothLevel * 0.42;
        const haloOpacity = 0.28 + this._smoothLevel * 0.58;

        orbBtn.style.transform = `scale(${btnScale.toFixed(3)})`;
        orbHalo.style.transform = `scale(${haloScale.toFixed(3)})`;
        orbHalo.style.opacity = haloOpacity.toFixed(3);
      } else {
        this._smoothLevel *= 0.85;
        if (this._smoothLevel < 0.01) {
          this._resetOrbTransforms();
        }
      }

      this._rafId = requestAnimationFrame(tick);
    };

    this._rafId = requestAnimationFrame(tick);
  }

  _stopOrbLoop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _resetOrbTransforms() {
    const orbBtn = this.$('btnOrb');
    const orbHalo = this.$('orbHalo');
    if (orbBtn) orbBtn.style.transform = '';
    if (orbHalo) {
      orbHalo.style.transform = '';
      orbHalo.style.opacity = '';
    }
  }

  /* ========================================================================
     ANILLO DE CONFIANZA Y TEXTOS DEL ASISTENTE
     ======================================================================== */
  setConfidenceRing(score, thresholdPct) {
    const clamped = Math.max(0, Math.min(1, score));
    this.$('orbRingProgress').style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - clamped)).toFixed(1);
    this.$('orbRing').classList.toggle('passes', clamped >= thresholdPct / 100);
  }

  setThresholdMark(thresholdPct) {
    this.$('orbRingMark').setAttribute('transform', `rotate(${thresholdPct * 3.6} 100 100)`);
  }

  setBubble(text) {
    this.$('lumiBubble').textContent = text;
  }

  setTranscript(liveText, metaText = '') {
    this.$('txtTranscript').textContent = liveText;
    if (metaText !== undefined) this.$('txtDecision').textContent = metaText;
  }

  setVoiceStatus({ badgeText, tone, subtitle, listening, busy = false }) {
    const pill = this.$('pillVoice');
    pill.dataset.tone = tone || '';
    this.$('txtVoiceBadge').textContent = badgeText;
    if (subtitle) this.$('txtVoiceState').textContent = subtitle;

    const btnListen = this.$('btnListen');
    const btnOrb = this.$('btnOrb');
    const btnDockMic = this.$('btnDockMic');

    btnListen.disabled = busy;
    btnOrb.disabled = busy;
    btnDockMic.disabled = busy;

    btnListen.setAttribute('aria-pressed', listening ? 'true' : 'false');
    btnOrb.setAttribute('aria-pressed', listening ? 'true' : 'false');
    btnDockMic.setAttribute('aria-pressed', listening ? 'true' : 'false');
    btnListen.textContent = busy ? 'Preparando…' : (listening ? 'Pausar a Lumi' : 'Activar a Lumi');
  }

  setModeUI(mode, settings) {
    document.querySelectorAll('.segmented-btn').forEach(btn => {
      btn.setAttribute('aria-pressed', btn.dataset.mode === mode ? 'true' : 'false');
    });
    document.querySelectorAll('[data-mode-only]').forEach(el => {
      el.hidden = el.dataset.modeOnly !== mode;
    });

    const threshold = settings.thresholds[mode];
    this.$('rngThreshold').value = threshold;
    this.$('txtThreshold').textContent = `${threshold}%`;
    this.setThresholdMark(threshold);

    this.$('chkWake').checked = settings.wakeWord[mode];
    this.$('txtExamples').innerHTML = ENGINE_META[mode]?.exampleHtml || '';
  }

  setHardwareStatus({ channel, state, label }) {
    const pill = this.$('pillHardware');
    const txt = this.$('txtHardware');
    const btnUsb = this.$('btnUsb');
    const btnBle = this.$('btnBle');
    const btnRefresh = this.$('btnRefreshState');

    txt.textContent = label;
    if (state === 'connected') pill.dataset.tone = 'ok';
    else if (state === 'connecting') pill.dataset.tone = 'warn';
    else pill.dataset.tone = 'sim';

    const usbOn = channel === 'usb' && state === 'connected';
    const bleOn = channel === 'ble' && state === 'connected';

    btnUsb.setAttribute('aria-pressed', usbOn ? 'true' : 'false');
    btnUsb.querySelector('.btn-label').textContent = usbOn ? 'Desconectar USB' : 'USB';

    btnBle.setAttribute('aria-pressed', bleOn ? 'true' : 'false');
    btnBle.querySelector('.btn-label').textContent = bleOn ? 'Desconectar BLE' : 'Bluetooth';

    btnRefresh.hidden = state !== 'connected';
  }

  setNetworkStatus(isOnline) {
    const pill = this.$('pillNet');
    pill.dataset.tone = isOnline ? 'ok' : 'warn';
    this.$('txtNet').textContent = isOnline ? 'En línea' : 'Sin red';
  }

  /* ========================================================================
     DRAWERS / BOTTOM SHEETS
     ======================================================================== */
  setupDrawers() {
    const backdrop = this.$('drawerBackdrop');

    document.querySelectorAll('[data-open-drawer]').forEach(btn => {
      btn.addEventListener('click', () => this.openDrawer(btn.dataset.openDrawer));
    });
    document.querySelectorAll('[data-close-drawer]').forEach(btn => {
      btn.addEventListener('click', () => this.closeDrawer());
    });
    backdrop.addEventListener('click', () => this.closeDrawer());
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && this.activeDrawer) this.closeDrawer();
    });
  }

  openDrawer(name) {
    if (this.activeDrawer) this.closeDrawer(true);
    const el = this.$(`drawer-${name}`);
    if (!el) return;
    el.hidden = false;
    requestAnimationFrame(() => {
      el.classList.add('open');
      this.$('drawerBackdrop').classList.add('open');
    });
    this.activeDrawer = el;
  }

  closeDrawer(immediate = false) {
    if (!this.activeDrawer) return;
    const el = this.activeDrawer;
    el.classList.remove('open');
    this.$('drawerBackdrop').classList.remove('open');
    this.activeDrawer = null;
    if (immediate) {
      el.hidden = true;
    } else {
      setTimeout(() => {
        if (this.activeDrawer !== el) el.hidden = true;
      }, 280);
    }
  }

  /* ========================================================================
     TTS (Web Speech Synthesis) CON PREVENCIÓN DE ECO
     ======================================================================== */
  populateTtsVoices(savedVoiceName, onVoiceSelected) {
    if (!('speechSynthesis' in window)) return;
    const score = v => {
      const n = v.name.toLowerCase();
      let p = 0;
      if (n.includes('natural')) p += 60;
      else if (n.includes('online')) p += 30;
      const fi = FEMALE_VOICES.findIndex(x => n.includes(x));
      if (fi >= 0) p += 40 - fi;
      if (MALE_VOICES.some(x => n.includes(x))) p -= 80;
      if (/^es[-_]CO/i.test(v.lang)) p += 8;
      else if (/^es[-_](MX|US|419)/i.test(v.lang)) p += 4;
      if (v.localService === false && !navigator.onLine) p -= 200;
      return p;
    };

    const voices = speechSynthesis
      .getVoices()
      .filter(v => /^es/i.test(v.lang))
      .sort((a, b) => score(b) - score(a));

    const sel = this.$('selTtsVoice');
    sel.innerHTML = '';

    if (!voices.length) {
      sel.innerHTML = '<option value="">Voz por defecto del navegador</option>';
      this.selectedVoice = null;
      return;
    }

    for (const v of voices) {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = v.name.replace(/^Microsoft /, '') + ` (${v.lang})` + (v.localService === false ? ' · online' : '');
      sel.appendChild(opt);
    }

    const saved = voices.find(v => v.name === savedVoiceName);
    this.selectedVoice = (saved && !(saved.localService === false && !navigator.onLine)) ? saved : voices[0];
    sel.value = this.selectedVoice.name;
    if (onVoiceSelected) onVoiceSelected(this.selectedVoice.name);
  }

  speak(text, { enabled = true, onDone = null } = {}) {
    this.setBubble(text);
    this.setOrbState('speaking');

    if (!enabled || !('speechSynthesis' in window)) {
      setTimeout(() => onDone?.(), 1100);
      return;
    }

    let failsafe;
    const finish = () => {
      clearTimeout(failsafe);
      this.deafUntil = Date.now() + 1150;
      this.speaking = false;
      onDone?.();
    };

    this.speaking = true;
    failsafe = setTimeout(finish, Math.max(3000, text.length * 105));

    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = this.selectedVoice ? this.selectedVoice.lang : 'es-CO';
    if (this.selectedVoice) u.voice = this.selectedVoice;
    u.rate = 0.96;
    u.pitch = 1.08;
    u.onend = finish;
    u.onerror = finish;
    speechSynthesis.speak(u);
  }

  /* ========================================================================
     HISTORIAL, PRUEBAS, CONSOLA, TOAST Y HÁPTICA
     ======================================================================== */
  renderHistory(entries) {
    const body = this.$('historyBody');
    const empty = this.$('historyEmpty');
    body.innerHTML = '';
    empty.hidden = entries.length > 0;

    for (const item of entries) {
      const tr = document.createElement('tr');
      const [statusLabel, statusClass] = RESULT_LABELS[item.status] || [item.status, ''];
      const orderCol = item.label + (item.heard ? ` · «${item.heard}»` : '');
      const statusText = item.latencyMs != null ? `${statusLabel} (${item.latencyMs} ms)` : statusLabel;

      [item.time, item.source, orderCol, statusText].forEach((val, idx) => {
        const td = document.createElement('td');
        td.textContent = val;
        if (idx === 3 && statusClass) td.className = statusClass;
        tr.appendChild(td);
      });
      body.appendChild(tr);
    }
  }

  renderTests(voiceRows, connRows) {
    const vBody = this.$('testVoiceBody');
    const vEmpty = this.$('testVoiceEmpty');
    vBody.innerHTML = '';
    vEmpty.hidden = voiceRows.length > 0;

    for (const r of voiceRows) {
      const tr = document.createElement('tr');
      [r.mode, r.noise, r.order, r.attempts, r.hits, `${r.pct}%`, r.avgLat].forEach(val => {
        const td = document.createElement('td');
        td.textContent = String(val);
        tr.appendChild(td);
      });
      vBody.appendChild(tr);
    }

    const cBody = this.$('testConnBody');
    const cEmpty = this.$('testConnEmpty');
    cBody.innerHTML = '';
    cEmpty.hidden = connRows.length > 0;

    for (const c of connRows) {
      const tr = document.createElement('tr');
      [c.channel, c.orders, c.confirmed, `${c.pct}%`, c.avgLat, c.maxLat].forEach(val => {
        const td = document.createElement('td');
        td.textContent = String(val);
        tr.appendChild(td);
      });
      cBody.appendChild(tr);
    }
  }

  appendLog(message) {
    const box = this.$('consoleBox');
    if (!box) return;
    const ts = new Date().toLocaleTimeString();
    box.textContent += `[${ts}] ${message}\n`;
    box.scrollTop = box.scrollHeight;
  }

  clearLog() {
    this.$('consoleBox').textContent = '';
  }

  showToast(message, durationMs = 2600) {
    const el = this.$('toast');
    el.textContent = message;
    el.classList.add('visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('visible'), durationMs);
  }

  haptic(enabled, pattern = 14) {
    if (!enabled || !navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch {}
  }
}
