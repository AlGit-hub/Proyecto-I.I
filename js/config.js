/**
 * Lumi 2.0 Pro Max · Configuración central, protocolo Arduino y persistencia
 */

export const LIBS = {
  vosk: './lib/vosk.js'
};

/**
 * 4 zonas compatibles 100% con arduino/Lumi_Arduino/Lumi_Arduino.ino
 * S/s = lavadero (sala), C/c = cocina, Q/q = cuarto, B/b = baño
 */
export const ROOMS = {
  sala: {
    id: 'sala',
    name: 'Lavadero',
    article: 'el lavadero',
    code: 'S',
    on: 'S',
    off: 's',
    pin: 'D4',
    icon: 'washer'
  },
  cocina: {
    id: 'cocina',
    name: 'Cocina',
    article: 'la cocina',
    code: 'C',
    on: 'C',
    off: 'c',
    pin: 'D5',
    icon: 'kitchen'
  },
  cuarto: {
    id: 'cuarto',
    name: 'Cuarto',
    article: 'el cuarto',
    code: 'Q',
    on: 'Q',
    off: 'q',
    pin: 'D6',
    icon: 'bed'
  },
  bano: {
    id: 'bano',
    name: 'Baño',
    article: 'el baño',
    code: 'B',
    on: 'B',
    off: 'b',
    pin: 'D7',
    icon: 'bath'
  }
};

export const ROOM_ORDER = ['sala', 'cocina', 'cuarto', 'bano'];

export const CODE_TO_ROOM = {
  S: 'sala',
  C: 'cocina',
  Q: 'cuarto',
  B: 'bano'
};

/**
 * Escenas rápidas (por toque y por voz)
 */
export const SCENES = {
  all_on: {
    id: 'all_on',
    name: 'Todo Encendido',
    description: '4 zonas activas',
    icon: 'sun',
    bulkCommand: '1',
    states: { sala: true, cocina: true, cuarto: true, bano: true },
    response: 'Listo, encendí todas las luces de la casa.'
  },
  home: {
    id: 'home',
    name: 'Modo Casa',
    description: 'Cocina y Cuarto',
    icon: 'home',
    states: { sala: false, cocina: true, cuarto: true, bano: false },
    response: 'Modo Casa activado: encendí la cocina y el cuarto.'
  },
  night: {
    id: 'night',
    name: 'Modo Noche',
    description: 'Solo Cuarto',
    icon: 'moon',
    states: { sala: false, cocina: false, cuarto: true, bano: false },
    response: 'Modo Noche activado. Dejé solo el cuarto encendido.'
  },
  all_off: {
    id: 'all_off',
    name: 'Apagar Todo',
    description: 'Descanso total',
    icon: 'power',
    bulkCommand: '0',
    states: { sala: false, cocina: false, cuarto: false, bano: false },
    response: 'Listo, apagué todas las luces. Que descanses.'
  }
};

export const SCENE_ORDER = ['all_on', 'home', 'night', 'all_off'];

/**
 * Tiempos comunes para la gramática cerrada de Vosk (ligera y rápida)
 */
export const VOSK_TIMER_PRESETS = {
  seconds: [5, 10, 15, 30],
  minutes: [1, 2, 5]
};

/**
 * Parámetros de Hardware Arduino (USB Serial + HM-10 BLE)
 */
export const HARDWARE = {
  baudRate: 9600,
  serialResetDelayMs: 2000,
  confirmTimeoutMs: 1500,
  queryTimeoutMs: 1800,
  bleService: 0xFFE0,
  bleCharacteristic: 0xFFE1,
  bleNamePrefixes: ['HM', 'BT05', 'Lumi']
};

export const ENGINE_META = {
  vosk: {
    id: 'vosk',
    label: 'Vosk',
    exampleHtml: 'Prueba: <q>Oye Lumi, enciende la cocina</q>, <q>Oye Lumi, apaga el cuarto en 15 segundos</q> o <q>Oye Lumi, modo noche</q>.'
  },
  web: {
    id: 'web',
    label: 'Navegador',
    exampleHtml: 'Prueba: <q>Lumi, prende la cocina</q>, <q>Oye Lumi, apaga todo en 2 minutos</q>, <q>Lumi, modo casa</q> o <q>Lumi, lumos</q>.'
  }
};

/**
 * Persistencia total en localStorage
 */
const SETTINGS_KEY = 'lumi2_settings';

export const DEFAULT_SETTINGS = {
  mode: 'vosk',
  thresholds: { vosk: 70, web: 60 },
  wakeWord: { vosk: true, web: true },
  useGrammar: true,
  lumiInVocab: false,
  voskModelUrl: './modelo-vosk/modelo-es.tar.gz',
  webLang: 'es-CO',
  speakResponses: true,
  ttsVoiceName: '',
  haptics: true
};

export function loadSettings() {
  const merged = structuredClone(DEFAULT_SETTINGS);
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.mode === 'vosk' || parsed.mode === 'web') merged.mode = parsed.mode;
        if (parsed.thresholds) {
          merged.thresholds.vosk = clampNum(parsed.thresholds.vosk, 30, 95, 70);
          merged.thresholds.web = clampNum(parsed.thresholds.web, 30, 95, 60);
        }
        if (parsed.wakeWord) {
          merged.wakeWord.vosk = Boolean(parsed.wakeWord.vosk);
          merged.wakeWord.web = Boolean(parsed.wakeWord.web);
        }
        if (typeof parsed.useGrammar === 'boolean') merged.useGrammar = parsed.useGrammar;
        if (typeof parsed.lumiInVocab === 'boolean') merged.lumiInVocab = parsed.lumiInVocab;
        if (typeof parsed.voskModelUrl === 'string' && parsed.voskModelUrl.trim()) {
          merged.voskModelUrl = parsed.voskModelUrl.trim();
        }
        if (typeof parsed.webLang === 'string' && parsed.webLang) merged.webLang = parsed.webLang;
        if (typeof parsed.speakResponses === 'boolean') merged.speakResponses = parsed.speakResponses;
        if (typeof parsed.ttsVoiceName === 'string') merged.ttsVoiceName = parsed.ttsVoiceName;
        if (typeof parsed.haptics === 'boolean') merged.haptics = parsed.haptics;
      }
    } else {
      // Migración suave desde Lumi 1.x si existía
      const legacyMode = localStorage.getItem('lumiModo');
      if (legacyMode === 'vosk' || legacyMode === 'web') merged.mode = legacyMode;
      const legacyVoice = localStorage.getItem('lumiVoz');
      if (legacyVoice) merged.ttsVoiceName = legacyVoice;
    }
  } catch {
    // Modo privado o almacenamiento bloqueado
  }
  return merged;
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignorar errores de cuota
  }
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function formatOrderName(on, roomId) {
  const verb = on ? 'Encender ' : 'Apagar ';
  if (roomId === 'todas') return verb + 'todas';
  return verb + (ROOMS[roomId]?.article || roomId);
}
