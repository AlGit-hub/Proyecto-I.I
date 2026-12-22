/**
 * Lumi 2.0 Pro Max · Motor de Voz Offline (Vosk + AudioWorklet + AnalyserNode)
 * Incluye fallback automático a ScriptProcessorNode si AudioWorklet no está disponible.
 */

import { LIBS } from './config.js';
import { buildVoskGrammar, normalizeText } from './parser.js';

let scriptLoadedPromise = null;

function loadScriptOnce(src) {
  if (typeof window.Vosk !== 'undefined') return Promise.resolve();
  if (scriptLoadedPromise) return scriptLoadedPromise;

  scriptLoadedPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptLoadedPromise = null;
      reject(new Error(`No se pudo cargar ${src}`));
    };
    document.head.appendChild(s);
  });
  return scriptLoadedPromise;
}

export class VoskVoiceEngine {
  constructor({ isDeaf, onPartial, onResult, onProgress, onAnalyserReady, onLog } = {}) {
    this.isDeaf = isDeaf || (() => false);
    this.onPartial = onPartial || (() => {});
    this.onResult = onResult || (() => {});
    this.onProgress = onProgress || (() => {});
    this.onAnalyserReady = onAnalyserReady || (() => {});
    this.onLog = onLog || (() => {});

    this.model = null;
    this.loadedModelUrl = '';
    this.recognizer = null;
    this.audioCtx = null;
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.captureNode = null;
    this.silentGain = null;
    this._resumeHandler = null;

    this._grammarData = null;
    this._lastPartial = '';
    this._partialCount = 0;
  }

  async ensureModel(modelUrl) {
    const resolvedUrl = new URL(modelUrl.trim(), window.location.href).href;
    if (this.model && this.loadedModelUrl === resolvedUrl) return;

    // Si cambió la ruta del modelo, liberar el anterior
    if (this.model) {
      try { this.model.worker?.terminate(); } catch {}
      this.model = null;
    }

    await loadScriptOnce(LIBS.vosk);
    if (typeof window.Vosk === 'undefined') {
      throw new Error('La librería de Vosk no se cargó correctamente.');
    }

    this.onLog('Cargando modelo Vosk desde ' + resolvedUrl);
    const t0 = Date.now();
    const tick = setInterval(() => {
      const secs = Math.round((Date.now() - t0) / 1000);
      this.onProgress(`Cargando modelo offline… ${secs} s (la primera vez tarda; luego queda en caché).`);
    }, 1000);

    const killWorker = m => { try { m.worker?.terminate(); } catch {} };

    try {
      this.model = await new Promise((resolve, reject) => {
        const m = new window.Vosk.Model(resolvedUrl, -1);
        const timeout = setTimeout(() => {
          killWorker(m);
          reject(new Error('El modelo tardó más de 3 minutos en cargar.'));
        }, 180000);

        m.on('load', msg => {
          clearTimeout(timeout);
          if (msg.result) resolve(m);
          else {
            killWorker(m);
            reject(new Error('El modelo de Vosk no se pudo cargar.'));
          }
        });
        m.on('error', msg => {
          clearTimeout(timeout);
          killWorker(m);
          reject(new Error(msg.error || 'Error desconocido al cargar el modelo.'));
        });
      });

      this.loadedModelUrl = resolvedUrl;
      this.onLog(`Modelo Vosk listo (${Math.round((Date.now() - t0) / 1000)} s).`);
    } catch (err) {
      const txt = String(err.message || err);
      if (/404|HTTP error|Failed to fetch|NetworkError/i.test(txt)) {
        throw new Error(`No encontré el modelo Vosk en «${modelUrl}». Verifica la carpeta modelo-vosk y usa un servidor local.`);
      }
      throw err;
    } finally {
      clearInterval(tick);
    }
  }

