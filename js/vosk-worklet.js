/**
 * Lumi 2.0 Pro Max · AudioWorkletProcessor para captura de audio de Vosk
 * Acumula frames de 128 muestras en bloques de 4096 y los envía por buffer transferible.
 */

class VoskCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunkSize = 4096;
    this._buffer = new Float32Array(this._chunkSize);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const channel = input[0];
    let readIdx = 0;

    while (readIdx < channel.length) {
      const remaining = this._chunkSize - this._offset;
      const toCopy = Math.min(remaining, channel.length - readIdx);
      this._buffer.set(channel.subarray(readIdx, readIdx + toCopy), this._offset);
      this._offset += toCopy;
      readIdx += toCopy;

      if (this._offset >= this._chunkSize) {
        const chunk = this._buffer;
        this.port.postMessage(chunk, [chunk.buffer]);
        this._buffer = new Float32Array(this._chunkSize);
        this._offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('vosk-capture-processor', VoskCaptureProcessor);
