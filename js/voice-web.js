/**
 * Lumi 2.0 Pro Max · Motor de Voz Online (Web Speech API)
 * Incluye reactividad del orbe con AnalyserNode en escritorio y manejo limpio de red.
 */

const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;

export class WebVoiceEngine {
  constructor({ isDeaf, onPartial, onResult, onStarted, onError, onNetworkLost, onAnalyserReady, onLog } = {}) {
    this.isDeaf = isDeaf || (() => false);
    this.onPartial = onPartial || (() => {});
    this.onResult = onResult || (() => {});
    this.onStarted = onStarted || (() => {});
    this.onError = onError || (() => {});
    this.onNetworkLost = onNetworkLost || (() => {});
    this.onAnalyserReady = onAnalyserReady || (() => {});
    this.onLog = onLog || (() => {});

    this.recognition = null;
    this.active = false;

    // Audio reactivo opcional en escritorio (en Android se evita por exclusividad del mic)
    this.audioCtx = null;
    this.stream = null;
    this.analyser = null;
  }

  get isSupported() {
    return Boolean(SpeechRecognitionCtor);
  }

  async start({ lang = 'es-CO' } = {}) {
    if (!this.isSupported) {
      throw new Error('Tu navegador no soporta Web Speech API. Usa Google Chrome o Microsoft Edge.');
    }

    if (!this.recognition) {
      this.recognition = new SpeechRecognitionCtor();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;

      this.recognition.onstart = () => {
        if (this.active) this.onStarted();
      };

      this.recognition.onresult = ev => {
        if (this.isDeaf()) return;
        const res = ev.results[ev.results.length - 1];
        const text = res[0]?.transcript?.trim() || '';
        const conf = res[0]?.confidence > 0 ? res[0].confidence : 0.92;
        if (!res.isFinal) {
          this.onPartial(text, conf);
        } else {
          this.onResult(text, conf);
        }
      };

      this.recognition.onerror = ev => {
        if (ev.error === 'no-speech') return;
        this.onLog('Web Speech aviso: ' + ev.error);
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this.active = false;
          this.onError('Necesito permiso para usar el micrófono. Actívalo en la barra de direcciones.');
        } else if (ev.error === 'network') {
          this.onNetworkLost();
        }
      };

      this.recognition.onend = () => {
        if (this.active) {
          try { this.recognition.start(); } catch {}
        }
      };
    }

    this.active = true;
    this.recognition.lang = lang;
    this.recognition.start();

    // Intentar abrir AnalyserNode ligero solo en escritorio para animar el orbe con la voz real
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (!isMobile && navigator.mediaDevices?.getUserMedia) {
      this._startDesktopAnalyser().catch(() => {});
    }
  }

  async _startDesktopAnalyser() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    const src = this.audioCtx.createMediaStreamSource(this.stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.78;
    src.connect(this.analyser);
    this.onAnalyserReady(this.analyser);
  }

  async stop() {
    this.active = false;
    this.onAnalyserReady(null);
    try { this.recognition?.stop(); } catch {}
    try { this.stream?.getTracks().forEach(t => t.stop()); } catch {}
    try { if (this.audioCtx) await this.audioCtx.close(); } catch {}
    this.stream = null;
    this.audioCtx = null;
    this.analyser = null;
  }
}