  async start({ modelUrl, useGrammar, requireWake, lumiInVocab }) {
    await this.ensureModel(modelUrl);

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Este navegador no permite abrir el micrófono aquí. Usa Chrome o Edge en localhost o HTTPS.');
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
      });
    } catch (err) {
      throw new Error(
        err.name === 'NotAllowedError'
          ? 'Necesito permiso para usar el micrófono. Actívalo en la barra de direcciones.'
          : 'No pude abrir el micrófono: ' + err.message
      );
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    await this.audioCtx.resume();

    // Preparar gramática ligera si está activada
    this._grammarData = buildVoskGrammar({ requireWake, lumiInVocab });
    const grammarJson = useGrammar ? this._grammarData.grammarJson : undefined;

    this.recognizer = new this.model.KaldiRecognizer(this.audioCtx.sampleRate, grammarJson);
    this.recognizer.setWords(true);
    this.recognizer.on('result', msg => this._handleResult(msg.result));
    this.recognizer.on('partialresult', msg => this._handlePartial(msg.result?.partial || '', useGrammar));
    this.recognizer.on('error', msg => this.onLog('Vosk: ' + msg.error));

    // Cadena de audio: MediaStream -> AnalyserNode (para Orbe Vivo) -> CaptureNode -> SilentGain -> Destination
    this.source = this.audioCtx.createMediaStreamSource(this.stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.78;
    this.source.connect(this.analyser);
    this.onAnalyserReady(this.analyser);

    // Ganancia en 0 para evitar feedback de audio hacia los parlantes
    this.silentGain = this.audioCtx.createGain();
    this.silentGain.gain.value = 0;
    this.silentGain.connect(this.audioCtx.destination);

    // Reanudar AudioContext al tocar pantalla (importante en móviles)
    this._resumeHandler = () => {
      if (this.audioCtx && this.audioCtx.state !== 'running') {
        this.audioCtx.resume().catch(() => {});
      }
    };
    document.addEventListener('pointerdown', this._resumeHandler);

    const silenceBuffer = this.audioCtx.createBuffer(1, 4096, this.audioCtx.sampleRate);
    const workBuffer = this.audioCtx.createBuffer(1, 4096, this.audioCtx.sampleRate);

    const feedFloatChunk = chunk => {
      if (!this.recognizer) return;
      try {
        if (this.isDeaf()) {
          this.recognizer.acceptWaveform(silenceBuffer);
          return;
        }
        if (typeof this.recognizer.acceptWaveformFloat === 'function') {
          this.recognizer.acceptWaveformFloat(chunk, this.audioCtx.sampleRate);
        } else {
          workBuffer.copyToChannel(chunk, 0);
          this.recognizer.acceptWaveform(workBuffer);
        }
      } catch {
        // Ignorar bloque descartado durante cierre
      }
    };

    let captureMode = 'AudioWorklet';
    if (this.audioCtx.audioWorklet) {
      try {
        await this.audioCtx.audioWorklet.addModule('./js/vosk-worklet.js');
        const workletNode = new AudioWorkletNode(this.audioCtx, 'vosk-capture-processor');
        workletNode.port.onmessage = ev => {
          if (ev.data instanceof Float32Array) feedFloatChunk(ev.data);
        };
        this.analyser.connect(workletNode);
        workletNode.connect(this.silentGain);
        this.captureNode = workletNode;
      } catch (err) {
        this.onLog('AudioWorklet no disponible (' + err.message + '), usando ScriptProcessor de respaldo.');
        captureMode = 'ScriptProcessor (fallback)';
        this._setupScriptProcessorFallback(silenceBuffer);
      }
    } else {
      captureMode = 'ScriptProcessor (fallback)';
      this._setupScriptProcessorFallback(silenceBuffer);
    }

    this.onLog(
      `Vosk escuchando (${captureMode}) a ${this.audioCtx.sampleRate} Hz` +
      (useGrammar ? ` · gramática de ${this._grammarData.phraseSet.size} frases.` : ' · modo libre.')
    );
  }

  _setupScriptProcessorFallback(silenceBuffer) {
    const node = this.audioCtx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = ev => {
      if (!this.recognizer) return;
      try {
        this.recognizer.acceptWaveform(this.isDeaf() ? silenceBuffer : ev.inputBuffer);
      } catch {}
    };
    this.analyser.connect(node);
    node.connect(this.silentGain);
    this.captureNode = node;
  }

  _handlePartial(partial, useGrammar) {
    if (this.isDeaf() || !partial) return;
    if (partial === this._lastPartial) this._partialCount++;
    else {
      this._lastPartial = partial;
      this._partialCount = 1;
    }

    const isStableMatch =
      useGrammar &&
      this._partialCount >= 2 &&
      this._grammarData?.normalizedSet?.has(normalizeText(partial));

    this.onPartial(partial, isStableMatch);
  }

  _handleResult(result) {
    this._lastPartial = '';
    this._partialCount = 0;
    if (this.isDeaf() || !result) return;

    const text = (result.text || '').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) {
      this.onResult('', 0);
      return;
    }

    const words = Array.isArray(result.result) ? result.result : [];
    const conf = words.length
      ? words.reduce((sum, w) => sum + (w.conf || 0), 0) / words.length
      : 0.9;

    this.onResult(text, conf);
  }

  async stop() {
    this.onAnalyserReady(null);
    if (this._resumeHandler) {
      document.removeEventListener('pointerdown', this._resumeHandler);
      this._resumeHandler = null;
    }
    try {
      if (this.captureNode) {
        if (this.captureNode.port) this.captureNode.port.onmessage = null;
        if ('onaudioprocess' in this.captureNode) this.captureNode.onaudioprocess = null;
        this.captureNode.disconnect();
      }
    } catch {}
    try { this.analyser?.disconnect(); } catch {}
    try { this.source?.disconnect(); } catch {}
    try { this.silentGain?.disconnect(); } catch {}
    try { this.stream?.getTracks().forEach(t => t.stop()); } catch {}
    try { this.recognizer?.remove(); } catch {}
    try { if (this.audioCtx) await this.audioCtx.close(); } catch {}

    this.captureNode = null;
    this.analyser = null;
    this.source = null;
    this.silentGain = null;
    this.stream = null;
    this.recognizer = null;
    this.audioCtx = null;
    this._lastPartial = '';
    this._partialCount = 0;
  }
}
