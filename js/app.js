/**
 * Lumi 2.0 Pro Max · Orquestador principal
 * Conecta Hardware (USB/BLE), Motores de Voz (Vosk/Web), Parser, Temporizadores, Métricas y UI.
 */

import {
  ROOMS,
  ROOM_ORDER,
  SCENES,
  ENGINE_META,
  loadSettings,
  saveSettings,
  formatOrderName
} from './config.js';
import { HardwareController } from './hardware.js';
import { parseVoiceCommand, formatDuration } from './parser.js';
import { MetricsStore } from './metrics.js';
import { VoskVoiceEngine } from './voice-vosk.js';
import { WebVoiceEngine } from './voice-web.js';
import { LumiUI } from './ui.js';

const RESPONSE_TEMPLATES = {
  on: [
    h => `Listo, encendí ${h}.`,
    h => `Con mucho gusto, ya encendí ${h}.`,
    h => `Hecho. ${h.charAt(0).toUpperCase() + h.slice(1)} ya tiene luz.`
  ],
  off: [
    h => `Listo, apagué ${h}.`,
    h => `Con mucho gusto, ya apagué ${h}.`,
    h => `Hecho, apagué ${h}.`
  ]
};

class LumiApp {
  constructor() {
    this.settings = loadSettings();
    this.ui = new LumiUI();
    this.metrics = new MetricsStore();

    this.listening = false;
    this.starting = false;
    this.lastOrder = { key: '', ts: 0 };
    this.lastPhraseIdx = -1;

    // Temporizadores activos por habitación: Map<roomId, { on, endAt, intervalId }>
    this.timers = new Map();

    // Hardware IoT
    this.hardware = new HardwareController({
      onRoomState: (roomId, isOn, note) => {
        this.ui.updateRoom(roomId, isOn, note, this.hardware.roomStates);
      },
      onConnectionChange: info => {
        this.ui.setHardwareStatus(info);
      },
      onLog: msg => this.ui.appendLog(msg)
    });

    // Motor 1: Vosk Offline
    this.voskEngine = new VoskVoiceEngine({
      isDeaf: () => this.ui.isDeaf,
      onProgress: msg => this.ui.setBubble(msg),
      onAnalyserReady: analyser => this.ui.attachAnalyser(analyser),
      onLog: msg => this.ui.appendLog(msg),
      onPartial: (partial, isStableMatch) => {
        this.ui.setTranscript(`Escuchando: «${partial}…»`);
        this.ui.setConfidenceRing(0.45, this.currentThreshold);
        if (isStableMatch) {
          this.handleTranscript(partial, 0.9, true);
        }
      },
      onResult: (text, conf) => {
        if (!text) {
          this.ui.setConfidenceRing(0, this.currentThreshold);
          this.recordTestAttempt(false, 'no se reconoció nada');
          return;
        }
        this.handleTranscript(text, conf, false);
      }
    });

    // Motor 2: Web Speech API
    this.webEngine = new WebVoiceEngine({
      isDeaf: () => this.ui.isDeaf,
      onAnalyserReady: analyser => this.ui.attachAnalyser(analyser),
      onLog: msg => this.ui.appendLog(msg),
      onStarted: () => {
        if (!this.listening) return;
        this.ui.setVoiceStatus({
          badgeText: 'Escuchando',
          tone: 'ok',
          subtitle: 'Modo Navegador (en línea)',
          listening: true
        });
        this.ui.setOrbState('listening');
      },
      onPartial: (text, conf) => {
        this.ui.setTranscript(`Escuchando: «${text}…»`);
        this.ui.setConfidenceRing(0.45, this.currentThreshold);
        this.handleTranscript(text, conf, true);
      },
      onResult: (text, conf) => {
        this.handleTranscript(text, conf, false);
      },
      onError: msg => {
        this.listening = false;
        this.ui.setVoiceStatus({
          badgeText: 'Sin permiso',
          tone: 'err',
          subtitle: 'Revisa permisos del micrófono',
          listening: false
        });
        this.ui.setOrbState('idle');
        this.ui.setBubble(msg);
      },
      onNetworkLost: () => {
        this.ui.setBubble('Se perdió el internet. Cambio automáticamente al modo offline (Vosk).');
        if (this.settings.mode === 'web') this.switchMode('vosk');
      }
    });
  }

