// PCM capture for live dictation. The AudioWorklet runs in its own global scope and cannot
// import, and a function's toString() does not survive bundling (minifier renames, injected
// helpers), so the processor is a fixed plain-JS string with no free identifiers besides the
// worklet globals. The unit test evaluates exactly this string in a stand-in worklet scope.

export const PCM_CAPTURE_PROCESSOR_NAME = "kumiko-pcm-capture";
/** 100 ms at 24 kHz; the chunk size hardcoded in the source below. */
export const PCM_CHUNK_SAMPLES = 2_400;

export const PCM_CAPTURE_WORKLET_SOURCE = `
// Linear-interpolation resampling of one block. position indexes the virtual sequence
// [lastSample, ...block]; ratio = input rate / output rate.
function resampleChunk(input, ratio, state) {
  if (input.length === 0) return { output: new Float32Array(0), state: state };
  var output = [];
  var position = state.position;
  while (Math.floor(position) < input.length) {
    var index = Math.floor(position);
    var fraction = position - index;
    var from = index === 0 ? state.lastSample : input[index - 1];
    var to = input[index];
    output.push(from + (to - from) * fraction);
    position += ratio;
  }
  return {
    output: Float32Array.from(output),
    state: { position: position - input.length, lastSample: input[input.length - 1] },
  };
}

// Float -1..1 to signed 16 bit, clamped.
function floatsToPcm16(input) {
  var output = new Int16Array(input.length);
  for (var index = 0; index < input.length; index++) {
    var clamped = Math.max(-1, Math.min(1, input[index]));
    output[index] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return output;
}

var CHUNK_SAMPLES = 2400;

class PcmCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ratio = sampleRate / options.processorOptions.targetRate;
    this.state = { position: 1, lastSample: 0 };
    this.pending = new Int16Array(CHUNK_SAMPLES);
    this.filled = 0;
    // "flush" hands over the partial chunk, then null tells the page nothing more is coming.
    this.port.onmessage = () => {
      if (this.filled > 0) {
        var rest = this.pending.slice(0, this.filled);
        this.port.postMessage(rest.buffer, [rest.buffer]);
        this.filled = 0;
      }
      this.port.postMessage(null);
    };
  }

  process(inputs) {
    var channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    var frames = channels[0].length;
    var mono = new Float32Array(frames);
    for (var c = 0; c < channels.length; c++) {
      for (var i = 0; i < frames; i++) mono[i] += channels[c][i] / channels.length;
    }
    var resampled = resampleChunk(mono, this.ratio, this.state);
    this.state = resampled.state;
    var pcm = floatsToPcm16(resampled.output);
    var offset = 0;
    while (offset < pcm.length) {
      var count = Math.min(CHUNK_SAMPLES - this.filled, pcm.length - offset);
      this.pending.set(pcm.subarray(offset, offset + count), this.filled);
      this.filled += count;
      offset += count;
      if (this.filled === CHUNK_SAMPLES) {
        var full = this.pending;
        this.port.postMessage(full.buffer, [full.buffer]);
        this.pending = new Int16Array(CHUNK_SAMPLES);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor("kumiko-pcm-capture", PcmCapture);
`;
