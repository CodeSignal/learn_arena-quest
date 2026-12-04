// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SFX_DIR = path.resolve(__dirname, '../apps/game/public/sfx');
const MUSIC_DIR = path.resolve(__dirname, '../apps/game/public/music');

fs.mkdirSync(SFX_DIR, { recursive: true });
fs.mkdirSync(MUSIC_DIR, { recursive: true });

const SAMPLE_RATE = 16000;

/**
 * Encodes 16-bit mono PCM samples into a WAV Buffer.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @returns {Buffer}
 */
function encodeWav(samples, sampleRate = SAMPLE_RATE) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = samples.length * (bitsPerSample / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    const val = s < 0 ? s * 0x8000 : s * 0x7fff;
    buffer.writeInt16LE(Math.floor(val), 44 + i * 2);
  }
  return buffer;
}

// Waveform helpers
function sine(freq, t) {
  return Math.sin(2 * Math.PI * freq * t);
}

function pulse(freq, t, duty = 0.5) {
  return (t * freq) % 1 < duty ? 1 : -1;
}

function triangle(freq, t) {
  const p = (t * freq) % 1;
  return 4 * Math.abs(p - 0.5) - 1;
}

function noise() {
  return Math.random() * 2 - 1;
}

// ==========================================
// SFX GENERATORS
// ==========================================

function generateSwing() {
  const duration = 0.13;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    // frequency drop from 360 to 90 Hz
    const freq = 360 * Math.exp(-progress * 2.2);
    const env = Math.sin(progress * Math.PI) * (1 - progress * 0.4);
    const tone = triangle(freq, t) * 0.45;
    const nVal = noise() * 0.55;
    out[i] = (tone + nVal) * env * 0.75;
  }
  return out;
}

function generateHit() {
  const duration = 0.11;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    const freq = 260 * Math.exp(-progress * 3.5) + 40;
    const env = Math.exp(-progress * 12);
    const tone = pulse(freq, t, 0.4) * 0.6;
    const nVal = noise() * 0.4 * Math.exp(-progress * 20);
    out[i] = (tone + nVal) * env * 0.85;
  }
  return out;
}

function generateHitBrute() {
  const duration = 0.22;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    const freq = 150 * Math.exp(-progress * 3.0) + 30;
    const env = Math.exp(-progress * 7);
    const sub = sine(freq * 0.5, t) * 0.5;
    const tone = pulse(freq, t, 0.5) * 0.4;
    const crunch = noise() * 0.3 * Math.exp(-progress * 14);
    out[i] = (sub + tone + crunch) * env * 0.9;
  }
  return out;
}

function generateHurt() {
  const duration = 0.26;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    const freq1 = 120 * Math.exp(-progress * 1.8);
    const freq2 = 128 * Math.exp(-progress * 1.8);
    const env = Math.exp(-progress * 6.5);
    const beat = (pulse(freq1, t, 0.3) + pulse(freq2, t, 0.3)) * 0.35;
    const crunch = noise() * 0.3 * Math.exp(-progress * 10);
    out[i] = (beat + crunch) * env * 0.85;
  }
  return out;
}

function generateDeath() {
  const duration = 0.8;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const notes = [330, 293, 261, 220, 174, 130, 87];
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const step = Math.min(notes.length - 1, Math.floor((t / duration) * notes.length));
    const baseFreq = notes[step];
    const env = (1 - t / duration) * (1 - (t / duration) * 0.2);
    const tone = pulse(baseFreq, t, 0.25) * 0.5;
    const sub = triangle(baseFreq * 0.5, t) * 0.3;
    const hiss = noise() * 0.1 * (1 - t / duration);
    out[i] = (tone + sub + hiss) * env * 0.8;
  }
  return out;
}

function generatePickup() {
  const duration = 0.16;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const freq = t < 0.06 ? 1318 : 1760; // E6 -> A6
    const env = Math.exp(-(t % 0.08) * 16);
    const tone = pulse(freq, t, 0.5) * 0.5 + sine(freq * 2, t) * 0.25;
    out[i] = tone * env * 0.7;
  }
  return out;
}

function generateLevelUp() {
  const duration = 0.65;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  // C5, E5, G5, C6
  const pitches = [523.25, 659.25, 783.99, 1046.5];
  const stepDur = duration / pitches.length;
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const step = Math.min(pitches.length - 1, Math.floor(t / stepDur));
    const tInStep = t - step * stepDur;
    const freq = pitches[step];
    const vibrato = step === 3 ? 1 + 0.02 * Math.sin(2 * Math.PI * 8 * t) : 1;
    const env = Math.exp(-tInStep * (step === 3 ? 2.5 : 7));
    const tone = pulse(freq * vibrato, t, 0.25) * 0.5 + triangle(freq * vibrato * 0.5, t) * 0.25;
    out[i] = tone * env * 0.75;
  }
  return out;
}