  get currentThreshold() {
    return this.settings.thresholds[this.settings.mode];
  }

  init() {
    const $ = this.ui.$;

    // 1. Render inicial de componentes
    this.ui.renderFloorplan(
      roomId => this.toggleRoomManual(roomId),
      roomId => this.cancelTimer(roomId, true)
    );
    this.ui.renderScenes(sceneId => this.executeScene(sceneId, 'Escena'));
    this.ui.setupDrawers();

    // 2. Poblar objetivos de pruebas
    const targetSel = $('selTestTarget');
    for (const opt of this.metrics.getTargetOptions()) {
      const el = document.createElement('option');
      el.value = opt.value;
      el.textContent = opt.label;
      targetSel.appendChild(el);
    }

    // 3. Sincronizar controles con preferencias guardadas
    $('chkGrammar').checked = this.settings.useGrammar;
    $('chkLumiVocab').checked = this.settings.lumiInVocab;
    $('inpVoskUrl').value = this.settings.voskModelUrl;
    $('selLang').value = this.settings.webLang;
    $('chkSpeak').checked = this.settings.speakResponses;
    $('chkHaptics').checked = this.settings.haptics;

    this.ui.setModeUI(this.settings.mode, this.settings);
    this.ui.setHardwareStatus({ channel: 'none', state: 'disconnected', label: 'Modo Simulación' });
    this.ui.setNetworkStatus(navigator.onLine);
    this.ui.renderTests(this.metrics.getVoiceRows(), this.metrics.getConnectionRows());

    // Ocultar botones de hardware no soportados por el navegador actual
    if (!this.hardware.supportsSerial) $('btnUsb').hidden = true;
    if (!this.hardware.supportsBluetooth) {
      $('btnBle').hidden = true;
      $('btnDockBle').disabled = true;
    }

    // 4. Voces TTS
    if ('speechSynthesis' in window) {
      const refreshVoices = () => {
        this.ui.populateTtsVoices(this.settings.ttsVoiceName, chosen => {
          if (!this.settings.ttsVoiceName && chosen) {
            this.settings.ttsVoiceName = chosen;
            saveSettings(this.settings);
          }
        });
      };
      refreshVoices();
      speechSynthesis.onvoiceschanged = refreshVoices;
      window.addEventListener('online', refreshVoices);
      window.addEventListener('offline', refreshVoices);
    }

    // 5. Enlazar eventos
    this._bindEvents();

    // 6. Avisos de entorno y Service Worker
    if (window.location.protocol === 'file:') {
      $('fileNotice').hidden = false;
      this.ui.appendLog('⚠ Abierto como file://. Usa Live Server, Netlify o GitHub Pages.');
    }
    if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
      navigator.serviceWorker.register('./sw.js').catch(err => {
        this.ui.appendLog('Service Worker no registrado: ' + err.message);
      });
    }
  }

  _bindEvents() {
    const $ = this.ui.$;

    // Activar / Pausar escucha
    const toggleListen = () => (this.listening ? this.stopListening() : this.startListening());
    $('btnListen').addEventListener('click', toggleListen);
    $('btnOrb').addEventListener('click', toggleListen);
    $('btnDockMic').addEventListener('click', toggleListen);

    // Selector de motor
    document.querySelectorAll('.segmented-btn').forEach(btn => {
      btn.addEventListener('click', () => this.switchMode(btn.dataset.mode));
    });

    // Conexión Hardware USB / BLE
    $('btnUsb').addEventListener('click', () => this.toggleUsb());
    $('btnBle').addEventListener('click', () => this.toggleBle());
    $('btnDockBle').addEventListener('click', () => this.toggleBle());
    $('btnRefreshState').addEventListener('click', () => {
      this.hardware.queryState();
      this.ui.showToast('Consultando estado real al Arduino…');
    });

    // Ajustes persistentes
    $('rngThreshold').addEventListener('input', ev => {
      const val = Number(ev.target.value);
      this.settings.thresholds[this.settings.mode] = val;
      $('txtThreshold').textContent = `${val}%`;
      this.ui.setThresholdMark(val);
      saveSettings(this.settings);
    });

    $('chkWake').addEventListener('change', ev => {
      this.settings.wakeWord[this.settings.mode] = ev.target.checked;
      saveSettings(this.settings);
      if (this.settings.mode === 'vosk') this._restartIfListening();
    });

    $('chkGrammar').addEventListener('change', ev => {
      this.settings.useGrammar = ev.target.checked;
      saveSettings(this.settings);
      if (this.settings.mode === 'vosk') this._restartIfListening();
    });

    $('chkLumiVocab').addEventListener('change', ev => {
      this.settings.lumiInVocab = ev.target.checked;
      saveSettings(this.settings);
      if (this.settings.mode === 'vosk') this._restartIfListening();
    });

    $('inpVoskUrl').addEventListener('change', ev => {
      const val = ev.target.value.trim();
      if (!val) return;
      this.settings.voskModelUrl = val;
      saveSettings(this.settings);
    });

    $('selLang').addEventListener('change', ev => {
      this.settings.webLang = ev.target.value;
      saveSettings(this.settings);
      if (this.settings.mode === 'web') this._restartIfListening();
    });

    $('chkSpeak').addEventListener('change', ev => {
      this.settings.speakResponses = ev.target.checked;
      saveSettings(this.settings);
    });

    $('selTtsVoice').addEventListener('change', ev => {
      const name = ev.target.value;
      this.settings.ttsVoiceName = name;
      saveSettings(this.settings);
      this.ui.selectedVoice = speechSynthesis.getVoices().find(v => v.name === name) || null;
      this.ui.speak('Hola, soy Lumi. Así suena mi voz para cuidar las luces de tu casa.', {
        enabled: true,
        onDone: () => this._restoreOrb()
      });
    });

    $('btnTestVoice').addEventListener('click', () => {
      this.ui.speak('Hola, soy Lumi. Con mucho gusto cuido las luces de tu casa.', {
        enabled: true,
        onDone: () => this._restoreOrb()
      });
    });

    $('chkHaptics').addEventListener('change', ev => {
      this.settings.haptics = ev.target.checked;
      saveSettings(this.settings);
      if (this.settings.haptics) this.ui.haptic(true, 18);
    });

    // Consola y Pruebas
    $('btnClearLog').addEventListener('click', () => this.ui.clearLog());
    $('btnCsvVoice').addEventListener('click', () => this.metrics.exportVoiceCsv());
    $('btnCsvConn').addEventListener('click', () => this.metrics.exportConnectionCsv());
    $('btnResetTests').addEventListener('click', () => {
      if (!confirm('¿Borrar todos los resultados guardados de las pruebas?')) return;
      this.metrics.clearTests();
      this.ui.renderTests(this.metrics.getVoiceRows(), this.metrics.getConnectionRows());
      this.ui.showToast('Datos de pruebas borrados.');
    });

    // Red Online / Offline
    window.addEventListener('online', () => {
      this.ui.setNetworkStatus(true);
      this.ui.appendLog('Conexión a internet restaurada.');
    });
    window.addEventListener('offline', () => {
      this.ui.setNetworkStatus(false);
      this.ui.appendLog('Sin internet. Lumi sigue operando en modo offline.');
      if (this.settings.mode === 'web') {
        this.ui.setBubble('Se perdió el internet. Paso al modo sin conexión (Vosk).');
        this.switchMode('vosk');
      }
    });
  }

  /* ========================================================================
     CONTROL DE ESCUCHA Y CAMBIO DE MOTOR
     ======================================================================== */
  async startListening() {
    if (this.starting || this.listening) return;
    this.starting = true;
    const mode = this.settings.mode;

    this.ui.setOrbState('loading');
    this.ui.setVoiceStatus({
      badgeText: 'Iniciando…',
      tone: 'warn',
      subtitle: mode === 'vosk' ? 'Preparando modelo offline…' : 'Abriendo micrófono…',
      listening: false,
      busy: true
    });

    try {
      if (mode === 'vosk') {
        await this.voskEngine.start({
          modelUrl: this.settings.voskModelUrl,
          useGrammar: this.settings.useGrammar,
          requireWake: this.settings.wakeWord.vosk,
          lumiInVocab: this.settings.lumiInVocab
        });
      } else {
        await this.webEngine.start({ lang: this.settings.webLang });
      }

      this.listening = true;
      this.ui.haptic(this.settings.haptics, [12, 30, 12]);
      this.ui.setOrbState('listening');
      this.ui.setVoiceStatus({
        badgeText: 'Escuchando',
        tone: 'ok',
        subtitle: `Activo con ${ENGINE_META[mode].label}`,
        listening: true,
        busy: false
      });
      this.ui.setBubble('Te escucho. Dime qué luz quieres controlar o prueba una escena.');
      this.ui.appendLog(`Escucha activa (${ENGINE_META[mode].label}).`);
    } catch (err) {
      const msg = err?.message || String(err);
      this.ui.appendLog(`Error al iniciar ${ENGINE_META[mode].label}: ${msg}`);
      this.ui.setBubble(msg);
      this.ui.setVoiceStatus({
        badgeText: 'Error',
        tone: 'err',
        subtitle: 'No se pudo iniciar el micrófono',
        listening: false,
        busy: false
      });
      this.ui.setOrbState('idle');
      await this._stopCurrentEngine();
      this.listening = false;
    } finally {
      this.starting = false;
    }
  }

  async stopListening(silent = false) {
    this.listening = false;
    await this._stopCurrentEngine();
    this.ui.setConfidenceRing(0, this.currentThreshold);
    this.ui.setOrbState('idle');
    this.ui.setVoiceStatus({
      badgeText: 'En pausa',
      tone: '',
      subtitle: 'Toca el orbe para activar a Lumi',
      listening: false,
      busy: false
    });
    if (!silent) {
      this.ui.setBubble('Me quedo en pausa. Toca el orbe cuando quieras hablarme.');
      this.ui.appendLog('Escucha pausada.');
    }
  }

  async _stopCurrentEngine() {
    try { await this.voskEngine.stop(); } catch {}
    try { await this.webEngine.stop(); } catch {}
  }

  async switchMode(newMode) {
    if (newMode === this.settings.mode || this.starting) return;
    const wasListening = this.listening;
    if (wasListening) await this.stopListening(true);

    this.settings.mode = newMode;
    saveSettings(this.settings);
    this.ui.setModeUI(newMode, this.settings);
    this.ui.setConfidenceRing(0, this.currentThreshold);

    const offlineWarn = newMode === 'web' && !navigator.onLine
      ? ' Ojo: ahora estás sin internet y el modo Navegador requiere red.'
      : '';
    this.ui.setBubble(`Motor cambiado a ${ENGINE_META[newMode].label}.${offlineWarn}`);
    this.ui.appendLog(`Modo de voz: ${ENGINE_META[newMode].label}`);

    if (wasListening) this.startListening();
  }

  async _restartIfListening() {
    if (!this.listening) return;
    await this.stopListening(true);
    this.startListening();
  }

  _restoreOrb() {
    this.ui.setOrbState(this.listening ? 'listening' : 'idle');
  }

  /* ========================================================================
     PROCESAMIENTO DE TRANSCRIPCIONES Y ACCIONES
     ======================================================================== */
  handleTranscript(text, conf, isPartial) {
    const pct = Math.round(conf * 100);
    if (!isPartial) {
      this.ui.setConfidenceRing(conf, this.currentThreshold);
      setTimeout(() => {
        if (this.listening) this.ui.setConfidenceRing(0, this.currentThreshold);
      }, 2400);
    }

    const cmd = parseVoiceCommand(text, {
      mode: this.settings.mode,
      requireWake: this.settings.wakeWord[this.settings.mode]
    });

    if (cmd.ignored) {
      if (!isPartial) {
        this.ui.setTranscript(`Oí: «${text}»`, cmd.reason);
        this.ui.appendLog(`Ignorado («${text}»): ${cmd.reason}`);
        this.recordTestAttempt(false, `ignorada: ${cmd.reason}`);
        if (!cmd.ambient) {
          this._showDoubt(`Te oí «${text}», pero no entendí la orden. ${cmd.reason}`);
        }
      }
      return;
    }

    // Deduplicación parcial/final (2 s)
    const dedupKey = cmd.type === 'scene'
      ? `scene:${cmd.sceneId}`
      : cmd.type === 'cancel_timer'
        ? `cancel:${cmd.roomId}`
        : `light:${cmd.on ? '1' : '0'}:${cmd.roomId}:${cmd.delaySec || 0}`;

    const now = Date.now();
    if (dedupKey === this.lastOrder.key && now - this.lastOrder.ts < 2000) return;

    if (!isPartial && pct < this.currentThreshold) {
      const msg = `Confianza baja (${pct}% < mínimo ${this.currentThreshold}%).`;
      this.ui.setTranscript(`Oí: «${text}»`, msg);
      this.ui.appendLog(msg);
      this.recordTestAttempt(false, `confianza baja (${pct}%)`);
      this._showDoubt(`No estoy segura (${pct}%). Repite la orden un poco más cerca del micrófono.`);
      return;
    }

    this.lastOrder = { key: dedupKey, ts: now };
    const detail = isPartial ? 'al vuelo' : `${pct}%`;
    this.ui.setTranscript(`Escuché: «${text}»`, `Aceptada (${detail})`);
    this.ui.appendLog(`Orden aceptada: «${text}» (${detail})`);

    // Registrar precisión en Modo de Pruebas
    if (cmd.type === 'light' && !cmd.delaySec) {
      const targetKey = this.ui.$('selTestTarget').value;
      const gotKey = (cmd.on ? '1' : '0') + cmd.roomId;
      this.recordTestAttempt(gotKey === targetKey, `entendí «${text}»`);
    } else if (cmd.type === 'scene' && (cmd.sceneId === 'all_on' || cmd.sceneId === 'all_off')) {
      const targetKey = this.ui.$('selTestTarget').value;
      const gotKey = (cmd.sceneId === 'all_on' ? '1' : '0') + 'todas';
      this.recordTestAttempt(gotKey === targetKey, `entendí «${text}»`);
    }

    // Ejecutar acción
    if (cmd.type === 'scene') {
      this.executeScene(cmd.sceneId, 'Voz', text);
    } else if (cmd.type === 'cancel_timer') {
      this.cancelTimer(cmd.roomId, false, true);
    } else if (cmd.type === 'light' && cmd.delaySec) {
      this.scheduleTimer(cmd.on, cmd.roomId, cmd.delaySec, text);
    } else if (cmd.type === 'light') {
      this.executeLightOrder(cmd.on, cmd.roomId, 'Voz', text);
    }
  }

  _showDoubt(message) {
    this.ui.setBubble(message);
    this.ui.setOrbState('doubt');
    setTimeout(() => this._restoreOrb(), 1050);
  }

  /* ========================================================================
     EJECUCIÓN DE LUCES, ESCENAS Y TEMPORIZADORES
     ======================================================================== */
  async toggleRoomManual(roomId) {
    this.ui.haptic(this.settings.haptics, 12);
    const nextOn = !this.hardware.roomStates[roomId];
    await this.executeLightOrder(nextOn, roomId, 'Toque');
  }

  async executeLightOrder(on, roomId, source, heard = '') {
    const res = await this.hardware.sendCommand(on, roomId);
    const label = formatOrderName(on, roomId);

    this.metrics.addHistory({
      source,
      label,
      heard,
      status: res.status,
      latencyMs: res.latencyMs
    });
    this.ui.renderHistory(this.metrics.history);

    this.metrics.recordHardwareSend({
      enabled: this.ui.$('chkTestMode').checked,
      channel: res.channel,
      source,
      mode: this.settings.mode,
      targetKey: this.ui.$('selTestTarget').value,
      noise: this.ui.$('selTestNoise').value,
      confirmed: res.status === 'confirmado',
      latencyMs: res.latencyMs
    });
    this.ui.renderTests(this.metrics.getVoiceRows(), this.metrics.getConnectionRows());

    if (source === 'Voz' || source === 'Temporizador') {
      this.ui.haptic(this.settings.haptics, 16);
      const reply = this._buildReplyText(res.status, this._pickPhrase(on, roomId));
      this.ui.speak(reply, {
        enabled: this.settings.speakResponses,
        onDone: () => this._restoreOrb()
      });
    }
  }

  async executeScene(sceneId, source = 'Escena', heard = '') {
    const scene = SCENES[sceneId];
    if (!scene) return;
    this.ui.haptic(this.settings.haptics, [12, 24, 12]);

    const res = await this.hardware.applyScene(scene);
    this.metrics.addHistory({
      source,
      label: `Escena: ${scene.name}`,
      heard,
      status: res.status,
      latencyMs: res.latencyMs
    });
    this.ui.renderHistory(this.metrics.history);

    if (source === 'Voz') {
      const reply = this._buildReplyText(res.status, scene.response);
      this.ui.speak(reply, {
        enabled: this.settings.speakResponses,
        onDone: () => this._restoreOrb()
      });
    } else {
      this.ui.showToast(`${scene.name} activado${res.status === 'pantalla' ? ' (Simulación)' : ''}`);
    }
  }

  scheduleTimer(on, roomId, delaySec, heard = '') {
    const targets = roomId === 'todas' ? ROOM_ORDER : [roomId];
    const endAt = Date.now() + delaySec * 1000;

    for (const id of targets) {
      this._clearRoomTimer(id);

      const updateTick = () => {
        const remainingSec = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
        if (remainingSec <= 0) {
          this._clearRoomTimer(id);
          this.executeLightOrder(on, id, 'Temporizador');
          return;
        }
        this.ui.updateRoomTimer(id, { on, remainingSec });
      };

      const intervalId = setInterval(updateTick, 500);
      this.timers.set(id, { on, endAt, intervalId });
      this.ui.updateRoomTimer(id, { on, remainingSec: delaySec });
    }

    const durText = formatDuration(delaySec);
    const placeText = roomId === 'todas' ? 'todas las luces' : ROOMS[roomId].article;
    const verbText = on ? 'encenderé' : 'apagaré';
    const msg = `Perfecto, ${verbText} ${placeText} en ${durText}.`;

    this.ui.haptic(this.settings.haptics, 16);
    this.ui.appendLog(`Temporizador programado: ${formatOrderName(on, roomId)} en ${durText} (oí «${heard}»).`);
    this.ui.speak(msg, {
      enabled: this.settings.speakResponses,
      onDone: () => this._restoreOrb()
    });
  }

  cancelTimer(roomId, fromButton = false, speakFeedback = false) {
    const targets = roomId === 'todas' ? ROOM_ORDER : [roomId];
    let cancelled = 0;

    for (const id of targets) {
      if (this.timers.has(id)) {
        this._clearRoomTimer(id);
        cancelled++;
      }
    }

    if (fromButton) {
      this.ui.haptic(this.settings.haptics, 10);
      this.ui.showToast(`Temporizador cancelado en ${ROOMS[roomId]?.name || roomId}.`);
      this.ui.appendLog(`Temporizador cancelado manualmente en ${roomId}.`);
      return;
    }

    if (speakFeedback) {
      const msg = cancelled > 0
        ? (roomId === 'todas' ? 'Listo, cancelé todos los temporizadores.' : `Listo, cancelé el temporizador de ${ROOMS[roomId].article}.`)
        : 'No había ningún temporizador activo.';
      this.ui.speak(msg, {
        enabled: this.settings.speakResponses,
        onDone: () => this._restoreOrb()
      });
    }
  }

  _clearRoomTimer(roomId) {
    const entry = this.timers.get(roomId);
    if (entry) {
      clearInterval(entry.intervalId);
      this.timers.delete(roomId);
    }
    this.ui.updateRoomTimer(roomId, null);
  }

  /* ========================================================================
     CONEXIÓN USB / BLUETOOTH
     ======================================================================== */
  async toggleUsb() {
    if (this.hardware.isUsbConnected) {
      await this.hardware.disconnectUsb();
      this.ui.showToast('Arduino USB desconectado.');
      return;
    }
    try {
      await this.hardware.connectUsb();
      this.ui.haptic(this.settings.haptics, [15, 30, 15]);
      this.ui.setBubble('Arduino conectado por USB. Ya controlo las luces físicas.');
    } catch (err) {
      if (err.name !== 'NotFoundError') this.ui.showToast(err.message);
    }
  }

  async toggleBle() {
    if (this.hardware.isBleConnected) {
      this.hardware.disconnectBluetooth();
      this.ui.showToast('Bluetooth desconectado.');
      return;
    }
    try {
      await this.hardware.connectBluetooth();
      this.ui.haptic(this.settings.haptics, [15, 30, 15]);
      this.ui.setBubble('Bluetooth HM-10 conectado. Ya controlo las luces físicas.');
    } catch (err) {
      if (err.name !== 'NotFoundError') this.ui.showToast(err.message);
    }
  }

  /* ========================================================================
     UTILIDADES DE RESPUESTA Y PRUEBAS
     ======================================================================== */
  recordTestAttempt(hit, detail) {
    const enabled = this.ui.$('chkTestMode').checked;
    if (!enabled) return;
    const targetKey = this.ui.$('selTestTarget').value;
    this.metrics.recordVoiceAttempt({
      enabled,
      mode: this.settings.mode,
      targetKey,
      noise: this.ui.$('selTestNoise').value,
      hit
    });
    this.ui.renderTests(this.metrics.getVoiceRows(), this.metrics.getConnectionRows());
    this.ui.appendLog(`Prueba ${hit ? '✓ acierto' : '✗ fallo'} (${this.metrics.keyToLabel(targetKey)}): ${detail}`);
  }

  _pickPhrase(on, roomId) {
    const place = roomId === 'todas' ? 'todas las luces' : ROOMS[roomId].article;
    const list = RESPONSE_TEMPLATES[on ? 'on' : 'off'];
    let idx;
    do {
      idx = Math.floor(Math.random() * list.length);
    } while (idx === this.lastPhraseIdx && list.length > 1);
    this.lastPhraseIdx = idx;
    return list[idx](place);
  }

  _buildReplyText(status, baseText) {
    if (status === 'error') return 'No pude enviar la orden al Arduino. Revisa la conexión.';
    if (status === 'sin-confirmar') return 'Envié la orden, pero el Arduino no confirmó el cambio. Revisa la conexión.';
    if (status === 'pantalla') return `${baseText} (En modo simulación).`;
    return baseText;
  }
}

const app = new LumiApp();
app.init();
