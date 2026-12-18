/**
 * Generates 8 genuine musical curated MP3 tracks (2 per room) using stereo DSP synthesis
 * and encodes them via FFmpeg into ./public/audio/ for real HTTP audio streaming & sync.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SAMPLE_RATE = 44100;
const OUT_DIR = path.resolve(__dirname, '..', 'public', 'audio');

function writeWavStereo(filePath, left, right) {
  const numSamples = left.length;
  const dataSize = numSamples * 4;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // stereo
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const l = Math.max(-0.98, Math.min(0.98, left[i]));
    const r = Math.max(-0.98, Math.min(0.98, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), offset);
    buf.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }

  fs.writeFileSync(filePath, buf);
}

// Deterministic noise helper for crisp percussion without Math.random instability
function prng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

function addFadeEdges(left, right) {
  const fadeSamples = Math.min(2200, Math.floor(left.length * 0.02));
  for (let i = 0; i < fadeSamples; i += 1) {
    const g = i / fadeSamples;
    left[i] *= g;
    right[i] *= g;
    const endIdx = left.length - 1 - i;
    left[endIdx] *= g;
    right[endIdx] *= g;
  }
}

function synthesizeTrack(spec) {
  const stepDur = 60 / spec.bpm / 4; // 16th-note seconds
  const totalSteps = spec.bars * 16;
  const durationSec = totalSteps * stepDur;
  const totalSamples = Math.floor(durationSec * SAMPLE_RATE);

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const rand = prng(spec.seed);

  for (let step = 0; step < totalSteps; step += 1) {
    const startSample = Math.floor(step * stepDur * SAMPLE_RATE);
    const barStep = step % 16;
    const barIdx = Math.floor(step / 16);

    // 1. Kick drum
    if (spec.kickSteps.includes(barStep)) {
      const len = Math.floor(0.24 * SAMPLE_RATE);
      let phase = 0;
      for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
        const t = i / SAMPLE_RATE;
        const freq = 38 + spec.kickTop * Math.exp(-t * 26);
        phase += (2 * Math.PI * freq) / SAMPLE_RATE;
        const env = Math.exp(-t * 14) * spec.kickGain;
        const s = Math.sin(phase) * env;
        left[startSample + i] += s;
        right[startSample + i] += s;
      }
    }

    // 2. Hi-hat / shaker
    if (spec.hatSteps.includes(barStep)) {
      const len = Math.floor(spec.hatLen * SAMPLE_RATE);
      let prev = 0;
      for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
        const t = i / SAMPLE_RATE;
        const white = rand();
        const hp = white - prev * 0.85;
        prev = white;
        const env = Math.exp(-t * (1 / (spec.hatLen * 0.28))) * spec.hatGain;
        const pan = (barStep % 4 === 2 ? 0.15 : -0.15);
        left[startSample + i] += hp * env * (1 - pan);
        right[startSample + i] += hp * env * (1 + pan);
      }
    }

    // 3. Bassline pluck
    if (spec.bassPattern && spec.bassPattern[barStep] !== null) {
      const noteFreq = spec.bassPattern[barStep];
      const len = Math.floor(stepDur * 1.35 * SAMPLE_RATE);
      let lp = 0;
      for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
        const t = i / SAMPLE_RATE;
        const saw = 2 * ((noteFreq * t) % 1) - 1;
        const sub = Math.sin(2 * Math.PI * noteFreq * t);
        const raw = saw * 0.48 + sub * 0.52;
        const alpha = Math.max(0.04, 0.35 * Math.exp(-t * 8));
        lp += alpha * (raw - lp);
        const env = Math.min(1, t / 0.008) * Math.exp(-t * 6.5) * spec.bassGain;
        left[startSample + i] += lp * env;
        right[startSample + i] += lp * env;
      }
    }

    // 4. Harmonic chords / pads / shimmer bells
    if (spec.chordBars && barStep === 0) {
      const chord = spec.chordBars[barIdx % spec.chordBars.length];
      const len = Math.floor(stepDur * 15.8 * SAMPLE_RATE);
      chord.forEach((freq, idx) => {
        const pan = ((idx % 2 === 0 ? -1 : 1) * 0.25);
        for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
          const t = i / SAMPLE_RATE;
          const attack = Math.min(1, t / spec.padAttack);
          const release = Math.min(1, (len - i) / (SAMPLE_RATE * 0.25));
          const env = attack * release * spec.padGain;
          const wave =
            Math.sin(2 * Math.PI * freq * t) * 0.7 +
            Math.sin(2 * Math.PI * (freq * 1.003) * t) * 0.3;
          left[startSample + i] += wave * env * (1 - pan);
          right[startSample + i] += wave * env * (1 + pan);
        }
      });
    }

    // 5. Melodic lead / bell arp
    if (spec.arpSteps && spec.arpSteps.includes(barStep)) {
      const notes = spec.arpNotes;
      const freq = notes[(step + barIdx) % notes.length];
      const len = Math.floor(spec.arpLen * SAMPLE_RATE);
      const pan = Math.sin(step * 0.7) * 0.35;
      for (let i = 0; i < len && startSample + i < totalSamples; i += 1) {
        const t = i / SAMPLE_RATE;
        const env = Math.min(1, t / 0.01) * Math.exp(-t * (4 / spec.arpLen)) * spec.arpGain;
        const tone = Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(4 * Math.PI * freq * t);
        left[startSample + i] += tone * env * (1 - pan);
        right[startSample + i] += tone * env * (1 + pan);
      }
    }
  }

  addFadeEdges(left, right);
  return { left, right, durationSec: Number(durationSec.toFixed(2)) };
}

const TRACK_SPECS = [
  {
    filename: 'techno-1.mp3',
    bpm: 128,
    bars: 16,
    seed: 101,
    kickSteps: [0, 4, 8, 12],
    kickTop: 110,
    kickGain: 0.56,
    hatSteps: [2, 6, 10, 14, 15],
    hatLen: 0.08,
    hatGain: 0.14,
    bassPattern: [55, null, 55, 65.41, null, 55, 73.42, null, 55, null, 55, 82.41, null, 65.41, 55, null],
    bassGain: 0.36,
    chordBars: [[220, 261.63, 329.63], [196, 246.94, 293.66]],
    padAttack: 0.6,
    padGain: 0.08,
    arpSteps: [0, 6, 12],
    arpNotes: [440, 523.25, 659.25, 587.33],
    arpLen: 0.28,
    arpGain: 0.11,
  },
  {
    filename: 'techno-2.mp3',
    bpm: 128,
    bars: 16,
    seed: 102,
    kickSteps: [0, 4, 8, 12],
    kickTop: 100,
    kickGain: 0.54,
    hatSteps: [2, 6, 10, 14],
    hatLen: 0.06,
    hatGain: 0.15,
    bassPattern: [49, 49, null, 65.41, 49, null, 73.42, null, 49, 49, null, 55, 49, null, 65.41, 73.42],
    bassGain: 0.38,
    chordBars: [[196, 293.66, 392], [174.61, 261.63, 349.23]],
    padAttack: 0.5,
    padGain: 0.085,
    arpSteps: [3, 9, 14],
    arpNotes: [392, 493.88, 587.33, 659.25],
    arpLen: 0.32,
    arpGain: 0.1,
  },
  {
    filename: 'lofi-1.mp3',
    bpm: 84,
    bars: 12,
    seed: 201,
    kickSteps: [0, 7, 10],
    kickTop: 78,
    kickGain: 0.42,
    hatSteps: [0, 2, 4, 6, 8, 10, 12, 14],
    hatLen: 0.05,
    hatGain: 0.055,
    bassPattern: [65.41, null, null, null, null, null, 73.42, null, 87.31, null, null, null, null, null, 77.78, null],
    bassGain: 0.26,
    chordBars: [
      [130.81, 155.56, 196.0, 233.08],
      [174.61, 207.65, 261.63, 311.13],
      [155.56, 196.0, 233.08, 293.66],
    ],
    padAttack: 0.12,
    padGain: 0.13,
    arpSteps: [4, 12],
    arpNotes: [392, 466.16, 523.25, 311.13],
    arpLen: 0.55,
    arpGain: 0.08,
  },
  {
    filename: 'lofi-2.mp3',
    bpm: 84,
    bars: 12,
    seed: 202,
    kickSteps: [0, 6, 10],
    kickTop: 72,
    kickGain: 0.4,
    hatSteps: [0, 2, 4, 6, 8, 10, 12, 14],
    hatLen: 0.045,
    hatGain: 0.05,
    bassPattern: [73.42, null, null, null, null, null, 82.41, null, 98.0, null, null, null, null, null, 87.31, null],
    bassGain: 0.25,
    chordBars: [
      [146.83, 174.61, 220.0, 261.63],
      [196.0, 233.08, 293.66, 349.23],
    ],
    padAttack: 0.15,
    padGain: 0.13,
    arpSteps: [2, 10],
    arpNotes: [440, 523.25, 587.33, 349.23],
    arpLen: 0.6,
    arpGain: 0.08,
  },
  {
    filename: 'disco-1.mp3',
    bpm: 116,
    bars: 16,
    seed: 301,
    kickSteps: [0, 4, 8, 12],
    kickTop: 98,
    kickGain: 0.5,
    hatSteps: [2, 6, 10, 14],
    hatLen: 0.09,
    hatGain: 0.12,
    bassPattern: [82.41, null, 164.81, null, 82.41, null, 164.81, 98, 110, null, 220, null, 123.47, null, 246.94, 98],
    bassGain: 0.34,
    chordBars: [
      [164.81, 196.0, 246.94, 293.66],
      [220.0, 261.63, 329.63, 392.0],
    ],
    padAttack: 0.06,
    padGain: 0.1,
    arpSteps: [2, 6, 10, 14],
    arpNotes: [329.63, 392.0, 493.88, 587.33],
    arpLen: 0.22,
    arpGain: 0.12,
  },
  {
    filename: 'disco-2.mp3',
    bpm: 116,
    bars: 16,
    seed: 302,
    kickSteps: [0, 4, 8, 12],
    kickTop: 95,
    kickGain: 0.48,
    hatSteps: [2, 6, 10, 14],
    hatLen: 0.08,
    hatGain: 0.11,
    bassPattern: [73.42, null, 146.83, null, 87.31, null, 174.61, null, 98, null, 196, null, 110, null, 220, 98],
    bassGain: 0.34,
    chordBars: [
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 392.0],
    ],
    padAttack: 0.05,
    padGain: 0.1,
    arpSteps: [0, 4, 8, 12],
    arpNotes: [349.23, 440.0, 523.25, 659.25],
    arpLen: 0.25,
    arpGain: 0.11,
  },
  {
    filename: 'ambient-1.mp3',
    bpm: 96,
    bars: 16,
    seed: 401,
    kickSteps: [],
    kickTop: 60,
    kickGain: 0,
    hatSteps: [],
    hatLen: 0.04,
    hatGain: 0,
    bassPattern: [73.42, null, null, null, null, null, null, null, 82.41, null, null, null, null, null, null, null],
    bassGain: 0.16,
    chordBars: [
      [146.83, 220.0, 293.66, 329.63],
      [164.81, 246.94, 329.63, 392.0],
      [130.81, 196.0, 261.63, 329.63],
    ],
    padAttack: 0.9,
    padGain: 0.14,
    arpSteps: [0, 5, 11],
    arpNotes: [440.0, 587.33, 659.25, 880.0],
    arpLen: 0.9,
    arpGain: 0.08,
  },
  {
    filename: 'ambient-2.mp3',
    bpm: 96,
    bars: 16,
    seed: 402,
    kickSteps: [],
    kickTop: 60,
    kickGain: 0,
    hatSteps: [],
    hatLen: 0.04,
    hatGain: 0,
    bassPattern: [65.41, null, null, null, null, null, null, null, 73.42, null, null, null, null, null, null, null],
    bassGain: 0.15,
    chordBars: [
      [130.81, 196.0, 261.63, 392.0],
      [146.83, 220.0, 293.66, 440.0],
    ],
    padAttack: 1.0,
    padGain: 0.14,
    arpSteps: [2, 8, 13],
    arpNotes: [392.0, 523.25, 659.25, 783.99],
    arpLen: 0.95,
    arpGain: 0.08,
  },
];

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const manifest = [];

  for (const spec of TRACK_SPECS) {
    const wavPath = path.join(OUT_DIR, spec.filename.replace('.mp3', '.wav'));
    const mp3Path = path.join(OUT_DIR, spec.filename);

    const { left, right, durationSec } = synthesizeTrack(spec);
    writeWavStereo(wavPath, left, right);

    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', '192k', mp3Path]);
    fs.unlinkSync(wavPath);

    manifest.push({ filename: spec.filename, durationSec, bpm: spec.bpm });
    console.log(`Generated ${spec.filename} (${durationSec}s)`);
  }

  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

main();