function generateUpgradeSelect() {
  const duration = 0.22;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const pitches = [880, 1318.5]; // A5 -> E6
  const stepDur = 0.11;
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const step = Math.min(1, Math.floor(t / stepDur));
    const tInStep = t - step * stepDur;
    const freq = pitches[step];
    const env = Math.exp(-tInStep * 9);
    const tone = pulse(freq, t, 0.3) * 0.5 + sine(freq * 2, t) * 0.2;
    out[i] = tone * env * 0.7;
  }
  return out;
}

function generateWaveStart() {
  const duration = 0.45;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  // D4, F#4, A4
  const chords = [293.66, 369.99, 440.0];
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    const env = Math.sin(Math.min(1, progress * 4) * Math.PI * 0.5) * (1 - progress);
    let mix = 0;
    for (const f of chords) {
      mix += pulse(f, t, 0.4) * 0.22 + triangle(f * 0.5, t) * 0.15;
    }
    out[i] = mix * env * 0.8;
  }
  return out;
}

function generateVictory() {
  const duration = 1.2;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  // C5, E5, G5, B5, C6 held
  const notes = [
    { f: 523.25, dur: 0.16 },
    { f: 659.25, dur: 0.16 },
    { f: 783.99, dur: 0.16 },
    { f: 987.77, dur: 0.16 },
    { f: 1046.5, dur: 0.56 },
  ];
  let curStart = 0;
  const plan = notes.map((item) => {
    const res = { ...item, start: curStart };
    curStart += item.dur;
    return res;
  });

  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const note =
      plan.find((item) => t >= item.start && t < item.start + item.dur) ?? plan[plan.length - 1];
    const tIn = t - note.start;
    const env = Math.exp(-tIn * (note === plan[plan.length - 1] ? 1.8 : 5));
    const tone = pulse(note.f, t, 0.25) * 0.5 + triangle(note.f * 0.5, t) * 0.2;
    out[i] = tone * env * 0.75;
  }
  return out;
}

function generateDefeat() {
  const duration = 0.85;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  // E5, C5, A4
  const notes = [
    { f: 659.25, dur: 0.25 },
    { f: 523.25, dur: 0.25 },
    { f: 440.0, dur: 0.35 },
  ];
  let curStart = 0;
  const plan = notes.map((item) => {
    const res = { ...item, start: curStart };
    curStart += item.dur;
    return res;
  });

  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const note =
      plan.find((item) => t >= item.start && t < item.start + item.dur) ?? plan[plan.length - 1];
    const tIn = t - note.start;
    const env = Math.exp(-tIn * 2.8);
    const tone = pulse(note.f, t, 0.5) * 0.45 + triangle(note.f * 0.5, t) * 0.25;
    out[i] = tone * env * 0.75;
  }
  return out;
}

function generatePause() {
  const duration = 0.05;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const env = Math.exp(-t * 60);
    out[i] = sine(880, t) * env * 0.6;
  }
  return out;
}

function generateShot() {
  const duration = 0.09;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    // Fast downward sweep: a short "pew"
    const freq = 1500 * Math.exp(-progress * 2.6) + 180;
    const env = Math.exp(-progress * 4.5);
    out[i] = (pulse(freq, t, 0.3) * 0.55 + triangle(freq * 0.5, t) * 0.3) * env * 0.55;
  }
  return out;
}

function generateDash() {
  const duration = 0.18;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    // Low-passed noise that brightens, then fades: a whoosh
    const smooth = 0.15 + progress * 0.7;
    last = last + (noise() - last) * smooth;
    const env = Math.sin(progress * Math.PI) ** 1.5;
    out[i] = (last * 0.9 + sine(220 + progress * 500, t) * 0.15) * env * 0.8;
  }
  return out;
}

function generateEnemyDown() {
  const duration = 0.14;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    const freq = 520 * Math.exp(-progress * 3.2) + 70;
    const env = Math.exp(-progress * 6);
    out[i] = (triangle(freq, t) * 0.6 + noise() * 0.35 * Math.exp(-progress * 14)) * env * 0.7;
  }
  return out;
}

function generateEliteAlert() {
  const duration = 0.6;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    // Two low alarm notes
    const freq = progress < 0.5 ? 196 : 147;
    const local = (progress % 0.5) / 0.5;
    const env = Math.min(1, local * 12) * Math.exp(-local * 2.2);
    out[i] = (pulse(freq, t, 0.5) * 0.4 + pulse(freq * 2.01, t, 0.25) * 0.2) * env * 0.7;
  }
  return out;
}

