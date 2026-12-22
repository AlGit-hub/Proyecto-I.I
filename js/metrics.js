/**
 * Lumi 2.0 Pro Max · Historial de órdenes, Modo de Pruebas y exportación CSV
 * Mantiene compatibilidad con localStorage ('lumiPruebas' y 'lumiConexion').
 */

import { ENGINE_META, ROOM_ORDER, formatOrderName } from './config.js';

const STORAGE_VOICE_TESTS = 'lumiPruebas';
const STORAGE_CONN_TESTS = 'lumiConexion';

const NOISE_LABELS = {
  silencio: 'Silencio',
  ruido: 'Con ruido'
};

export const RESULT_LABELS = {
  confirmado: ['Confirmado por Arduino', 'res-ok'],
  'sin-confirmar': ['Sin confirmar', 'res-mal'],
  enviado: ['Enviado (sin confirmación)', 'res-med'],
  pantalla: ['Simulación (pantalla)', 'res-sim'],
  error: ['Error al enviar', 'res-mal']
};

export class MetricsStore {
  constructor() {
    this.history = [];
    this.voiceTests = this._loadJson(STORAGE_VOICE_TESTS, {});
    this.connTests = this._loadJson(STORAGE_CONN_TESTS, {});
  }

  _loadJson(key, fallback) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || 'null');
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  _save() {
    try {
      localStorage.setItem(STORAGE_VOICE_TESTS, JSON.stringify(this.voiceTests));
      localStorage.setItem(STORAGE_CONN_TESTS, JSON.stringify(this.connTests));
    } catch {
      // Ignorar si localStorage no está disponible
    }
  }

  addHistory({ source, label, heard = '', status, latencyMs = null }) {
    this.history.unshift({
      time: new Date().toLocaleTimeString(),
      source,
      label,
      heard,
      status,
      latencyMs
    });
    if (this.history.length > 25) this.history.pop();
    return this.history;
  }

  getTargetOptions() {
    const options = [];
    for (const on of [true, false]) {
      for (const roomId of [...ROOM_ORDER, 'todas']) {
        options.push({
          value: (on ? '1' : '0') + roomId,
          label: formatOrderName(on, roomId)
        });
      }
    }
    return options;
  }

  keyToLabel(key) {
    if (!key) return '—';
    return formatOrderName(key[0] === '1', key.slice(1));
  }

  recordVoiceAttempt({ enabled, mode, targetKey, noise, hit }) {
    if (!enabled) return;
    const k = `${mode}|${targetKey}|${noise}`;
    const entry = this.voiceTests[k] || (this.voiceTests[k] = { n: 0, a: 0 });
    entry.n++;
    if (hit) entry.a++;
    this._save();
  }

  recordHardwareSend({ enabled, channel, source, mode, targetKey, noise, confirmed, latencyMs }) {
    if (!enabled || channel === 'Simulación') return;
    const c = this.connTests[channel] || (this.connTests[channel] = { n: 0, ok: 0, sum: 0, max: 0 });
    c.n++;
    if (confirmed && typeof latencyMs === 'number') {
      c.ok++;
      c.sum += latencyMs;
      c.max = Math.max(c.max, latencyMs);
    }

    if (confirmed && source === 'Voz' && typeof latencyMs === 'number') {
      const k = `${mode}|${targetKey}|${noise}`;
      const entry = this.voiceTests[k] || (this.voiceTests[k] = { n: 0, a: 0 });
      entry.lat = (entry.lat || 0) + latencyMs;
      entry.latN = (entry.latN || 0) + 1;
    }
    this._save();
  }

  getVoiceRows() {
    return Object.keys(this.voiceTests).sort().map(k => {
      const [mode, targetKey, noise] = k.split('|');
      const p = this.voiceTests[k];
      const pct = p.n ? Math.round((100 * p.a) / p.n) : 0;
      const avgLat = p.latN ? Math.round(p.lat / p.latN) : '';
      return {
        mode: ENGINE_META[mode]?.label || mode,
        noise: NOISE_LABELS[noise] || '—',
        order: this.keyToLabel(targetKey),
        attempts: p.n,
        hits: p.a,
        pct,
        avgLat
      };
    });
  }

  getConnectionRows() {
    return Object.keys(this.connTests).sort().map(channel => {
      const c = this.connTests[channel];
      return {
        channel,
        orders: c.n,
        confirmed: c.ok,
        pct: c.n ? Math.round((100 * c.ok) / c.n) : 0,
        avgLat: c.ok ? Math.round(c.sum / c.ok) : '',
        maxLat: c.ok ? c.max : ''
      };
    });
  }

  clearTests() {
    this.voiceTests = {};
    this.connTests = {};
    this._save();
  }

  exportVoiceCsv() {
    const rows = [
      ['modo', 'condicion', 'orden', 'intentos', 'aciertos', 'porcentaje', 'latencia_prom_ms'],
      ...this.getVoiceRows().map(r => [r.mode, r.noise, r.order, r.attempts, r.hits, r.pct, r.avgLat])
    ];
    downloadCsv(rows, 'lumi-pruebas-voz.csv');
  }

  exportConnectionCsv() {
    const rows = [
      ['conexion', 'ordenes', 'confirmadas', 'porcentaje', 'latencia_prom_ms', 'latencia_max_ms'],
      ...this.getConnectionRows().map(r => [r.channel, r.orders, r.confirmed, r.pct, r.avgLat, r.maxLat])
    ];
    downloadCsv(rows, 'lumi-pruebas-conexion.csv');
  }
}

function downloadCsv(rows, filename) {
  const csv = '\ufeff' + rows
    .map(row => row.map(cell => '"' + String(cell ?? '').replace(/"/g, '""') + '"').join(','))
    .join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
