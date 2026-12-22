/**
 * Lumi 2.0 Pro Max · Capa IoT (Web Serial USB + Web Bluetooth HM-10)
 * 100% compatible con arduino/Lumi_Arduino/Lumi_Arduino.ino
 */

import { ROOMS, ROOM_ORDER, CODE_TO_ROOM, HARDWARE } from './config.js';

export class HardwareController {
  constructor({ onRoomState, onConnectionChange, onLog } = {}) {
    this.onRoomState = onRoomState || (() => {});
    this.onConnectionChange = onConnectionChange || (() => {});
    this.onLog = onLog || (() => {});

    // Estado de las 4 habitaciones
    this.roomStates = { sala: false, cocina: false, cuarto: false, bano: false };

    // USB Serial
    this.port = null;
    this.writer = null;
    this.reader = null;
    this.readLoopPromise = null;

    // Bluetooth HM-10
    this.bleDevice = null;
    this.bleChar = null;
    this._onBleDisconnectBound = () => this._handleBleDisconnect();

    // Confirmación real desde Arduino
    this.firmwareConfirms = null; // null = desconocido, true = responde, false = sketch antiguo
    this.confirmTimestamps = {};
    this.rxBuffer = '';
  }

  get supportsSerial() {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  get supportsBluetooth() {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  get isUsbConnected() {
    return Boolean(this.writer);
  }

  get isBleConnected() {
    return Boolean(this.bleChar);
  }

  get isConnected() {
    return this.isUsbConnected || this.isBleConnected;
  }

  get channelName() {
    if (this.isBleConnected) return 'Bluetooth';
    if (this.isUsbConnected) return 'USB';
    return 'Simulación';
  }

  /* ========================================================================
     CONEXIÓN USB (Web Serial · 9600 baud)
     ======================================================================== */
  async connectUsb() {
    if (!this.supportsSerial) {
      throw new Error('Este navegador no soporta Web Serial. Usa Chrome o Edge en escritorio.');
    }
    if (this.isBleConnected) {
      throw new Error('Primero desconecta el Bluetooth antes de conectar por USB.');
    }

    try {
      this.onConnectionChange({ channel: 'usb', state: 'connecting', label: 'Conectando USB…' });
      this.port = await navigator.serial.requestPort();
      await this.port.open({ baudRate: HARDWARE.baudRate });
      this.writer = this.port.writable.getWriter();

      this.onConnectionChange({ channel: 'usb', state: 'connecting', label: 'Reiniciando Arduino…' });
      this.onLog('Puerto USB abierto a 9600 baud. Esperando reinicio del Arduino (2 s)…');
      await sleep(HARDWARE.serialResetDelayMs);

      this.onConnectionChange({ channel: 'usb', state: 'connected', label: 'Arduino USB' });
      this.onLog('Arduino USB listo.');
      this._startSerialRead();
      await this.queryState();
      return true;
    } catch (err) {
      this.onLog('No se pudo conectar por USB: ' + err.message);
      await this._cleanupUsb();
      this.onConnectionChange({ channel: 'none', state: 'disconnected', label: 'Modo Simulación' });
      throw err;
    }
  }

  async disconnectUsb() {
    await this._cleanupUsb();
    this.onConnectionChange({ channel: 'none', state: 'disconnected', label: 'Modo Simulación' });
    this.onLog('Arduino USB desconectado.');
  }

  async _cleanupUsb() {
    try { if (this.reader) await this.reader.cancel(); } catch {}
    try { if (this.readLoopPromise) await this.readLoopPromise; } catch {}
    try { if (this.reader) this.reader.releaseLock(); } catch {}
    try { if (this.writer) this.writer.releaseLock(); } catch {}
    try { if (this.port) await this.port.close(); } catch {}
    this.reader = null;
    this.readLoopPromise = null;
    this.writer = null;
    this.port = null;
    this.firmwareConfirms = null;
    this.rxBuffer = '';
  }

  _startSerialRead() {
    if (!this.port || !this.port.readable || this.reader) return;
    const decoder = new TextDecoder();
    this.reader = this.port.readable.getReader();
    const activeReader = this.reader;

    this.readLoopPromise = (async () => {
      try {
        while (true) {
          const { value, done } = await activeReader.read();
          if (done) break;
          if (value) this._onIncomingText(decoder.decode(value, { stream: true }));
        }
      } catch (err) {
        this.onLog('Lectura serial detenida: ' + err.message);
      }
    })();
  }

  /* ========================================================================
     CONEXIÓN BLUETOOTH HM-10 (Web Bluetooth · 0xFFE0 / 0xFFE1)
     ======================================================================== */
  async connectBluetooth() {
    if (!this.supportsBluetooth) {
      throw new Error('Este navegador no soporta Web Bluetooth. Usa Chrome en Android o escritorio.');
    }
    if (this.isUsbConnected) {
      throw new Error('Primero desconecta el USB antes de conectar por Bluetooth.');
    }

    try {
      this.onConnectionChange({ channel: 'ble', state: 'connecting', label: 'Buscando HM-10…' });
      const filters = [
        { services: [HARDWARE.bleService] },
        ...HARDWARE.bleNamePrefixes.map(namePrefix => ({ namePrefix }))
      ];
      this.bleDevice = await navigator.bluetooth.requestDevice({
        filters,
        optionalServices: [HARDWARE.bleService]
      });
      this.bleDevice.addEventListener('gattserverdisconnected', this._onBleDisconnectBound);

      this.onConnectionChange({ channel: 'ble', state: 'connecting', label: 'Conectando BLE…' });
      const server = await this.bleDevice.gatt.connect();
      const service = await server.getPrimaryService(HARDWARE.bleService);
      this.bleChar = await service.getCharacteristic(HARDWARE.bleCharacteristic);

      try {
        const decoder = new TextDecoder();
        this.bleChar.addEventListener('characteristicvaluechanged', ev => {
          this._onIncomingText(decoder.decode(ev.target.value));
        });
        await this.bleChar.startNotifications();
      } catch (err) {
        this.onLog('No se pudieron activar notificaciones BLE: ' + err.message);
      }

      const devName = this.bleDevice.name || 'HM-10';
      this.onConnectionChange({ channel: 'ble', state: 'connected', label: `BLE · ${devName}` });
      this.onLog(`Bluetooth listo: ${devName}`);
      await this.queryState();
      return true;
    } catch (err) {
      this.onLog('No se pudo conectar por Bluetooth: ' + err.message);
      this._cleanupBle();
      this.onConnectionChange({ channel: 'none', state: 'disconnected', label: 'Modo Simulación' });
      throw err;
    }
  }

  disconnectBluetooth() {
    try {
      if (this.bleDevice?.gatt?.connected) this.bleDevice.gatt.disconnect();
    } catch (err) {
      this.onLog('Error al cerrar Bluetooth: ' + err.message);
    }
    this._cleanupBle();
    this.onConnectionChange({ channel: 'none', state: 'disconnected', label: 'Modo Simulación' });
    this.onLog('Bluetooth desconectado.');
  }

  _handleBleDisconnect() {
    this.onLog('Se perdió la conexión Bluetooth (¿te alejaste o se apagó el Arduino?).');
    this._cleanupBle();
    this.onConnectionChange({ channel: 'none', state: 'disconnected', label: 'Modo Simulación' });
  }

  _cleanupBle() {
    if (this.bleDevice) {
      this.bleDevice.removeEventListener('gattserverdisconnected', this._onBleDisconnectBound);
    }
    this.bleDevice = null;
    this.bleChar = null;
    this.firmwareConfirms = null;
    this.rxBuffer = '';
  }

  /* ========================================================================
     PROTOCOLO SERIAL/BLE (S/s, C/c, Q/q, B/b, 1, 0, ? y respuestas S1/S0...)
     ======================================================================== */
  _onIncomingText(chunk) {
    this.rxBuffer += chunk;
    let idx;
    while ((idx = this.rxBuffer.search(/[\r\n]/)) >= 0) {
      const line = this.rxBuffer.slice(0, idx).trim();
      this.rxBuffer = this.rxBuffer.slice(idx + 1);
      const match = /^([SCQB])([01])$/.exec(line);
      if (!match) {
        if (line) this.onLog('Arduino: ' + line);
        continue;
      }
      const roomId = CODE_TO_ROOM[match[1]];
      const isOn = match[2] === '1';
      this.firmwareConfirms = true;
      this.confirmTimestamps[roomId] = Date.now();
      if (this.roomStates[roomId] !== isOn) {
        this.onLog(`Sincronizado desde Arduino: ${ROOMS[roomId].name} → ${isOn ? 'encendida' : 'apagada'}.`);
      }
      this.roomStates[roomId] = isOn;
      this.onRoomState(roomId, isOn, '');
    }
  }

  async _writeChar(char) {
    const bytes = new TextEncoder().encode(char);
    if (this.bleChar) {
      if (this.bleChar.writeValueWithoutResponse) {
        await this.bleChar.writeValueWithoutResponse(bytes);
      } else {
        await this.bleChar.writeValue(bytes);
      }
    } else if (this.writer) {
      await this.writer.write(bytes);
    } else {
      throw new Error('No hay conexión activa con Arduino.');
    }
  }

  async queryState() {
    if (!this.isConnected) return;
    this.firmwareConfirms = null;
    try {
      await this._writeChar('?');
    } catch (err) {
      this.onLog('Error al consultar estado (?): ' + err.message);
      return;
    }
    setTimeout(() => {
      if (this.firmwareConfirms === null && this.isConnected) {
        this.firmwareConfirms = false;
        this.onLog('⚠ El Arduino no respondió a «?». Puede tener un sketch antiguo sin confirmación.');
      }
    }, HARDWARE.queryTimeoutMs);
  }

  _waitConfirm(roomId, sinceTs, timeoutMs = HARDWARE.confirmTimeoutMs) {
    const targets = roomId === 'todas' ? ROOM_ORDER : [roomId];
    return new Promise(resolve => {
      const deadline = Date.now() + timeoutMs;
      const timer = setInterval(() => {
        if (targets.every(id => (this.confirmTimestamps[id] || 0) >= sinceTs)) {
          clearInterval(timer);
          resolve(true);
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          resolve(false);
        }
      }, 35);
    });
  }

  /**
   * Envía comando de encendido/apagado para una habitación o 'todas'.
   * Retorna { status: 'confirmado' | 'sin-confirmar' | 'enviado' | 'pantalla' | 'error', latencyMs }
   */
  async sendCommand(on, roomId) {
    const targets = roomId === 'todas' ? ROOM_ORDER : [roomId];
    const verb = on ? 'ENCENDER' : 'APAGAR';

    if (!this.isConnected) {
      targets.forEach(id => {
        this.roomStates[id] = on;
        this.onRoomState(id, on, 'simulada');
      });
      this.onLog(`${verb} ${roomId} (Modo Simulación)`);
      return { status: 'pantalla', latencyMs: null, channel: 'Simulación' };
    }

    targets.forEach(id => this.onRoomState(id, on, 'esperando…'));
    const char = roomId === 'todas' ? (on ? '1' : '0') : ROOMS[roomId][on ? 'on' : 'off'];
    const t0 = Date.now();
    const channel = this.channelName;

    try {
      await this._writeChar(char);
      this.onLog(`${verb} ${roomId} → enviado «${char}» (${channel})`);
    } catch (err) {
      this.onLog('Error al enviar comando: ' + err.message);
      targets.forEach(id => this.onRoomState(id, this.roomStates[id], 'error'));
      return { status: 'error', latencyMs: null, channel };
    }

    if (this.firmwareConfirms === false) {
      targets.forEach(id => {
        this.roomStates[id] = on;
        this.onRoomState(id, on, 'sin confirmación');
      });
      return { status: 'enviado', latencyMs: null, channel };
    }

    const confirmed = await this._waitConfirm(roomId, t0);
    if (confirmed) {
      const latencyMs = Date.now() - t0;
      this.onLog(`Confirmado por Arduino: ${roomId} (${latencyMs} ms)`);
      return { status: 'confirmado', latencyMs, channel };
    }

    if (this.firmwareConfirms === null) {
      this.firmwareConfirms = false;
    }
    targets.forEach(id => this.onRoomState(id, on, 'sin confirmar'));
    this.onLog(`⚠ El Arduino no confirmó «${roomId}».`);
    return { status: 'sin-confirmar', latencyMs: null, channel };
  }

  /**
   * Aplica una escena completa (usa comando masivo '1'/'0' si existe, o envía por zona).
   */
  async applyScene(scene) {
    if (scene.bulkCommand === '1') return this.sendCommand(true, 'todas');
    if (scene.bulkCommand === '0') return this.sendCommand(false, 'todas');

    if (!this.isConnected) {
      for (const id of ROOM_ORDER) {
        const next = Boolean(scene.states[id]);
        this.roomStates[id] = next;
        this.onRoomState(id, next, 'simulada');
      }
      this.onLog(`Escena «${scene.name}» aplicada (Modo Simulación)`);
      return { status: 'pantalla', latencyMs: null, channel: 'Simulación' };
    }

    const t0 = Date.now();
    const channel = this.channelName;
    let allConfirmed = true;
    let hadError = false;

    for (const id of ROOM_ORDER) {
      const targetOn = Boolean(scene.states[id]);
      const res = await this.sendCommand(targetOn, id);
      if (res.status === 'error') hadError = true;
      if (res.status !== 'confirmado') allConfirmed = false;
    }

    if (hadError) return { status: 'error', latencyMs: null, channel };
    if (allConfirmed) return { status: 'confirmado', latencyMs: Date.now() - t0, channel };
    return { status: this.firmwareConfirms === false ? 'enviado' : 'sin-confirmar', latencyMs: null, channel };
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