function generatePurchase() {
  const duration = 0.26;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    // Two bright coin blips
    const second = progress > 0.3;
    const freq = second ? 1568 : 1175;
    const local = second ? (progress - 0.3) / 0.7 : progress / 0.3;
    const env = Math.exp(-local * (second ? 5 : 9));
    out[i] = (sine(freq, t) * 0.6 + sine(freq * 2, t) * 0.2) * env * 0.6;
  }
  return out;
}

function generateArenaClear() {
  const duration = 0.42;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);
  const notes = [392, 523, 659];
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const progress = t / duration;
    // Rising three-note call: the spawn window has closed
    const index = Math.min(notes.length - 1, Math.floor(progress * notes.length));
    const local = (progress * notes.length) % 1;
    const env = Math.min(1, local * 15) * Math.exp(-local * 2.5);
    out[i] = (pulse(notes[index], t, 0.5) * 0.35 + triangle(notes[index], t) * 0.3) * env * 0.7;
  }
  return out;
}

// ==========================================
// CHIPTUNE BGM GENERATORS
// ==========================================

function generateTitleBgm() {
  const bpm = 112;
  const beatDur = 60 / bpm;
  const totalBeats = 16; // 4 bars
  const duration = beatDur * totalBeats;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);

  // Chords: C (C-E-G), Am (A-C-E), F (F-A-C), G (G-B-D) - 4 beats each
  const bassNotes = [130.81, 110.0, 87.31, 98.0]; // C3, A2, F2, G2
  const arpChords = [
    [261.63, 329.63, 392.0, 523.25], // C4, E4, G4, C5
    [220.0, 261.63, 329.63, 440.0], // A3, C4, E4, A4
    [174.61, 220.0, 261.63, 349.23], // F3, A3, C4, F4
    [196.0, 246.94, 293.66, 392.0], // G3, B3, D4, G4
  ];

  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const beat = (t / beatDur) % totalBeats;
    const bar = Math.floor(beat / 4);
    const beatInBar = beat % 4;

    // Bass (triangle wave, quarter notes)
    const bassFreq = bassNotes[bar];
    const bassEnv = Math.exp(-(t % beatDur) * 3.5);
    const bass = triangle(bassFreq, t) * 0.35 * bassEnv;

    // Arp (16th notes = 4 per beat)
    const sixteenth = Math.floor(beat * 4) % 16;
    const chord = arpChords[bar];
    const arpFreq = chord[sixteenth % chord.length];
    const arpEnv = Math.exp(-(((t * 4) / beatDur) % 1) * 8);
    const arp = pulse(arpFreq, t, 0.25) * 0.18 * arpEnv;

    // Soft melody on beats 0 and 2
    const melodyFreq = chord[(Math.floor(beatInBar) * 2) % chord.length] * 2;
    const melodyEnv = Math.exp(-(t % (beatDur * 2)) * 1.5);
    const melody = pulse(melodyFreq, t, 0.5) * 0.12 * melodyEnv;

    out[i] = (bass + arp + melody) * 0.75;
  }
  return out;
}

function generateArenaBgm() {
  const bpm = 128;
  const beatDur = 60 / bpm;
  const totalBeats = 32; // 8 bars
  const duration = beatDur * totalBeats;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);

  // Driving Dm battle theme: Dm -> Bb -> C -> Dm (2 bars each = 8 beats each)
  const bassRoots = [146.83, 116.54, 130.81, 146.83]; // D3, Bb2, C3, D3
  const arpScales = [
    [293.66, 349.23, 440.0, 587.33], // D4, F4, A4, D5
    [233.08, 293.66, 349.23, 466.16], // Bb3, D4, F4, Bb4
    [261.63, 329.63, 392.0, 523.25], // C4, E4, G4, C5
    [293.66, 349.23, 440.0, 587.33], // D4, F4, A4, D5
  ];

  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const beat = (t / beatDur) % totalBeats;
    const section = Math.floor(beat / 8);

    // Driving 8th-note pumping bass
    const eighth = Math.floor(beat * 2) % 16;
    const root = bassRoots[section];
    const bassOctave = eighth % 2 === 0 ? root : root * 2;
    const bassEnv = Math.exp(-(((t * 2) / beatDur) % 1) * 6);
    const bass = triangle(bassOctave, t) * 0.35 * bassEnv;

    // Fast 16th-note synth arpeggio
    const sixteenth = Math.floor(beat * 4) % 32;
    const chord = arpScales[section];
    const arpFreq = chord[sixteenth % chord.length];
    const arpEnv = Math.exp(-(((t * 4) / beatDur) % 1) * 9);
    const arp = pulse(arpFreq, t, 0.25) * 0.2 * arpEnv;

    // Retro drums: kick on 1 & 3, snare/hi-hat noise on 2 & 4
    const beatFraction = beat % 1;
    const isBackbeat = Math.floor(beat) % 2 === 1;
    let drum;
    if (isBackbeat) {
      // Snare noise
      drum = noise() * Math.exp(-beatFraction * 14) * 0.18;
    } else {
      // Kick thump
      const kickFreq = 120 * Math.exp(-beatFraction * 20) + 35;
      drum = sine(kickFreq, t) * Math.exp(-beatFraction * 12) * 0.25;
    }

    out[i] = (bass + arp + drum) * 0.75;
  }
  return out;
}

