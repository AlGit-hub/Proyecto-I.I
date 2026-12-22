/**
 * Lumi 2.0 Pro Max · Parser de Lenguaje Natural y Gramática Cerrada Vosk
 * Soporta: zonas, escenas rápidas, Harry Potter (Lumos/Nox) y temporizadores por voz.
 */

import { VOSK_TIMER_PRESETS } from './config.js';

export function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\[unk\]/g, ' ')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RE_WAKE = /\b(oye|lumi|lumy|lummy|loomi|luni|lomi|lumis|lumie|lunes|lumen|lu mi|lui mi)\b/;

// Diccionario de números en español para temporizadores por voz
const SPANISH_NUMBERS = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
  seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veinticinco: 25, treinta: 30, cuarenta: 40,
  cincuenta: 50, sesenta: 60, noventa: 90
};

const NUMBER_TO_WORD = {
  1: 'un', 2: 'dos', 5: 'cinco', 10: 'diez', 15: 'quince', 30: 'treinta'
};

/**
 * Extrae una duración en segundos si el texto contiene "... en X segundos/minutos"
 */
function extractTimerSeconds(normalized) {
  // Caso 1: dígitos (ej. "en 15 segundos", "en 2 minutos")
  const digitMatch = /\b(?:en|dentro de)\s+(\d+)\s*(segundo|segundos|seg|minuto|minutos|min)\b/.exec(normalized);
  if (digitMatch) {
    const qty = Number(digitMatch[1]);
    const isMin = digitMatch[2].startsWith('min');
    if (qty > 0 && qty <= 180) return isMin ? qty * 60 : qty;
  }

  // Caso 2: compuesto "cuarenta y cinco segundos" / "treinta y cinco"
  const compoundMatch = /\b(?:en|dentro de)\s+(treinta|cuarenta|cincuenta)\s+y\s+(uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\s*(segundo|segundos|minuto|minutos)\b/.exec(normalized);
  if (compoundMatch) {
    const qty = (SPANISH_NUMBERS[compoundMatch[1]] || 0) + (SPANISH_NUMBERS[compoundMatch[2]] || 0);
    const isMin = compoundMatch[3].startsWith('min');
    if (qty > 0) return isMin ? qty * 60 : qty;
  }

  // Caso 3: número en palabra ("en quince segundos", "en un minuto", "en cinco minutos")
  const wordMatch = /\b(?:en|dentro de)\s+([a-z]+)\s*(segundo|segundos|seg|minuto|minutos|min)\b/.exec(normalized);
  if (wordMatch && SPANISH_NUMBERS[wordMatch[1]]) {
    const qty = SPANISH_NUMBERS[wordMatch[1]];
    const isMin = wordMatch[2].startsWith('min');
    return isMin ? qty * 60 : qty;
  }

  return null;
}

function detectRoom(t) {
  if (/\b(lavadero|lavaderos|lavanderia|ropas)\b/.test(t)) return 'sala';
  if (/\b(cocina)\b/.test(t)) return 'cocina';
  if (/\b(cuarto|habitacion|pieza|dormitorio|alcoba)\b/.test(t)) return 'cuarto';
  if (/\b(bano|banos|aseo|sanitario|wc)\b/.test(t)) return 'bano';
  if (/\b(todo|toda|todas|todos|casa|luces)\b/.test(t)) return 'todas';
  return null;
}

/**
 * Interpreta una transcripción de voz y retorna una acción estructurada:
 * - { type: 'light', on: boolean, roomId: string, delaySec: number | null }
 * - { type: 'scene', sceneId: 'all_on' | 'home' | 'night' | 'all_off' }
 * - { type: 'cancel_timer', roomId: string }
 * - { ignored: true, ambient?: boolean, reason: string }
 */
export function parseVoiceCommand(rawText, { mode = 'vosk', requireWake = true } = {}) {
  const t = normalizeText(rawText);
  if (!t) {
    return { ignored: true, ambient: true, reason: 'No se reconoció ninguna palabra.' };
  }

  if (requireWake && !RE_WAKE.test(t)) {
    return {
      ignored: true,
      ambient: true,
      reason: mode === 'vosk'
        ? 'No empezaste con «Oye Lumi» (o «Oye») al dar la orden.'
        : 'No dijiste «Lumi» ni «Oye» al dar la orden.'
    };
  }

  // 1. Cancelar temporizadores por voz
  if (/\b(cancela|cancelar|deten|detener|quita|quitar|borra)\b/.test(t) && /\b(temporizador|temporizadores|cuenta|tiempo|alarma)\b/.test(t)) {
    const roomId = detectRoom(t) || 'todas';
    return { type: 'cancel_timer', roomId };
  }

  // 2. Comandos especiales estilo Harry Potter
  if (t.includes('lumos')) return { type: 'scene', sceneId: 'all_on' };
  if (/\bnox\b/.test(t)) return { type: 'scene', sceneId: 'all_off' };

  // 3. Escenas rápidas por voz
  if (/\b(modo noche|escena noche|buenas noches)\b/.test(t)) {
    return { type: 'scene', sceneId: 'night' };
  }
  if (/\b(modo casa|escena casa|estoy en casa|llegue a casa)\b/.test(t)) {
    return { type: 'scene', sceneId: 'home' };
  }
  if (/\b(todo encendido|enciende todo|prende todo)\b/.test(t) && !extractTimerSeconds(t)) {
    return { type: 'scene', sceneId: 'all_on' };
  }
  if (/\b(apagar todo|apaga todo|todo apagado)\b/.test(t) && !extractTimerSeconds(t)) {
    return { type: 'scene', sceneId: 'all_off' };
  }

  // 4. Intención de encender / apagar + posible temporizador
  let on = null;
  if (/\b(enciende|encender|enciendeme|encienda|enciendan|prende|prender|prendeme|prenda|activa|activar|ilumina|iluminar|abre|pon|poner|dale)\b/.test(t)) {
    on = true;
  } else if (/\b(apaga|apagar|apagame|apague|apaguen|desactiva|desactivar|cierra|oscurece|quita)\b/.test(t)) {
    on = false;
  }

  if (on === null) {
    return { ignored: true, reason: 'No identifiqué si querías encender, apagar o activar una escena.' };
  }

  const roomId = detectRoom(t);
  if (!roomId) {
    return { ignored: true, reason: 'No mencionaste qué lugar (lavadero, cocina, cuarto, baño o todo).' };
  }

  const delaySec = extractTimerSeconds(t);
  return { type: 'light', on, roomId, delaySec };
}

/**
 * Construye la gramática cerrada de Vosk (ligera y rápida).
 * Incluye: órdenes de zonas, escenas rápidas y solo tiempos comunes para temporizadores:
 * 5, 10, 15, 30 segundos y 1, 2, 5 minutos.
 */
export function buildVoskGrammar({ requireWake = true, lumiInVocab = false } = {}) {
  const prefixes = requireWake
    ? ['oye ', 'oye lumi ']
    : ['', 'oye ', 'oye lumi '];
  if (lumiInVocab) prefixes.push('lumi ');

  const verbs = ['enciende', 'prende', 'apaga'];
  const places = [
    'el lavadero', 'la cocina', 'el cuarto', 'el baño', 'todo', 'todas las luces',
    'la luz del lavadero', 'la luz de la cocina', 'la luz del cuarto', 'la luz del baño'
  ];

  // Lugares cortos para combinaciones con temporizador (mantiene la gramática compacta)
  const timerPlaces = ['el lavadero', 'la cocina', 'el cuarto', 'el baño', 'todo'];
  const timerVerbs = ['enciende', 'apaga'];
  const timerSuffixes = [
    ...VOSK_TIMER_PRESETS.seconds.map(s => `en ${NUMBER_TO_WORD[s] || s} segundos`),
    ...VOSK_TIMER_PRESETS.minutes.map(m => m === 1 ? 'en un minuto' : `en ${NUMBER_TO_WORD[m] || m} minutos`)
  ];

  const scenes = [
    'modo noche',
    'modo casa',
    'todo encendido',
    'apagar todo',
    'cancela el temporizador'
  ];

  const phraseSet = new Set();

  // 1. Órdenes inmediatas
  for (const p of prefixes) {
    for (const v of verbs) {
      for (const l of places) {
        phraseSet.add((p + v + ' ' + l).trim());
      }
    }
    // 2. Escenas rápidas
    for (const sc of scenes) {
      phraseSet.add((p + sc).trim());
    }
    // 3. Temporizadores con tiempos comunes
    for (const v of timerVerbs) {
      for (const l of timerPlaces) {
        for (const ts of timerSuffixes) {
          phraseSet.add((p + v + ' ' + l + ' ' + ts).trim());
        }
      }
    }
  }

  return {
    phraseSet,
    normalizedSet: new Set([...phraseSet].map(normalizeText)),
    grammarJson: JSON.stringify([...phraseSet, '[unk]'])
  };
}

export function formatDuration(seconds) {
  if (seconds >= 60 && seconds % 60 === 0) {
    const mins = seconds / 60;
    return mins === 1 ? '1 minuto' : `${mins} minutos`;
  }
  if (seconds >= 60) {
    const mins = Math.floor(seconds / 60);
    const rem = seconds % 60;
    return `${mins} min ${rem} s`;
  }
  return seconds === 1 ? '1 segundo' : `${seconds} segundos`;
}