function generateResultsBgm() {
  const bpm = 110;
  const beatDur = 60 / bpm;
  const totalBeats = 16; // 4 bars
  const duration = beatDur * totalBeats;
  const n = Math.floor(SAMPLE_RATE * duration);
  const out = new Float32Array(n);

  // Calm Fmaj7 -> G -> Em -> Am
  const bassNotes = [87.31, 98.0, 82.41, 110.0];
  const arpChords = [
    [174.61, 220.0, 261.63, 329.63], // F3, A3, C4, E4
    [196.0, 246.94, 293.66, 392.0], // G3, B3, D4, G4
    [164.81, 196.0, 246.94, 329.63], // E3, G3, B3, E4
    [220.0, 261.63, 329.63, 440.0], // A3, C4, E4, A4
  ];

  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const beat = (t / beatDur) % totalBeats;
    const bar = Math.floor(beat / 4);

    const bassFreq = bassNotes[bar];
    const bassEnv = Math.exp(-(t % beatDur) * 2.5);
    const bass = triangle(bassFreq, t) * 0.3 * bassEnv;

    const sixteenth = Math.floor(beat * 2) % 8;
    const chord = arpChords[bar];
    const arpFreq = chord[sixteenth % chord.length];
    const arpEnv = Math.exp(-(((t * 2) / beatDur) % 1) * 5);
    const arp = pulse(arpFreq, t, 0.4) * 0.18 * arpEnv;

    out[i] = (bass + arp) * 0.7;
  }
  return out;
}

// Generate and write all files
const sfx = [
  { name: 'swing.wav', gen: generateSwing },
  { name: 'hit.wav', gen: generateHit },
  { name: 'hit-brute.wav', gen: generateHitBrute },
  { name: 'hurt.wav', gen: generateHurt },
  { name: 'death.wav', gen: generateDeath },
  { name: 'pickup.wav', gen: generatePickup },
  { name: 'level-up.wav', gen: generateLevelUp },
  { name: 'upgrade-select.wav', gen: generateUpgradeSelect },
  { name: 'wave-start.wav', gen: generateWaveStart },
  { name: 'victory.wav', gen: generateVictory },
  { name: 'defeat.wav', gen: generateDefeat },
  { name: 'pause.wav', gen: generatePause },
  { name: 'shot.wav', gen: generateShot },
  { name: 'dash.wav', gen: generateDash },
  { name: 'enemy-down.wav', gen: generateEnemyDown },
  { name: 'elite-alert.wav', gen: generateEliteAlert },
  { name: 'purchase.wav', gen: generatePurchase },
  { name: 'arena-clear.wav', gen: generateArenaClear },
];

// Pass file names to regenerate only those, e.g. `node scripts/generate-audio.js shot.wav dash.wav`.
// Generators that use noise are not byte-stable, so regenerate everything only on purpose.
const only = new Set(process.argv.slice(2));
const wanted = (/** @type {{ name: string }} */ item) => only.size === 0 || only.has(item.name);

console.log('Generating SFX...');
for (const item of sfx.filter(wanted)) {
  const filePath = path.join(SFX_DIR, item.name);
  const buf = encodeWav(item.gen());
  fs.writeFileSync(filePath, buf);
  console.log(`- ${item.name} (${buf.length} bytes)`);
}

const music = [
  { name: 'bgm-title.wav', gen: generateTitleBgm },
  { name: 'bgm-arena.wav', gen: generateArenaBgm },
  { name: 'bgm-results.wav', gen: generateResultsBgm },
];

console.log('Generating Music...');
for (const item of music.filter(wanted)) {
  const filePath = path.join(MUSIC_DIR, item.name);
  const buf = encodeWav(item.gen());
  fs.writeFileSync(filePath, buf);
  console.log(`- ${item.name} (${buf.length} bytes)`);
}

console.log('Audio generation complete!');
