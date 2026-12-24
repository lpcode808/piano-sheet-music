// Audio in the Cloud: shared instruments (version 0.11)
//
// Every sound here is computed in code, with no samples, and the file runs from disk with no network. Genre pages
// paste it in whole between two marker comments (tools/inline.mjs keeps every copy in step with this file), and the
// Instrument Lab (instruments/index.html) plays each instrument next to what the pages use today.
//
// The rule that runs through all of it: a real instrument never plays the same note twice. Every note is built from
// the physics of the instrument (struck and plucked strings, wooden bodies, microphones), with seeded randomness so
// a performance repeats exactly when asked to.
//
// Calibration. The piano's overtone levels, how they change with force, how fast each one dies and how the strings
// are stretched in tune were measured from recordings of a real grand: the Salamander Grand Piano V3 (a Yamaha C5,
// recorded by Alexander Holm, CC BY 3.0). The nylon guitar's were measured from the tonejs-instruments nylon guitar
// (CC BY 3.0). Only the measurements are here (a few kilobytes of numbers in PIANO_CAL and GTR_CAL), not the
// recordings.
(function (root) {
'use strict';

// ===================== small helpers (the same ones the pages use, so seeds and habits carry over) =====================
// (a NaN comes out as a, not NaN)
const clamp = (x, a, b) => x > b ? b : x > a ? x : a;
const lerp = (a, b, t) => a + (b - a) * t;
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function hash(...xs) { let h = 2166136261 >>> 0; for (const x of xs) { h ^= (x | 0); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }
const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
// the same, kept within two standard deviations
const gauss2 = r => clamp(gauss(r), -2, 2);
const dB = x => Math.pow(10, x / 20);
// piecewise-linear lookup in a table of [x, y] rows sorted by x
function curve(pts, x) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const a = pts[i - 1], b = pts[i]; return lerp(a[1], b[1], (x - a[0]) / (b[0] - a[0])); }
  return pts[pts.length - 1][1];
}
// What a page hands an instrument is checked at the door, once a note (never sample by sample). A note without a time
// and a pitch that are numbers is dropped (the instrument returns null, a winds line a note of no samples); a strength
// or a length that isn't one plays as .6 or .03 s (num); a pitch outside the instrument's compass moves by octaves into
// it, keeping its name, instead of sticking at the edge (fold). Each instrument warns once. Let through, a NaN threw
// from an AudioParam halfway through starting a note, and in a winds or strings line's samples it left every filter
// after it putting out NaN for good: the part fell silent until the page was reloaded.
const fin = Number.isFinite, num = (x, d) => fin(x) ? x : d;
function warn(X, what) { if (!X.warned && typeof console !== 'undefined') console.warn('Instruments: ' + what); X.warned = true; }
function door(X, t, m, v, dur) { if (fin(t) && fin(m) && fin(v) && fin(dur)) return true; warn(X, `a note given t ${t}, m ${m}, v ${v}, dur ${dur}`); return fin(t) && fin(m); }
function fold(X, m, lo, hi) {
  if (m >= lo && m <= hi) return m;
  warn(X, `note ${m} is outside ${lo} to ${hi}: it plays an octave or more inside`);
  return m < lo ? Math.min(hi, lo + ((m - lo) % 12 + 12) % 12) : Math.max(lo, hi - ((hi - m) % 12 + 12) % 12);
}

// ===================== sample-domain DSP =====================
// RBJ biquad coefficients: lp, hp, bp, pk (peaking, db), hs/ls (shelves, db)
function biq(type, f, Q, sr, db) {
  const w = 2 * Math.PI * Math.min(f, sr * .49) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * Q), A = Math.pow(10, (db || 0) / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === 'hs' || type === 'ls') {
    const s = type === 'hs' ? 1 : -1, sq = 2 * Math.sqrt(A) * al;
    b0 = A * ((A + 1) + s * (A - 1) * cs + sq); b1 = -2 * s * A * ((A - 1) + s * (A + 1) * cs); b2 = A * ((A + 1) + s * (A - 1) * cs - sq);
    a0 = (A + 1) - s * (A - 1) * cs + sq; a1 = 2 * s * ((A - 1) - s * (A + 1) * cs); a2 = (A + 1) - s * (A - 1) * cs - sq;
  } else { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
function filt(x, c) { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const xi = x[i], y = c.b0 * xi + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2; x2 = x1; x1 = xi; y2 = y1; y1 = y; x[i] = y; } return x; }
function fadeEnd(y, n) { n = Math.min(n, y.length); for (let i = 0; i < n; i++) y[y.length - 1 - i] *= i / n; return y; }
function peakOf(y) { let m = 0; for (let i = 0; i < y.length; i++) { const v = Math.abs(y[i]); if (v > m) m = v; } return m; }

// A decaying sine added into y (sample rate sr): amplitude a at time 0 and time constant tau (s), frequency f, phase
// ph, starting t0 seconds into the note (for a tail that continues a head rendered elsewhere). Runs as a rotation,
// so it costs a few multiplies per sample; stops once it is 80 dB down.
function addSine(y, sr, f, a, tau, ph, t0) {
  t0 = t0 || 0;
  const w = 2 * Math.PI * f / sr, k = Math.exp(-1 / (tau * sr)), c = Math.cos(w), s = Math.sin(w);
  let env = a * Math.exp(-t0 / tau), p = ph + 2 * Math.PI * f * t0, x = Math.cos(p), z = Math.sin(p);
  const n = Math.min(y.length, Math.ceil(Math.max(0, tau * 9.2 - t0) * sr));
  for (let i = 0; i < n; i++) { y[i] += env * z; const nx = x * c - z * s; z = x * s + z * c; x = nx; env *= k; }
}

// ===================== buffers =====================
// Sample banks are plain Float32Arrays shared by every AudioContext (the live one and offline renders). Each is
// copied into one AudioBuffer the first time it plays, and every context plays that one: an AudioBuffer belongs to no
// context. (Until 0.9.2 each context made its own copy, so the live context held every bank twice and an export three
// times. A browser without the AudioBuffer constructor, whose new AudioBuffer throws a TypeError, still gets a copy per
// context; any other error, an empty array say, is the caller's, and throws as it always did.)
const BUF1 = new WeakMap(), BUFS = new WeakMap();
let NEW_BUF = typeof AudioBuffer === 'function';
function toBuf(ac, arr, sr) {
  let b = BUF1.get(arr); if (b && b.sampleRate === sr) return b;
  if (NEW_BUF) try { b = new AudioBuffer({ numberOfChannels: 1, length: arr.length, sampleRate: sr }); b.copyToChannel(arr, 0); BUF1.set(arr, b); return b; } catch (e) { if (!(e instanceof TypeError)) throw e; NEW_BUF = false; }
  let per = BUFS.get(arr); if (!per) { per = new WeakMap(); BUFS.set(arr, per); }
  b = per.get(ac); if (b) return b;
  b = ac.createBuffer(1, arr.length, sr);
  if (b.copyToChannel) b.copyToChannel(arr, 0); else b.getChannelData(0).set(arr);
  per.set(ac, b); return b;
}
// The rate to build a bank at for a context at sr: sr itself up to 50 kHz; above it half, a third or a quarter of it,
// back near 48 kHz (96 and 192 kHz to 48, 88.2 to 44.1). Nothing in a bank goes above about 17 kHz, and a browser
// playing a 48 kHz buffer at 96 puts its interpolation's images above 30 kHz, out of hearing, for half the memory and
// build time (a quarter at 192).
const bankRate = sr => sr > 50000 ? sr / Math.round(sr / 48000) : sr;
// An impulse response for a ConvolverNode, built at the context's own rate (the node requires it)
function irBuf(ac, chans) { const b = ac.createBuffer(chans.length, chans[0].length, ac.sampleRate); chans.forEach((d, i) => b.getChannelData(i).set(d)); return b; }
// Once every source of a note has ended, the note's nodes leave the audio graph at once. Left connected, each finished
// note stays in the graph until the browser's garbage collector gets to it, and the browser keeps working through
// all of them: a two-minute piece rendered at under half the speed of its first 20 seconds.
function release(srcs, nodes) {
  let left = srcs.length;
  const done = () => { if (--left === 0) for (const n of nodes) n.disconnect(); };
  for (const s of srcs) s.addEventListener('ended', done);
}
// An instrument a page is done with (a new amp or a new tuning makes a new one): dispose(t) stops everything at t and,
// once that has died away (tail, s, by the context's own clock, so an offline render's too), takes the instrument's own
// nodes out of the graph (off); give it nothing more to play. Left connected, every amp a page had replaced stayed in
// the graph, three oversampled waveshapers and a convolver each, working on silence until the page closed.
function retire(ac, X, t, tail, off) {
  t = fin(t) ? Math.max(t, ac.currentTime) : ac.currentTime; X.stopAll(t);
  const s = ac.createBufferSource(); s.buffer = ac.createBuffer(1, 1, ac.sampleRate); s.loop = true; s.connect(ac.destination);
  s.addEventListener('ended', () => { s.disconnect(); off(); });
  s.start(); s.stop(t + tail);
}

// ===================== piano =====================
// What the measurements of the real grand showed, and what this piano does about each:
//  - A struck string sounds in two stages. Most of its energy drains into the soundboard within the first second
//    (the "prompt sound"), then a quiet "aftersound" rings on for many seconds. Each overtone here is three
//    vibrations, the way three strings tuned almost alike share one bridge: one strongly coupled and dying fast, two
//    weakly coupled and dying slowly, a fraction of a cent apart so they beat as they go. All three start together,
//    since the strings are struck together.
//  - How fast each stage dies, and how loud the aftersound is, depends on the register and the overtone (PD holds
//    it as measured). In the lowest octave and a half the fundamental dies early while the overtones ring on; around
//    F2 the fundamental outlasts everything; from there up everything fades faster, about 20 dB in the first second
//    around middle C and 35 to 45 dB in the top octave.
//  - Above the first two or three overtones the level falls steeply: at mezzo-forte the 4th overtone of middle C is
//    about 20 dB under the 2nd. PIANO_CAL holds the measured attack levels for 27 notes; a note in between takes
//    its neighbours' shape.
//  - A harder hit is louder and much brighter: about 30 dB more at 10 kHz on a fortissimo hit than at mezzo-forte,
//    about 17 dB less on a soft one. One high-shelf filter per note, fitted to the measurements, gives each strength its
//    colour, so every velocity sounds different, not just three or four layers.
//  - The strings are stiff, so overtones run sharp (inharmonicity, measured per note), and the tuner stretches the
//    octaves to match: the bass is tuned flat and the top sharp, as on any real piano.
//  - The hammer and the key knock the instrument at the start of each note: a broad thud 20 to 40 dB under the
//    note's peak that rings in the case and the soundboard for a few tenths of a second, and a softer low thud when
//    the key comes up.
//  - Two microphones a little apart hear the whole soundboard, not a point: above about 150 Hz every overtone
//    reaches each of them at its own level and phase, while the bass reaches both alike. So the piano sounds wide
//    and open, the bass leaning a little to one side.
// The bank keeps one mezzo-forte take per key: a 2.5 s head at the playing context's rate (PIANO_SR) with every
// overtone, then a long tail at half that rate that only carries the overtones still ringing by then (below
// 2.5 kHz). Head and tail overlap by 0.15 s, faded into each other inside the arrays, so they join seamlessly when
// played one after the other.
const PIANO_CAL = {
  // notes measured, every minor third from A0
  notes: [21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 81, 84, 87, 90, 93, 96, 99],
  // attack level of overtones 1..40 at mezzo-forte, in 1.5 dB steps below the note's strongest one (letter index in
  // A-Za-z0-9+/), averaged over the two microphones' power and smoothed over neighbouring notes
  lv: ['XRBDDGJTNHJKHLMUcOMIILNRWdSTRQPQVccUVSUZ', 'VNDCEGLROKKLKKMSaQNMLMPUZbSSQTSUYedXYTUd', 'SGDCEHKTOMMNLJMUZSQQNNSXZZQSPUWZaeaXbVWg', 'RBBEGHJWPNNNLKPXXRQPNOUZZYSSQTYbdaWUYXah', 'SAAGHIKWPNMMLMPWWQPNNRVYbYWSSUYaiaYWYafi', 'OACHIKMWPOOOMNNVWTSOOTUVgbaUVWZepgcegikl', 'GAFJJLMYPOQQNOPVYWXTSVVXmheZbcimsmhnlqpp', 'BAFKJKKXQNPRONSXaXbYWXYdonjghkqssppsqruu', 'ACGKJJLXQOQSSOSYdYdecbbipppnnqrtusxxvuy1', 'ADGKMMOXRQSTWSRafddeicflsoqsrvtt1x0zyx06', 'ADGJMLLWQQTSVWTbgibblejqvpqusvwu61wwyxz8', 'ACGILKIUPRVSVYYbjmbfpmmu0trvuuxv65wy343/', 'BBHHKMKVSUYWXbefrrjmutqx2zwzzz449/88////', 'AAJIKOMVXVYZYdhlxwrtuwuz554768//////////', 'ABJKNQMTdYaedikrz2wzw246////////////////', 'AEKNRRPThehmlonwz44439//////////////////', 'AJLQUSUWgjoroqrx27//////////////////////', 'AMNRTTYahosvsxz28///////////////////////', 'ANRTUYehmw045+//////////////////////////', 'AMTXYeilo69/////////////////////////////', 'AKUYeinot///////////////////////////////', 'AKVYkptv4///////////////////////////////', 'AOXbozx4////////////////////////////////', 'AQamu44/////////////////////////////////', 'AQj04+//////////////////////////////////', 'ATq8+///////////////////////////////////', 'AWn9////////////////////////////////////'],
  // how a soft (piano) and a hard (fortissimo) hit differ in colour from mezzo-forte, as one Web Audio high-shelf
  // filter: [note, frequency Hz, gain dB] for the low, middle and high registers
  soft: [[36, 1886, -14.2], [60, 2397, -17.5], [84, 3108, -12]],
  hard: [[36, 2002, 21.5], [60, 3235, 29.5], [84, 5021, 37.8]],
};
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const PCAL_LV = PIANO_CAL.lv.map(s => Array.from(s, ch => -1.5 * B64.indexOf(ch)));
// string stiffness: lowest around the bass break, doubling about every 8 semitones up the treble
const pianoB = m => m < 45 ? 8e-5 + 1.5e-4 * Math.pow(Math.max(0, (30 - m) / 9), 1.5) : Math.min(1.2e-2, 2.9e-4 * Math.pow(2, (m - 60) / 8.2));
// stretched tuning, in cents from equal temperament, fitted to the recording (A4 is 440 Hz)
const pianoStretch = m => curve([[21, -18], [27, -11], [33, -7.5], [40, -4.5], [48, -4], [57, -1.5], [69, .5], [75, 3], [84, 5], [93, 12], [99, 20], [108, 30]], m);
// the attack level of overtone k (1-based, at frequency fk) of note m at mezzo-forte, dB below the strongest. Above
// the 40th (only the bass has any of those below 8 kHz) the level keeps falling with frequency, as measured on the
// recording's bass notes: about 20 dB from 1.5 to 2.5 kHz, 40 from there to 5 kHz.
const PIANO_TAIL = [[1000, 0], [1500, 3], [2500, 23], [3500, 42], [5000, 60], [8000, 95]];
function pianoLevel(m, k, fk) {
  const N = PIANO_CAL.notes, i = clamp(Math.floor((m - N[0]) / 3), 0, N.length - 2), t = clamp((m - N[i]) / 3, 0, 1);
  const a = PCAL_LV[i][Math.min(k, 40) - 1], b = PCAL_LV[i + 1][Math.min(k, 40) - 1];
  if (k <= 40) return lerp(a, b, t);
  if (fk == null) fk = mtof(m) * Math.pow(2, pianoStretch(m) / 1200) * k * Math.sqrt(1 + pianoB(m) * k * k);
  const f40 = fk * 40 / k * Math.sqrt((1 + pianoB(m) * 1600) / (1 + pianoB(m) * k * k));
  return lerp(a, b, t) - (curve(PIANO_TAIL, fk) - curve(PIANO_TAIL, f40));
}
// The two decay stages, fitted to the recording per register (columns: around E1, F2, F3, F4, F5, G6) and kind of
// overtone (rows): the prompt sound's time constant t1 (s), the aftersound's level r (dB under the attack) and its
// time constant t2 (s). Rows: the fundamental; the 2nd and 3rd overtones; higher ones below 1.5 kHz; around 2, 4 and
// 8 kHz. (Where the recording had too few overtones to measure, the values carry on the neighbours' trend.)
const PD_M = [28, 41.5, 53.5, 65.5, 77.5, 92], PD_F = [700, 2121, 4243, 8485];
const PD = {
  k1: [[.205, -12.6, 10.0], [.75, -14, 3.0], [.35, -17, 1.2], [.147, -15.5, 3.1], [.207, -16, 1.8], [.108, -16.5, .85]],
  k23: [[3.37, -27, 40], [.147, -19.5, 9.88], [.599, -14.0, 2.24], [.147, -11.5, 1.6], [.184, -16.4, 1.03], [.164, -34.5, .823]],
  f: [
    [[2.7, -17, 7.07], [1.3, -12.5, 3.0], [.55, -10, 1.38], [.45, -17, .9], [.14, -28, 1.88], [.04, -50, .04]],
    [[2.21, -1, 2.56], [.261, -4.0, 2.15], [.295, -10.1, 1.49], [.315, -18.4, 1.58], [.25, -20, 1.88], [.04, -50, .04]],
    [[.325, -1, 1.74], [.6, -1, 2.04], [.91, -11.5, 1.51], [.283, -19.0, 1.71], [.128, -14.3, .67], [3.8, -30.5, 4.83]],
    [[.73, -2, 3.97], [.857, -14.5, 2.33], [.256, -23, 1.57], [.189, -22, .741], [.128, -30, .8], [.108, -40.5, .938]],
  ],
};
// one row of PD read at note m: [t1, r, t2], time constants blended on a log scale
function pdRow(row, m) {
  let i = PD_M.findIndex(x => x > m) - 1; i = i < -1 ? PD_M.length - 2 : clamp(i, 0, PD_M.length - 2);
  const u = clamp((m - PD_M[i]) / (PD_M[i + 1] - PD_M[i]), 0, 1), a = row[i], b = row[i + 1];
  return [Math.exp(lerp(Math.log(a[0]), Math.log(b[0]), u)), lerp(a[1], b[1], u), Math.exp(lerp(Math.log(a[2]), Math.log(b[2]), u))];
}
// [t1, aftersound share, t2] for overtone k (frequency fk) of note m, scattered the way real overtones are (within two
// standard deviations: the recording has no wild notes)
function pianoDecay(m, k, fk, r) {
  let d;
  if (k === 1) d = pdRow(PD.k1, m);
  else if (k <= 3) d = pdRow(PD.k23, m);
  else {
    const x = clamp(Math.log2(fk / PD_F[0]), 0, 3.6), j = Math.min(2, Math.floor(x)), u = x - j, a = pdRow(PD.f[j], m), b = pdRow(PD.f[j + 1], m);
    d = [Math.exp(lerp(Math.log(a[0]), Math.log(b[0]), u)), lerp(a[1], b[1], u), Math.exp(lerp(Math.log(a[2]), Math.log(b[2]), u))];
  }
  const t1 = d[0] * Math.exp(.3 * gauss2(r)), t2 = d[2] * Math.exp(.35 * gauss2(r));
  return [t1, dB(d[1] + 4 * gauss2(r)), Math.max(t2, t1 * 1.2)];
}
// The bank's sample rate. The heads (and the knock and damper sounds) are built at the rate of the AudioContext that
// plays them: a browser plays a buffer of any other rate through simple interpolation, which leaves faint inharmonic
// images of the bright overtones at 7-20 kHz, a digital fizz no recording has. The first piano created sets it (44.1
// kHz until then; above 50 kHz, bankRate); a context at another rate still plays the bank, resampled. Changing it
// empties the bank. A page can set every bank's rate before it warms anything with Instruments.rate.
let PIANO_SR = 44100;
const PIANO_HEAD = 2.5, PIANO_XF = .15, PIANO_TAIL_TOP = 2500, PIANO_DT = .0001;
// The bank keeps one take of each key, so the same key struck twice at the same strength would sound the same, sample
// for sample. A real hammer never lands quite the same way: each blow varies (one standard deviation) in level (dB),
// brightness (the treble shelf, dB) and, through how its three strings share the blow, pitch (cents). Set by judgement.
const PIANO_STRIKE = [.6, .4, .5];
function pianoRate(sr) { if (sr && sr !== PIANO_SR) { PIANO_SR = sr; PIANO.clear(); KNOCK.clear(); DAMPER.length = 0; } return PIANO_SR; }
// the tail's own lower rate, half the bank's: it carries only overtones under 2.5 kHz, so their images land above
// 19.5 kHz, out of hearing
const pianoTailSR = () => PIANO_SR / 2;
// how long each key's take lasts (s): until it is about 50 dB down
const pianoLen = m => curve([[21, 12], [36, 11], [48, 9], [60, 8], [72, 6], [84, 4.5], [96, 3.2], [108, 2.5]], m);
// the attack peak of each key's take (the recording's top octave peaks a little lower)
const pianoPeak = m => .5 * dB(curve([[21, 0], [84, -1], [96, -4], [108, -7]], m));
const PIANO = new Map();
// The bank entry for one key: { m, f1, len, head, sr, tail, tailSR } (Float32Arrays at sr and tailSR; the tail starts
// PIANO_HEAD - PIANO_XF in)
function pianoNote(m) {
  let o = PIANO.get(m); if (o) return o;
  const r = mulberry32(hash(m, 2026, 10, 29)), f1 = mtof(m) * Math.pow(2, pianoStretch(m) / 1200), B = pianoB(m), len = pianoLen(m);
  const t0 = PIANO_HEAD - PIANO_XF, tsr = pianoTailSR(m), head = new Float32Array(Math.floor(Math.min(len, PIANO_HEAD) * PIANO_SR)), tail = new Float32Array(Math.max(0, Math.floor((len - t0) * tsr)));
  // the hammer meets the strings of a unison a fraction of a millisecond apart (s): the slow pair below starts that
  // far out of step with the fast vibration, which only the higher overtones notice
  const dt2 = PIANO_DT * gauss(r), dt3 = PIANO_DT * gauss(r);
  for (let k = 1; k <= 160; k++) {
    const fk = f1 * k * Math.sqrt(1 + B * k * k); if (fk > (k > 40 ? 8000 : 14000)) break;
    const L = pianoLevel(m, k, fk) + 1.5 * gauss2(r); if (L < -90) continue;
    const a = dB(L), [t1, lr, t2] = pianoDecay(m, k, fk, r), ph = .3 * gauss(r);
    // the fast vibration and the slow pair that shares the aftersound, each pair member a little sharp or flat. All
    // three start together, as the strings are struck together: drawn out of step, a low overtone's parts could cancel
    // at the strike and leave that key's fundamental several dB weak for its first second
    const th = .3 + .97 * r(), w1 = Math.cos(th) / (Math.cos(th) + Math.sin(th));
    const comps = [[1 - lr, t1, 0, 0], [lr * w1, t2 * (.85 + .3 * r()), .2 + .6 * r(), 6.283 * fk * dt2 + .3 * gauss(r)], [lr * (1 - w1), t2 * (.7 + .5 * r()), -.2 - .6 * r(), 6.283 * fk * dt3 + .3 * gauss(r)]];
    for (const [share, tau, cents, dph] of comps) {
      const f = fk * Math.pow(2, cents / 1200), amp = a * share;
      addSine(head, PIANO_SR, f, amp, tau, ph + dph);
      if (fk < PIANO_TAIL_TOP && tau * 9.2 > t0) addSine(tail, tsr, f, amp, tau, ph + dph, t0);
    }
  }
  // the hammer's felt is in contact for a few milliseconds (longer for the heavy bass hammers): a soft first moment
  const at = Math.floor(clamp(.004 - .00003 * (m - 21), .0012, .004) * PIANO_SR);
  for (let i = 0; i < at; i++) head[i] *= i / at;
  const xh = Math.floor(PIANO_XF * PIANO_SR), xt = Math.floor(PIANO_XF * tsr);
  if (tail.length) {
    for (let i = 0; i < xh; i++) head[head.length - xh + i] *= 1 - i / xh;
    for (let i = 0; i < xt && i < tail.length; i++) tail[i] *= i / xt;
    fadeEnd(tail, Math.floor(.6 * tsr));
  } else fadeEnd(head, Math.floor(.4 * PIANO_SR));
  const g = pianoPeak(m) / (peakOf(head) || 1);
  for (const y of [head, tail]) for (let i = 0; i < y.length; i++) y[i] *= g;
  o = { m, f1, len, head, sr: PIANO_SR, tail, tailSR: tsr };
  PIANO.set(m, o); return o;
}
// The strike's thump: the hammer and the key landing knock the frame, the case and the soundboard, whose own low
// modes ring on for a few tenths of a second. Measured under the fundamentals of the recording's notes, in the first
// 60 ms: flat in spectrum from 20 Hz up to 0.5 kHz in the bass and 1.6 kHz from the middle up, 47 to 54 dB per Hz
// under the note's peak (quietest in the middle of the keyboard), dying in about 0.2 s at 30 Hz and 0.05 s above
// 500 Hz. As the sum of the instrument's body modes (one set for the whole piano, which each register strikes in its
// own mix), four takes per register.
const BODY_TAU = [[25, .22], [60, .16], [130, .12], [270, .08], [540, .06], [1100, .05], [3000, .04]];
const thumpPSD = m => curve([[36, -51.5], [54, -51.5], [66, -55.5], [76, -55.5], [82, -50.5], [108, -50.5]], m);
let BODY = null;
function bodyModes() {
  if (BODY) return BODY;
  const r = mulberry32(hash(1873)); BODY = [];
  for (let f = 24; f < 4000;) { const df = 9 + .05 * f; BODY.push([f + .8 * df * (r() - .5), df, curve(BODY_TAU, f) * Math.exp(.2 * gauss(r))]); f += df; }
  return BODY;
}
const KNOCK = new Map(), thumpReg = m => clamp(Math.round((m - 21) / 15), 0, 6);
// each register's takes are built at its middle key's level; a note between gets its own
const thumpTrim = m => dB((thumpPSD(m) - thumpPSD(21 + 15 * thumpReg(m))) / 2);
function pianoKnock(m, take) {
  const reg = thumpReg(m), key = reg * 4 + take;
  let y = KNOCK.get(key); if (y) return y;
  const sr = PIANO_SR, P = Math.pow(10, thumpPSD(21 + 15 * reg) / 10), fc = curve([[21, 500], [50, 900], [62, 1600], [96, 1600], [108, 3000]], 21 + 15 * reg), rr = mulberry32(hash(91, reg)), rt = mulberry32(hash(92, reg, take)), T = .06;
  y = new Float32Array(Math.floor(.9 * sr));
  for (const [f, df, tau] of bodyModes()) {
    // a mode's share of the first 60 ms, so that the sum has the measured level there; above the register's corner
    // the blow fades, 12 dB an octave (the bass hammers are heavier and softer)
    const w = tau / (2 * T) * (1 - Math.exp(-2 * T / tau)), roll = f > fc ? Math.pow(fc / f, 2) : 1;
    const mix = Math.hypot(gauss(rr), gauss(rr)) / Math.SQRT2 * Math.exp(.12 * gauss(rt));
    addSine(y, sr, f, Math.sqrt(2 * P * df / w) * roll * mix, tau, 6.283 * rt());
  }
  // gentle HF hammer-felt transient (6.5-12.5 kHz, ~22 ms), keeping pianoNote untouched
  const fl = new Float32Array(Math.floor(.15 * sr)), rf = mulberry32(hash(193, reg, take));
  for (let i = 0; i < fl.length; i++) fl[i] = gauss(rf) * Math.exp(-i / sr / 0.022) * (1 - Math.exp(-i / sr / .002));
  filt(fl, biq('hp', 6500, .7, sr)); filt(fl, biq('lp', 12500, .7, sr));
  const fdb = curve([[21, -77], [36, -73], [48, -71], [60, -70], [72, -67], [84, -65], [108, -65]], 21 + 15 * reg), nw = Math.floor(.06 * sr);
  let fe = 0; for (let i = 0; i < Math.min(fl.length, nw); i++) fe += fl[i] * fl[i];
  const fg = Math.sqrt(Math.pow(10, fdb / 10) * nw / (fe || 1));
  for (let i = 0; i < fl.length && i < y.length; i++) y[i] += fl[i] * fg;
  for (let i = 0; i < y.length; i++) y[i] *= 1 - Math.exp(-i / sr / .0015);
  KNOCK.set(key, y); return y;
}
// The key coming up: the key falling back onto its felt and the damper landing on the strings, a low thud that builds
// over a tenth of a second and is gone by 0.4 s. Measured on the recording's 88 release sounds: strongest from 90 to
// 230 Hz, nothing under 40 Hz, sloping gently down to 1 kHz and falling about 14 dB an octave above it. Three takes.
const DAMPER = [], DAMPER_LEVEL = .025;
function damperNoise(k) {
  if (DAMPER[k]) return DAMPER[k];
  const sr = PIANO_SR, r = mulberry32(hash(77, k)), L = Math.floor(.45 * sr), y = new Float32Array(L);
  for (let i = 0; i < L; i++) y[i] = gauss(r);
  filt(y, biq('hp', 45, .7, sr)); filt(y, biq('hp', 45, .7, sr)); filt(y, biq('lp', 400, .6, sr)); filt(y, biq('pk', 160 + 40 * r(), 1, sr, 6));
  const c = 1 - Math.exp(-2 * Math.PI * 1000 / sr); let z = 0; for (let i = 0; i < L; i++) y[i] = z += c * (y[i] - z);   // and a gentle slope on above 1 kHz
  const t1 = .02 + .01 * r(), t2 = .15 + .03 * r();
  for (let i = 0; i < L; i++) {
    const t = i / sr;
    y[i] *= t < t1 ? 0 : t < t2 ? Math.pow(Math.sin(Math.PI / 2 * (t - t1) / (t2 - t1)), 2) : Math.exp(-Math.max(0, t - t2 - .02) / .06);
  }
  const p = peakOf(y); for (let i = 0; i < L; i++) y[i] /= (p || 1);
  return (DAMPER[k] = y);
}
// Velocity v is the pages' 0..1 scale. Loudness follows the pages' curve; colour comes from the fitted shelf, with
// v = .47 as the recording's mezzo-forte (its 8th of 16 layers), v = .2 its piano (4th) and v = 1 its fortissimo.
const pianoGain = v => v * (.35 + .65 * v);
function pianoShelf(m, v) {
  const s = 1 + 15 * clamp(v, 0, 1), at = (tab, i) => curve(tab.map(row => [row[0], row[i]]), m);
  return s <= 8 ? [at(PIANO_CAL.soft, 1), at(PIANO_CAL.soft, 2) * (8 - s) / 4] : [at(PIANO_CAL.hard, 1), at(PIANO_CAL.hard, 2) * Math.pow((s - 8) / 8, 1.15)];
}
// how quickly the dampers stop a note (s): the bass dampers are heavier on longer strings, the top 1.5 octaves have none
const pianoDamp = m => m >= 89 ? 0 : curve([[21, .35], [40, .2], [60, .09], [88, .05]], m);

// The two microphones. Each hears the soundboard as a whole: the sound straight from where the strings meet it, and
// the rest of the board and the reflections close by, reaching each microphone at its own times. Measured on the
// recording, every overtone above about 150 Hz reaches the two microphones at its own level (5 to 10 dB apart, either
// way) and with an unrelated phase, while below that the two hear the same thing. As a stereo impulse response, in
// mid and side: under a crossover (MIC_XO) both channels pass the sound as it is; above it, part of the sound reaches
// both alike and part reaches them in opposite polarity through a chain of allpass filters, which keeps every
// frequency's level but scrambles its phase within about 15 ms. Left plus right keeps the measured tone exactly, while
// left against right is as unrelated as the recording's (MIC_SIDE sets how far: 1 is fully).
const MIC_XO = 90, MIC_SIDE = .99, MIC_AP = [.0007, .0017, .0029, .0043], MIC_G = .5;
function micIR(sr, seed) {
  const r = mulberry32(seed), L = Math.floor(.035 * sr);
  const lr4 = (type, x) => filt(filt(x, biq(type, MIC_XO, Math.SQRT1_2, sr)), biq(type, MIC_XO, Math.SQRT1_2, sr));
  // Schroeder allpasses, each delay nudged by the seed
  let s = new Float32Array(L); s[0] = 1;
  for (const d of MIC_AP) {
    const D = Math.max(1, Math.round(d * (.85 + .3 * r()) * sr)), w = new Float32Array(L), y = new Float32Array(L);
    for (let i = 0; i < L; i++) { const z = i >= D ? w[i - D] : 0; w[i] = s[i] + MIC_G * z; y[i] = z - MIC_G * w[i]; }
    s = y;
  }
  const lo = new Float32Array(L), hi = new Float32Array(L); lo[0] = hi[0] = 1;
  lr4('lp', lo); lr4('hp', hi); lr4('hp', s);
  const b = Math.sqrt(2 - MIC_SIDE * MIC_SIDE) / Math.SQRT2, c = MIC_SIDE / Math.SQRT2, yl = new Float32Array(L), yr = new Float32Array(L);
  for (let i = 0; i < L; i++) { yl[i] = lo[i] + b * hi[i] + c * s[i]; yr[i] = lo[i] + b * hi[i] - c * s[i]; }
  const f = Math.floor(.2 * L); fadeEnd(yl, f); fadeEnd(yr, f);
  return [yl, yr];
}
// how much louder the left microphone hears each part of the keyboard (dB), measured: the bass leans left, the middle
// a little right
const MIC_PAN = [[21, 3.5], [45, 3], [55, -2], [66, -3.5], [81, -3.5], [96, -1]];
// The two microphones also hear each place on the board at slightly different times (up to about 0.9 ms). On top of
// the microphones' scrambled phase that can put a note's fundamental nearly out of phase between them, and in mono
// (a phone's speaker) the note drops away: the recorded piano's own pair loses 21 dB on F#3 and 9 on C5, and this
// one lost 13 on E6. So each place's time gap is kept under 1/MIC_DT of a period of the highest note heard from it:
// the bass keeps its whole gap (its fundamentals sit under the microphones' crossover, where the two hear alike),
// the treble very little, and no note loses more than about 4 dB in mono (about 2 dB of that is the microphones'
// scrambled phase, as on the recording).
const MIC_DT = 60;
// Sympathetic strings: with the sustain pedal down every damper is up, and the strings nobody struck ring along with
// the ones that were. As a filter that is the sum of every string's lower overtones, each ringing for its aftersound
// (capped at 1.2 s). One channel and 2 s long, because a convolver's cost grows with both: the microphones spread it.
const RES_IR = new Map();
function resonanceIR(sr, seed) {
  const key = sr + ':' + seed; if (RES_IR.has(key)) return RES_IR.get(key);
  const r = mulberry32(seed), L = Math.floor(2 * sr), y = new Float32Array(L);
  for (let m = 28; m <= 90; m++) {
    const f1 = mtof(m) * Math.pow(2, pianoStretch(m) / 1200), B = pianoB(m);
    for (let k = 1; k <= 4; k++) {
      const f = f1 * k * Math.sqrt(1 + B * k * k); if (f > 5000) break;
      addSine(y, sr, f, (.6 + .8 * r()) / k, Math.min(1.2, .8 * pdRow(k === 1 ? PD.k1 : PD.k23, m)[2]), r() * 6.283);
    }
  }
  let e = 0; for (let i = 0; i < L; i++) e += y[i] * y[i];
  const k = 1 / Math.sqrt(e || 1); for (let i = 0; i < L; i++) y[i] *= k;
  fadeEnd(y, Math.floor(.3 * sr));
  const out = [y]; RES_IR.set(key, out); return out;
}

// A piano for one AudioContext. opt: out (where its stereo sound goes; default the speakers), seed, width (0..1,
// how wide the two microphones spread it), resonance (0..1, how much the undamped strings ring along on the pedal).
function createPiano(ac, opt) {
  opt = opt || {};
  const out = opt.out || ac.destination, seed = opt.seed == null ? 1 : opt.seed, width = opt.width == null ? 1 : opt.width;
  if (!PIANO.size) pianoRate(bankRate(ac.sampleRate));
  const g = v => { const n = ac.createGain(); n.gain.value = v; return n; };
  // the microphones: nine places along the soundboard, each heard by the left and right microphones at its own
  // level and a slightly different time (the bass nearer the left one), then the microphones' own picture of the board
  const merge = ac.createChannelMerger(2), mics = ac.createConvolver(); mics.normalize = false;
  mics.buffer = irBuf(ac, micIR(ac.sampleRate, hash(seed, 31)));
  const post = g(.91); merge.connect(mics); mics.connect(post); post.connect(out);
  const rp = mulberry32(hash(seed, 33)), POS = [];
  for (let p = 0; p < 9; p++) {
    const x = p / 8, q = dB(curve(MIC_PAN, 24 + 9 * p) * width), n = Math.sqrt((q * q + 1) / 2), dt0 = ((.5 - x) * .0012 + .0006 * (rp() - .5)) * width, cap = 1 / (MIC_DT * mtof(29 + 9 * p)), dt = clamp(dt0, -cap, cap);
    const inp = g(1), gl = g(q / n), gr = g(1 / n);
    const dl = ac.createDelay(.01), dr = ac.createDelay(.01); dl.delayTime.value = .002 + Math.max(0, -dt); dr.delayTime.value = .002 + Math.max(0, dt);
    inp.connect(gl); gl.connect(dl); dl.connect(merge, 0, 0); inp.connect(gr); gr.connect(dr); dr.connect(merge, 0, 1);
    POS.push(inp);
  }
  const posOf = m => POS[clamp(Math.round((m - 24) / 72 * 8), 0, 8)];
  // sympathetic strings, heard only while the pedal is down
  const res = ac.createConvolver(); res.normalize = false; res.buffer = irBuf(ac, resonanceIR(ac.sampleRate, hash(seed, 37)));
  // (each string answers sharply at its own overtones, so the level is low: about 24 dB under the played notes)
  const resIn = g(1), resGate = g(0), resOut = g(.005 * (opt.resonance == null ? 1 : opt.resonance));
  resIn.connect(res); res.connect(resGate); resGate.connect(resOut); resOut.connect(merge, 0, 0); resOut.connect(merge, 0, 1);
  const P = { ac, out: post, rr: mulberry32(hash(seed, 41)), rv: mulberry32(hash(seed, 43)), ring: {}, live: [], held: [], gone: 0, pedal: false };
  const play = (arr, sr, at, to, gain) => {
    const s = ac.createBufferSource(); s.buffer = toBuf(ac, arr, sr);
    if (gain == null) s.connect(to); else { const e = g(gain); s.connect(e); e.connect(to); release([s], [e]); }
    s.start(at); return s;
  };
  // (a source may be told to stop more than once: the last time given wins)
  const stopAt = (srcs, t) => { for (const s of srcs) try { s.stop(t); } catch (e) { /* already stopped */ } };
  // the key comes up: the damper stops the strings (unless the pedal holds it) with a soft felt sound. quiet: the felt
  // sound is left to the caller, given its take and level ([take, level]; null if there is no damper to land)
  function damp(rec, t, quiet) {
    if (rec.damped) return null;
    const d = pianoDamp(rec.m); if (!d) return null;
    const k = Math.floor(P.rr() * 3), lv = DAMPER_LEVEL * pianoPeak(rec.m) * (.6 + .6 * rec.v) * (.7 + .6 * P.rr());
    rec.damped = true; rec.vca.gain.setTargetAtTime(0, t, d);
    const stop = t + d * 9; rec.end = Math.min(rec.end, stop);
    stopAt(rec.srcs, stop);
    if (!quiet) rec.chuck = play(damperNoise(k), PIANO_SR, t, posOf(rec.m), lv);
    return [k, lv];
  }
  // a note the pedal holds. One whose key is up and whose sound has died away is let go of at once (the pedal held
  // down for a long piece kept every note it had held, nodes and all), though the pedal coming up still makes the
  // draws it would have made for it (gone), so the rest of a seeded performance plays as it did
  const hold = (rec, t) => {
    const keep = [];
    for (const x of P.held) if (x.end > t || x.keyUp > t) keep.push(x); else if (!x.damped && pianoDamp(x.m)) P.gone++;
    keep.push(rec); P.held = keep;
  };
  // the pedal went down before this key came up: the damper never lands after all
  function undamp(rec, t) {
    if (!rec.damped || rec.cut) return;
    rec.damped = false; rec.vca.gain.cancelScheduledValues(t); rec.end = rec.t + rec.len;
    stopAt(rec.srcs, rec.end);
    if (rec.chuck) { stopAt([rec.chuck], t); rec.chuck = null; }
  }
  // a note: t start, m MIDI, v velocity 0..1, dur seconds the key is held (the pedal can keep it ringing longer).
  // Notes and pedal changes must be given in time order, as a scheduler does.
  P.note = (t, m, v, dur, o) => {
    o = o || {};
    if (!door(P, t, m, v, dur)) return null;
    m = fold(P, Math.round(m), 21, 108); v = clamp(num(v, .6), 0, 1); dur = num(dur, .03);
    // no two blows are quite alike (PIANO_STRIKE): the level, the brightness and, a hair, the pitch
    const S = PIANO_STRIKE, cents = S[0] * gauss2(P.rv), rate = Math.pow(2, cents / 1200), lv = dB(S[1] * gauss2(P.rv)), bright = S[2] * gauss2(P.rv);
    const n = pianoNote(m), [sf, sg] = pianoShelf(m, v), vca = g(pianoGain(v) * lv * (o.gain == null ? 1 : o.gain));
    let last = vca;
    if (Math.abs(sg + bright) > .1) { const sh = ac.createBiquadFilter(); sh.type = 'highshelf'; sh.frequency.value = sf; sh.gain.value = sg + bright; vca.connect(sh); last = sh; }
    last.connect(posOf(m)); last.connect(resIn);
    // striking a string that is still sounding takes over its motion instead of piling on
    const prev = P.ring[m];
    if (prev && prev.end > t) { prev.cut = prev.damped = true; prev.vca.gain.cancelScheduledValues(t); prev.vca.gain.setTargetAtTime(0, t, .03); stopAt(prev.srcs, t + .3); if (prev.chuck) stopAt([prev.chuck], t); if (prev.thud && !--prev.thud.n) stopAt([prev.thud.s], t); prev.end = t + .3; }
    // the thump keeps its own colour: a harder blow is louder, not brighter (the recording's is if anything a little
    // darker against its note at fortissimo), and past forte it grows more slowly than the note (4 dB less against it
    // at fortissimo, measured)
    const kn = g(pianoGain(v) * dB(-8 * clamp((v - .65) / .35, 0, 1)) * (o.gain == null ? 1 : o.gain)); kn.connect(posOf(m));
    const strings = [play(n.head, n.sr, t, vca), ...(n.tail.length ? [play(n.tail, n.tailSR, t + (PIANO_HEAD - PIANO_XF) / rate, vca)] : [])];
    for (const x of strings) x.detune.value = cents;
    const srcs = [...strings, play(pianoKnock(m, Math.floor(P.rr() * 4)), PIANO_SR, t, kn, pianoPeak(m) * thumpTrim(m) * (.85 + .3 * P.rr()))];
    release(srcs, last === vca ? [vca, kn] : [vca, last, kn]);
    const rec = { m, v, t, len: n.len, end: t + n.len, keyUp: t + Math.max(.03, dur), vca, srcs, damped: false, chuck: null };
    // (live: until over by the context's clock, not by this note's time, so stopAll reaches notes scheduled ahead)
    P.ring[m] = rec; P.live = P.live.filter(x => x.end > ac.currentTime); P.live.push(rec);
    if (P.pedal || o.pedal) hold(rec, t); else damp(rec, rec.keyUp);
    return rec;
  };
  // sustain pedal: down keeps every note ringing after its key comes up (and lets the other strings ring along);
  // up damps them all, each at its own speed
  P.pedalAt = (t, down) => {
    if (!fin(t)) return warn(P, `a pedal change given t ${t}`);
    down = !!down; if (down === P.pedal) return; P.pedal = down;
    resGate.gain.setTargetAtTime(down ? 1 : 0, t, down ? .02 : .12);
    if (down) { for (const rec of P.live) if (rec.damped && rec.keyUp > t && !rec.cut) { undamp(rec, t); hold(rec, t); } return; }
    // Up: the dampers of every key already let go of land together, and what still rings stops, each string at its own
    // speed, under one felt sound for them all: as loud as theirs added up (at most twice the loudest's), from where
    // the loudest is. A note that has died away adds nothing; a key still down is damped when it comes up, as ever.
    // (Each landing damper had a sound of its own, at the same moment from the same three takes, so the sounds piled
    // up: twelve short notes rung out long before came up 18 dB louder than one.) The keys under it share it (thud): one
    // struck again just after, as at a pedal change before a chord, stops it only once all of them have been (held as
    // the loudest key's own, it was cut off whenever that one key was struck again).
    let e = 0, top = null; const by = [];
    for (; P.gone > 0; P.gone--) { P.rr(); P.rr(); }
    for (const rec of P.held) {
      if (rec.keyUp > t) { damp(rec, rec.keyUp); continue; }
      const rings = rec.end > t, d = damp(rec, t, true);
      if (d && rings) { e += d[1] * d[1]; by.push(rec); if (!top || d[1] > top[2]) top = [rec, d[0], d[1]]; }
    }
    if (top) { const th = { s: play(damperNoise(top[1]), PIANO_SR, t, posOf(top[0].m), Math.min(Math.sqrt(e), 2 * top[2])), n: by.length }; for (const rec of by) rec.thud = th; }
    P.held = [];
  };
  // a chord the way a pianist plays it: the top voice leads, the others straggle by a few ms, inner voices a touch
  // softer; spread > 0 rolls it upward from the bass like a harp. lh: left-hand notes, lhDur their length.
  P.chord = (t, rh, v, dur, o) => {
    o = o || {};
    const lh = o.lh || [], all = [...lh.map(m => [m, o.lhDur || dur, .9, true]), ...rh.map(m => [m, dur, 1, false])].sort((a, b) => a[0] - b[0]);
    all.forEach(([m, d, w, left], k) => {
      const top = k === all.length - 1, off = o.spread ? k * o.spread * (.8 + .4 * P.rr()) : left ? -.002 + .005 * P.rr() : top ? .002 * P.rr() : .004 + .002 * k + .004 * P.rr();
      P.note(t + Math.max(0, off), m, v * w * (top ? 1.05 : left ? 1 : .88 + .08 * P.rr()), Math.max(.08, d - off), o);
    });
  };
  // everything stops (a damper still to land as well), and the pedal comes up: any pedal changes still to come are
  // dropped, so a player that stops and starts again somewhere else begins from a quiet piano with the pedal up
  P.stopAll = t => {
    if (!fin(t)) t = ac.currentTime;
    for (const rec of P.live) { rec.vca.gain.cancelScheduledValues(t); rec.vca.gain.setTargetAtTime(0, t, .03); stopAt(rec.srcs, t + .3); for (const s of [rec.chuck, rec.thud && rec.thud.s]) if (s) stopAt([s], t + .3); }
    P.live = []; P.held = []; P.gone = 0; P.ring = {};
    P.pedal = false; resGate.gain.cancelScheduledValues(t); resGate.gain.setTargetAtTime(0, t, .03);
  };
  // (the strings ringing in sympathy carry on for up to 2 s after the notes stop)
  P.dispose = t => retire(ac, P, t, 2.5, () => post.disconnect());
  return P;
}
// Build the bank ahead of time, nearest middle C first; with a budget (ms) it stops early and returns false, so a
// page can call it again on the next idle moment. Returns true once every key in [lo, hi] is built.
function warmPiano(budgetMs, lo, hi) {
  lo = lo || 28; hi = hi || 96;
  const clock = typeof performance !== 'undefined' ? performance : Date, t0 = clock.now();
  const todo = []; for (let m = lo; m <= hi; m++) if (!PIANO.has(m)) todo.push(m);
  todo.sort((a, b) => Math.abs(a - 62) - Math.abs(b - 62));
  for (const m of todo) { if (budgetMs != null && clock.now() - t0 > budgetMs) return false; pianoNote(m); }
  return true;
}
// how much of [lo, hi] warm has built, 0 to 1, for a page to show while it waits
function pianoProgress(lo, hi) { lo = lo || 28; hi = hi || 96; let n = 0; for (let m = lo; m <= hi; m++) if (PIANO.has(m)) n++; return n / Math.max(1, hi - lo + 1); }

// ===================== nylon-string guitar =====================
// What the measurements of a recorded classical guitar showed, and what this guitar does about each:
//  - Each overtone of a plucked string fades at its own steady rate, faster the higher it is: about 6 dB a second at
//    400 Hz on the wound bass strings, 20 dB a second at 1 kHz on the trebles, 100 to 200 above 5 kHz. The wound
//    strings and the notes fretted high up the neck lose their upper overtones fastest. GTR_CAL.dr holds the rates
//    measured on each recorded note, from 100 Hz to 12.8 kHz.
//  - The body takes energy from the strings fastest at its main resonance, the top plate breathing near 200 Hz: an
//    overtone within about 20 Hz of it fades two to six times faster than its neighbours (GTR_PULL). G3's
//    fundamental is nearly gone in half a second, as on the recording.
//  - No overtone on the recording fades smoothly: each wobbles by about a decibel as it goes, dipping two or three
//    times a second. The plucked string swings two ways at once, across the top and along it, and the two are a hertz
//    or two apart, so they beat. The swing across drives the bridge harder: it is the louder one and fades a little
//    faster. Below 300 Hz the overtones hardly wobble, and here they hardly beat.
//  - On the treble strings, each overtone below 2 kHz starts about 2 dB above the steady fade it settles into within
//    the first tenth of a second (a fifth of it is gone at once), and the overtones at the top's resonance near
//    190 Hz start up to 10 dB above it: they hand most of their energy to the body at once (GTR_QUICK).
//  - Where the finger plucks the string decides which overtones start strong: GTR_CAL.lv holds the attack levels
//    measured on each recorded note, dips and all.
//  - Letting go of the string knocks the body. Between the overtones, in the first tenth of a second, the recording
//    has a thud that is strongest at the top's resonance near 200 Hz and in the air of the box near 100 Hz (hardest
//    from F#4 to B4, by about 10 dB), falling away above 500 Hz to a faint click, and gone in 0.03 to 0.15 s; and
//    almost nothing under 60 Hz, where the body hardly radiates.
//  - The strings are a little stiff, so the overtones run slightly sharp: the trebles most, and more as a finger
//    shortens the string (each fret up adds about 12%). GTR_CAL.B holds each recorded note's stiffness.
//  - Six strings, and each sounds one note at a time: a new pluck on a string stops what it was playing, while the
//    other strings ring on until their note is let go.
//  - A fretted note's pitch wanders while it rings, as the finger's pressure on the string changes: by up to 5 or 10
//    cents in the first half second on the recording, and an open string's by a cent or two.
// The recording has one strength of pluck, so how the tone changes with force is not measured here: a harder pluck
// is a little brighter and starts a few cents sharp, as nylon strings do, by modest amounts.
// The bank keeps two takes per key (the player never plucks the same way twice), each a 1 s head at the playing
// context's rate with every overtone and a tail at half that rate with the ones still ringing (below 4.5 kHz), joined
// the way the piano's are.
const GTR_CAL = {
  // notes measured: the recording's, every one to three semitones from B1 (its D5 sounds D#5, and is used as that)
  notes: [35, 38, 40, 42, 44, 45, 47, 49, 50, 52, 54, 55, 57, 59, 61, 63, 64, 66, 68, 69, 71, 73, 75, 76, 78, 79, 80, 81, 82],
  // attack level of overtones 1..64, in 1.5 dB steps below the note's strongest one (letter index in A-Za-z0-9+/);
  // past the last one measured (14 kHz) falling 18 dB an octave; above 1.5 kHz corrected for how the measurement reads
  // a quickly fading overtone (calibration/README.md)
  lv: ['XJAEJJKKKQLZRNRNTSSTbaZZZagYVdaabidfXcYjjjifippmomjokninx1zstrsv', 'NHAGFMIMAQWTPSPSVQYXVcakbehdeiegjlinnlhjmlrx0styyvuqx43wzztvz32y',
    'LBABEHOJJIMIJcZTVPSRRXVaOVaUQXdYYVXTaboidfeqxz3sjnm3uvoupoo4w43v', 'LACIKINZVXSZXbXVgjdbXYcYekpjroupot4z33332952899wux12825y79968///',
    'DAONMMROQZbddbZgYVcfgbgaZmflnqomimjenoghpmfpuyx0xx41z00z2379+8/9', 'FAHLGGOTTVYWRQTaaldidelmww4s1usqssokkddhifhlkingomlklty1uwz00577',
    'DAEGEKIEKTKKVTSSYYchcdcecWXWWcaccfjhcdcgejfifkjlkkuptutrmijmoqpj', 'DBCAIHGUOPJRNNQYTWWXifbfiZZdbXcgZcfcfjjoingdeqrxsiqkow1vwrxz2764',
    'CAEHIIJTOTbaXXcTYTYhdkfeYchoegnnjjedhheibfhccdikfrrolqvnmqokhpfm', 'BCFAFCINCGEFLNMJTOSSXPRSUWXQTRTYVXffcgjigkgoilkneejnikfbdegefjif',
    'AEGPQZSYghdddoqpjq2kfffgXdfopky4+8+///+//+7//////9////+///+9+451', 'AGKNKUVTVjgghfceZhoonecffhhgekrpnxs5y//40rvqsonrvygpmmlkqv111111',
    'AJEILKCEELIQPQMQSMSURTUTXSSWZUXScQUabXTbRPZRiXUbWbXXYYYZYYYYZZZZ', 'CBACIBKOLPIHDQLLRXSSSUZYembdcbhcXYgcZbYWfk6txv12tvuy22zvvsollkll',
    'ACCFJMIKITUPNQcUZbdkcZbdiekivplmknntnmpnsornmmlmllmmlmnmnmqwwwwx', 'EAENEFFTJUXUTQTNSXZfYTWSbgabdhaccejhkvcvjjiijjkvkuuixxxyyyzzzz00',
    'ABBGHEEEHEMPRJLHEEKLKPPPZTTPUNQNSOYadbYdcdecffecfgkkllllmmmnnnoo', 'BAELFHGVFPLMNNKMRWVTRYURJPMTRTSUUVWZYZZZZacjjkklllmmmnnnoooopppq',
    'ACKJDKLGTFTQJVMKTURRPPZTTZSOXQYUUVUVUVWddeeeffggghhhiiijjjkkkkll', 'AIQKGNPTQcaZVVgmmfqhfgVYXmlmopopnoturwwxxxyyzzz00011122233344445',
    'HAHFIJKQNVWUPQUUVOQWZZUTVZbcccdcdjkkllmmnnnoopppqqqrrrsssttttuuu', 'ABKFGTMLQVNTPNTUSUZTRXbXXWZZXfghhiijjkkkllmmmnnooopppqqqrrrrssst',
    'ASNQYXYYaWYdhXemdkhp0011y56778899++/////////////////////////////', 'AKGOUabhWfbrpg8vltnttttv44566778899++///////////////////////////',
    'CALSNJNQQQQTSYQTcVTTVWgghiijkkllmmnnooppqqqrrssstttuuuvvvwwwwxxx', 'DHECAHMGMTVUkgsollmnttuvwwxyyzz011222334455566777888999+++//////',
    'KEJANMJRNRPcfageghhnoppqrssttuvvwwxxyyzzz00111223334445555666777', 'AALHESILJMOWhZXYWVghijkklmmnooppqqrrssttuuuvvwwwxxxyyyzzz0000111',
    'AEOPMULUURUdTadbclmnopqqrsstuuvvwwxxyyzz000112223334445556666777'],
  // how fast the overtones fade without the body's pull, dB/s at 100, 200, 400 ... 12800 Hz (a smooth curve through
  // each note's measured overtones, carried on along its slope past them), then corrected until this guitar's notes,
  // measured the same way, fade as fast as the recording's after the first 0.3 s (calibration/README.md)
  dr: [[1, 2.8, 8.3, 21, 59, 117, 303, 749], [3.2, 4, 6.4, 15.7, 43, 130, 489, 842], [3.5, 3, 5.1, 10.5, 26, 143, 720, 900],
    [18.1, 13.3, 6.3, 15.1, 33, 89, 320, 772], [12.9, 6.8, 6.2, 10.5, 30, 151, 852, 852], [5.2, 4.7, 5.6, 14.1, 19.1, 59, 238, 880],
    [4.8, 4.7, 5.7, 12.9, 19.5, 57, 304, 900], [4.8, 7.2, 12, 10.9, 23, 63, 103, 257], [5.3, 5.8, 7.6, 8.1, 15.4, 47, 169, 613],
    [12.1, 8.5, 7.8, 10.9, 13.6, 42, 138, 580], [3.4, 4.7, 6.9, 11.3, 39, 25, 139, 323], [8.7, 8.7, 10.1, 15.9, 23, 88, 330, 900],
    [10.2, 8.6, 8.6, 12.1, 32, 117, 519, 890], [3.9, 5.6, 8.5, 14.2, 28, 71, 224, 617], [8.6, 8.9, 9.7, 13.2, 36, 75, 252, 716],
    [7.5, 8.1, 8.8, 12.1, 34, 58, 223, 821], [21, 19.3, 17.7, 19.4, 28, 34, 124, 366], [4.4, 6.4, 9.2, 14.4, 30, 55, 221, 477],
    [15.3, 17.2, 18.8, 23, 33, 65, 173, 434], [4.4, 7.7, 13.7, 24, 44, 74, 149, 278], [11.5, 14.2, 17.5, 23, 35, 58, 161, 434],
    [8.6, 12.5, 18.3, 26, 42, 95, 197, 425], [7.7, 13.7, 25, 43, 77, 72, 193, 313], [86, 65, 49, 38, 41, 82, 179, 502],
    [9.7, 15.2, 25, 37, 64, 98, 214, 498], [3.8, 6.8, 12.6, 22, 42, 77, 214, 392], [11.8, 16.9, 23, 35, 53, 92, 191, 439],
    [8.9, 13.7, 21, 31, 51, 93, 261, 603], [29, 35, 42, 50, 64, 98, 200, 433]],
  // stiffness (B in f_k = k f1 sqrt(1 + B k^2))
  B: [4.9e-5, 3.5e-5, 3e-5, 3.9e-5, 4.5e-5, 1.5e-5, 2.1e-5, 2.9e-5, 1.7e-5, 1e-5, 5.1e-6, 1.3e-4, 1.7e-4, 7.1e-5, 6.7e-5, 1.1e-4, 3.4e-5,
    4e-5, 8.2e-5, 2.4e-4, 8.1e-5, 9.9e-5, 1.2e-4, 2.3e-4, 1.9e-4, 1.9e-4, 8.1e-5, 4.1e-4, 3.4e-4],
};
const GLV = GTR_CAL.lv.map(s => Array.from(s, ch => -1.5 * B64.indexOf(ch)));
// the measured notes either side of m, and how far m is from the lower one to the upper
function gtrNear(m) {
  const N = GTR_CAL.notes; let i = 0;
  while (i < N.length - 2 && N[i + 1] <= m) i++;
  return [i, clamp((m - N[i]) / (N[i + 1] - N[i]), 0, 1)];
}
// the attack level of overtone k of note m, dB below the strongest
function gtrLevel(m, k) {
  const [i, u] = gtrNear(m), j = Math.min(k, 64) - 1, L = lerp(GLV[i][j], GLV[i + 1][j], u);
  return k <= 64 ? L : L - 18 * Math.log2(k / 64);
}
// how fast an overtone at f Hz of note m fades without the body's pull (dB/s), rates blended on a log scale
function gtrFade(m, f) {
  const [i, u] = gtrNear(m), x = clamp(Math.log2(f / 100), 0, 7), j = Math.min(6, Math.floor(x)), w = x - j;
  const at = row => lerp(Math.log(row[j]), Math.log(row[j + 1]), w);
  return Math.exp(lerp(at(GTR_CAL.dr[i]), at(GTR_CAL.dr[i + 1]), u));
}
// the body's pull: how many times faster an overtone at f fades for being near the top's resonance. Fitted to the
// recording's overtones between 150 and 300 Hz: [extra, centre Hz, half width Hz] (capped at six times, as only two of
// them sat within 10 Hz of the centre)
const GTR_PULL = [3.5, 203, 13];
const gtrPull = f => 1 + GTR_PULL[0] / (1 + Math.pow((f - GTR_PULL[1]) / GTR_PULL[2], 2));
const gtrB = m => { const [i, u] = gtrNear(m); return Math.exp(lerp(Math.log(GTR_CAL.B[i]), Math.log(GTR_CAL.B[i + 1]), u)); };
// The body hardly radiates below the resonance of the air in the box, near 100 Hz. The overtones and the knock are set
// from what the recording measured, so that is in them already; but the start of a note, hundreds of overtones and
// modes all setting off at once, has a low rumble of its own, which a real body would not give off (it put 10 dB more
// than the recording below 90 Hz into a bossa batida). So every take and knock goes through a gentle high-pass (Hz, Q,
// sections), fitted so that what is left below 56 Hz comes and goes as on the recording, and each overtone and mode is
// raised by as much as it takes from them at their own frequency.
const GTR_RADIATE = [70, Math.SQRT1_2, 1];
const gtrRadiate = f => { const x2 = Math.pow(f / GTR_RADIATE[0], 2); return Math.pow(x2 / Math.hypot(1 - x2, Math.sqrt(x2) / GTR_RADIATE[1]), GTR_RADIATE[2]); };
const gtrRadiated = (y, sr) => { for (let i = 0; i < GTR_RADIATE[2]; i++) filt(y, biq('hp', GTR_RADIATE[0], GTR_RADIATE[1], sr)); return y; };
// The two swings: how loud the swing along the top is against the one across it, for a pluck at 45 degrees (times the
// tangent of the pluck's angle), and how much faster and slower each fades than the overtone's measured rate
const GTR_ALONG = .18, GTR_FAST = 1, GTR_SLOW = .9;
// The quick part: the share of each overtone's pluck that is gone within the first tenth of a second (by note, then
// by frequency, plus the overtones at the top's resonance, on the treble strings only: a wound bass string's overtone
// there is pulled as hard but starts no higher), and how many times faster than the rest it fades
const GTR_QUICK = [[47, 0], [55, .15], [64, .2], [82, .2]], GTR_QUICK_F = [[1000, 1], [3000, .35]], GTR_QUICK_BODY = [.5, 192, 15], GTR_Q = 6;
const gtrQuick = (m, f) => Math.min(.85, curve(GTR_QUICK, m) * curve(GTR_QUICK_F, f) +
  curve([[47, 0], [55, 1]], m) * GTR_QUICK_BODY[0] / (1 + Math.pow((f - GTR_QUICK_BODY[1]) / GTR_QUICK_BODY[2], 2)));
let GTR_SR = 44100;
// every take peaks at GTR_PEAK, as the recording's notes all do
const GTR_HEAD = 1, GTR_XF = .15, GTR_TAIL_TOP = 4500, GTR_TAKES = 2, GTR_PEAK = .5;
const GTR = new Map(), GKNOCK = new Map();
function gtrRate(sr) { if (sr && sr !== GTR_SR) { GTR_SR = sr; GTR.clear(); GKNOCK.clear(); } return GTR_SR; }
// how long each key's take lasts (s): about as long as the recording's
const gtrLen = m => curve([[35, 5.5], [50, 5], [62, 3.6], [74, 2.4], [88, 1.6]], m);
// The bank entry for one key's take: { m, f1, len, head, sr, tail, tailSR }, like the piano's
function gtrNote(m, take) {
  take = take || 0;
  const key = m * 8 + take; let o = GTR.get(key); if (o) return o;
  const r = mulberry32(hash(m, take, 1959, 7)), B = gtrB(m), len = gtrLen(m);
  // each take a cent or so off true, as a fretted note is: the finger's pressure stretches the string
  const f1 = mtof(m) * Math.pow(2, .9 * gauss2(r) / 1200);
  const t0 = GTR_HEAD - GTR_XF, tsr = GTR_SR / 2, head = new Float32Array(Math.floor(Math.min(len, GTR_HEAD) * GTR_SR)), tail = new Float32Array(Math.max(0, Math.floor((len - t0) * tsr)));
  // the angle the finger pulls the string at, from straight across the top: how the two swings share the pluck
  const sw = GTR_ALONG * Math.tan(.45 + .5 * r());
  for (let k = 1; k <= 160; k++) {
    const fk = f1 * k * Math.sqrt(1 + B * k * k); if (fk > 15000) break;
    const L = gtrLevel(m, k) + 1.5 * gauss2(r); if (L < -90) continue;
    const a = dB(L) / gtrRadiate(fk), rate = gtrFade(m, fk) * Math.exp(.12 * gauss2(r)) / 8.686 * gtrPull(fk), ph = 6.283 * r(), qs = gtrQuick(m, fk), b = a * (1 - qs);
    // the swing along the top is a hertz or two apart, so the two beat (below 300 Hz hardly at all); it reaches the
    // microphone by another way through the body, so it arrives in its own phase
    const s = sw * clamp(fk / 300, .3, 1), cx = 1 / (1 + s), sx = s / (1 + s);
    const df = (r() < .5 ? -1 : 1) * (.7 + 1.4 * r()) * Math.sqrt(fk / 440), ph2 = 6.283 * r();
    for (const [amp, tau, f, p] of [[b * cx, 1 / (rate * GTR_FAST), fk, ph], [b * sx, 1 / (rate * GTR_SLOW), fk + df, ph2], [a * qs, 1 / (rate * GTR_Q), fk, ph]]) {
      if (!amp) continue;
      addSine(head, GTR_SR, f, amp, tau, p);
      if (fk < GTR_TAIL_TOP && tau * 9.2 > t0) addSine(tail, tsr, f, amp, tau, p, t0);
    }
  }
  // the string leaves the finger over a millisecond or two (the heavy bass strings slowest)
  const at = Math.floor(clamp(.0022 - .00005 * (m - 40), .0007, .0022) * GTR_SR);
  for (let i = 0; i < at; i++) head[i] *= .5 - .5 * Math.cos(Math.PI * i / at);
  const xh = Math.floor(GTR_XF * GTR_SR), xt = Math.floor(GTR_XF * tsr);
  if (tail.length) {
    for (let i = 0; i < xh; i++) head[head.length - xh + i] *= 1 - i / xh;
    for (let i = 0; i < xt && i < tail.length; i++) tail[i] *= i / xt;
    fadeEnd(tail, Math.floor(.4 * tsr));
  } else fadeEnd(head, Math.floor(.3 * GTR_SR));
  gtrRadiated(head, GTR_SR); gtrRadiated(tail, tsr);
  const g = GTR_PEAK / (peakOf(head) || 1);
  for (const y of [head, tail]) for (let i = 0; i < y.length; i++) y[i] *= g;
  o = { m, f1, len, head, sr: GTR_SR, tail, tailSR: tsr };
  GTR.set(key, o); return o;
}
// The pluck's knock: the body's own modes, struck as the string is let go. Measured on the recording's notes over the
// first 60 ms, in dB per Hz under the note's peak: below 200 Hz under each note's fundamental, by register (a row every
// six semitones from E2, from the recorded notes around each: calibration/gtr_knock_low.py), and above it between the
// overtones of the notes from A3 up, the same for every note. Each mode dies as fast as the knock does at its
// frequency, 0.03 to 0.15 s.
const GTR_KNOCK_F = [56, 63, 71, 79, 89, 100, 112, 126, 141, 159, 178, 200, 224, 252, 283];
const GTR_KNOCK_LO = [
  [40, [-72, -68, -67, -58, -53, -38, -40, -52, -45, -46, -46, -39, -40, -43, -46]],
  [43, [-72, -68, -64, -58, -53, -38, -40, -52, -45, -46, -46, -39, -40, -43, -46]],
  [46, [-73, -78, -69, -64, -53, -38, -40, -52, -45, -46, -46, -39, -40, -43, -46]],
  [49, [-80, -76, -70, -64, -56, -36, -40, -52, -45, -46, -46, -39, -40, -43, -46]],
  [52, [-62, -66, -62, -57, -60, -40, -44, -52, -45, -46, -46, -39, -40, -43, -46]],
  [55, [-74, -72, -70, -66, -60, -40, -46, -49, -50, -46, -46, -39, -40, -43, -46]],
  [58, [-62, -62, -60, -58, -54, -41, -50, -57, -58, -52, -46, -39, -40, -43, -46]],
  [61, [-78, -78, -78, -77, -74, -49, -53, -55, -55, -50, -43, -36, -54, -43, -46]],
  [64, [-82, -79, -74, -70, -59, -38, -45, -48, -50, -46, -42, -36, -50, -39, -36]],
  [67, [-68, -62, -58, -52, -44, -28, -34, -38, -40, -36, -28, -22, -34, -33, -36]],
  [70, [-78, -82, -86, -82, -62, -38, -42, -44, -44, -38, -31, -24, -38, -36, -39]],
  [73, [-77, -77, -77, -77, -76, -65, -58, -55, -53, -49, -42, -38, -52, -51, -48]],
  [76, [-78, -73, -72, -68, -64, -54, -58, -59, -60, -56, -44, -32, -42, -39, -41]],
  [79, [-75, -74, -73, -71, -71, -44, -47, -48, -48, -43, -36, -30, -41, -44, -44]],
  [82, [-80, -80, -80, -80, -78, -64, -68, -62, -60, -52, -44, -36, -48, -44, -48]]];
const GTR_KNOCK_HI = [[178, -38], [224, -40], [283, -46], [356, -46], [449, -52], [566, -62], [800, -65], [1131, -65.5], [1425, -67.5], [1796, -70.5],
  [2263, -72.5], [2851, -73], [3592, -77], [4525, -84], [5702, -83], [7184, -85], [9051, -89], [12000, -91], [16000, -90]];
const GTR_KNOCK_TAU = [[56, .040], [63, .040], [71, .044], [79, .052], [89, .062], [100, .145], [112, .062], [126, .025], [141, .023], [159, .023], [178, .024], [200, .024], [224, .020], [252, .022], [283, .026], [600, .027], [1000, .029], [1400, .028], [1600, .033], [2000, .047], [4000, .042], [7000, .030], [11000, .022], [16000, .016]];
// The wound bass strings leave the finger more slowly and the thumb is softer, so their knock has much less top:
// between the overtones of the recording's notes up to B2, 4 to 6 dB less at 1.5 to 3 kHz and 15 to 20 dB less above
// 5 kHz than the trebles' (dB, by frequency), easing off by G3
const GTR_KNOCK_SOFT = [[700, 0], [1400, -4], [2800, -6], [5600, -15], [11300, -18]];
function gtrKnockPSD(f, m) {
  if (f >= 283) return curve(GTR_KNOCK_HI, f) + curve(GTR_KNOCK_SOFT, f) * curve([[46, 1], [55, 0]], m);
  const row = j => curve(GTR_KNOCK_LO.map(([n, v]) => [n, v[j]]), m);
  return curve(GTR_KNOCK_F.map((q, j) => [q, row(j)]), f);
}
let GBODY = null;
function gtrBody() {
  if (GBODY) return GBODY;
  const r = mulberry32(hash(1932)); GBODY = [];
  for (let f = 45; f < 17500;) { const df = 6 + .05 * f; GBODY.push([f + .8 * df * (r() - .5), df, curve(GTR_KNOCK_TAU, f) * Math.exp((f < 300 ? .05 : .2) * gauss(r))]); f += df; }
  return GBODY;
}
// a register every six semitones from E2, three takes each
const gtrReg = m => clamp(Math.round((m - 40) / 3), 0, 14);
function gtrKnock(reg, take) {
  const key = reg * 4 + take; let y = GKNOCK.get(key); if (y) return y;
  const sr = GTR_SR, m = 40 + 3 * reg, rr = mulberry32(hash(93, reg)), rt = mulberry32(hash(94, reg, take)), T = .06;
  y = new Float32Array(Math.floor(.6 * sr));
  const modes = gtrBody();
  let a0p = 0, a0d = 0, t1p = 0, t1d = 0;
  for (const [f, df] of modes) {
    if (f >= 92 && f <= 116) { a0p += Math.pow(10, gtrKnockPSD(f, m) / 10) * df; a0d += df; }
    if (f >= 190 && f <= 218) { t1p += Math.pow(10, gtrKnockPSD(f, m) / 10) * df; t1d += df; }
  }
  const bodyList = [...modes.filter(([f]) => !(f >= 92 && f <= 116) && !(f >= 190 && f <= 218))];
  if (a0d) bodyList.push([103.5, a0d, .135, a0p / a0d]);
  if (t1d) bodyList.push([207.0, t1d, .034, t1p / t1d]);
  for (const [f, df, tau, pLin] of bodyList) {
    if (f > sr * .45) break;
    // a mode's share of the first 60 ms, so that the sum has the measured level there; above 200 Hz, where there are
    // many to a band, each takes a random share of it (the same for every take of the register), but below, where
    // there are only two or three, chance could leave a band several dB off, so there each takes its share exactly.
    // Each mode starts at its peak, as a body's sound does when a steady pull on it lets go: started at a random
    // phase, a mode leaves a low thud of its own under it (up to 10 dB over the recording's at 71 Hz)
    const P = pLin != null ? pLin : Math.pow(10, gtrKnockPSD(f, m) / 10), w = tau / (2 * T) * (1 - Math.exp(-2 * T / tau)), ray = Math.hypot(gauss(rr), gauss(rr)) / Math.SQRT2;
    const mix = (f < 283 ? 1 : ray) * Math.exp(.12 * gauss(rt));
    addSine(y, sr, f, Math.sqrt(2 * P * df / w) * mix / gtrRadiate(f), tau, rt() < .5 ? Math.PI / 2 : -Math.PI / 2);
  }
  for (let i = 0; i < y.length; i++) y[i] *= 1 - Math.exp(-i / sr / .002);
  gtrRadiated(y, sr);
  GKNOCK.set(key, y); return y;
}
// Velocity v is the pages' 0..1 scale and v = .5 the recording's pluck. Loudness follows the pages' curve; a harder
// pluck is brighter above 2 kHz (up to 6 dB at full force, 8 dB darker at the softest) and starts sharp, settling
// within a tenth of a second (about 1 cent at v = .5, 4 at full force).
const gtrGain = v => v * (.35 + .65 * v);
const gtrShelf = v => v >= .5 ? 6 * Math.pow((v - .5) / .5, 1.2) : -8 * (.5 - v) / .5;
const gtrGlide = v => .0007 * Math.pow(v / .5, 2);
// how quickly a finger stops a string (s): the heavy bass strings take longest
const gtrDamp = m => curve([[40, .07], [52, .05], [64, .035], [80, .025]], m);
// the strings, low to high, in standard tuning
const GTR_OPEN = [40, 45, 50, 55, 59, 64];

// A guitar for one AudioContext. opt: out (where its sound goes; default the speakers; it is one channel, as the
// recording is), seed, log (an array that gets every note played: its m, s (string), v, t and cuts, the [time, time
// constant] of each stop, for replaying the same performance elsewhere).
function createGuitar(ac, opt) {
  opt = opt || {};
  const out = opt.out || ac.destination, seed = opt.seed == null ? 1 : opt.seed;
  if (!GTR.size) gtrRate(bankRate(ac.sampleRate));
  const g = v => { const n = ac.createGain(); n.gain.value = v; return n; };
  const bus = g(.968), body = ac.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 1400; body.Q.value = .9; body.gain.value = 1.0; bus.connect(body); body.connect(out);
  const G = { ac, out: bus, rr: mulberry32(hash(seed, 53)), str: [null, null, null, null, null, null], live: [], last: {} };
  const play = (arr, sr, at, to, gain) => {
    const s = ac.createBufferSource(); s.buffer = toBuf(ac, arr, sr);
    if (gain == null) s.connect(to); else { const e = g(gain); s.connect(e); e.connect(to); release([s], [e]); }
    s.start(at); return s;
  };
  const stopAt = (srcs, t) => { for (const s of srcs) try { s.stop(t); } catch (e) { /* already stopped */ } };
  const cut = (rec, t, tau) => { rec.vca.gain.cancelScheduledValues(t); rec.vca.gain.setTargetAtTime(0, t, tau); rec.end = Math.min(rec.end, t + tau * 9); stopAt(rec.srcs, rec.end); rec.cuts.push([t, tau]); };
  // which string plays m: the highest one that reaches it, so the hand stays near the nut, unless a note struck at
  // the same moment has it already; then the next one down
  G.pick = (m, t) => {
    for (let s = 5; s >= 0; s--) {
      if (GTR_OPEN[s] > m && s) continue;
      const c = G.str[s]; if (c && Math.abs(c.t - t) < .03) continue;
      return s;
    }
    return 0;
  };
  // a note: t start, m MIDI, v velocity 0..1, dur seconds before the finger stops the string. o: string (0 low E to
  // 5 high E), thumb (the flesh of the thumb, rounder and darker), gain, take.
  G.note = (t, m, v, dur, o) => {
    o = o || {};
    if (!door(G, t, m, v, dur)) return null;
    m = fold(G, Math.round(m), 35, 88); v = clamp(num(v, .6), 0, 1); dur = num(dur, .03);
    const s = o.string == null ? G.pick(m, t) : clamp(Math.round(o.string), 0, 5), prev = G.str[s];
    // a new pluck on a sounding string stops it within a few ms
    if (prev && prev.end > t) cut(prev, t, .006);
    // never the same take twice running on one key
    const take = o.take != null ? ((Math.round(o.take) % GTR_TAKES) + GTR_TAKES) % GTR_TAKES : G.last[m] == null ? Math.floor(G.rr() * GTR_TAKES) : (G.last[m] + 1) % GTR_TAKES; G.last[m] = take;
    const n = gtrNote(m, take), vca = g(gtrGain(v) * (o.gain == null ? 1 : o.gain)), sg = gtrShelf(v) - (o.thumb ? 4 : 0);
    let last = vca;
    if (Math.abs(sg) > .3) { const sh = ac.createBiquadFilter(); sh.type = 'highshelf'; sh.frequency.value = 2000; sh.gain.value = sg; vca.connect(sh); last = sh; }
    last.connect(bus);
    // the head starts sharp and settles, and the finger on the fret moves the pitch a few cents while the note rings
    // (an open string hardly moves); the tail joins where the head's own clock has got to by then
    const gl = gtrGlide(v), tg = .1, wd = m > GTR_OPEN[s] ? 4 : 1.2, w0 = wd * gauss2(G.rr), w1 = .6 * wd * gauss2(G.rr), tw = .3 + .4 * G.rr();
    const bend = src => {
      src.playbackRate.setValueAtTime(1 + gl, t); src.playbackRate.setTargetAtTime(1, t, tg);
      src.detune.setValueAtTime(w0, t); src.detune.setTargetAtTime(w1, t, tw); return src;
    };
    const u = GTR_HEAD - GTR_XF, ahead = gl * tg * (1 - Math.exp(-u / tg)) + Math.LN2 / 1200 * (w1 * u + (w0 - w1) * tw * (1 - Math.exp(-u / tw)));
    const h = ac.createBufferSource(); h.buffer = toBuf(ac, n.head, n.sr); bend(h).connect(vca); h.start(t);
    const srcs = [h, ...(n.tail.length ? [bend(play(n.tail, n.tailSR, t + u - ahead, vca))] : []),
      play(gtrKnock(gtrReg(m), Math.floor(G.rr() * 3)), GTR_SR, t, vca, GTR_PEAK * (.85 + .3 * G.rr()))];
    release(srcs, last === vca ? [vca] : [vca, last]);
    const rec = { m, s, v, t, end: t + n.len, vca, srcs, cuts: [] };
    // (live: until over by the context's clock, not by this note's time, so stopAll reaches the notes a scheduler has
    // handed over ahead of it)
    G.str[s] = rec; G.live = G.live.filter(x => x.end > ac.currentTime); G.live.push(rec); if (opt.log) opt.log.push(rec);
    cut(rec, t + Math.max(.03, dur), gtrDamp(m));
    return rec;
  };
  // several strings at once. spread: seconds between one string and the next (a pinch of the fingers by default, a
  // few ms; a strum, 15 to 40), dir: 1 sweeps from the low strings up (a downstroke), -1 from the high ones down.
  // Each note takes the highest string that reaches it and isn't taken, from the top note down.
  G.chord = (t, ms, v, dur, o) => {
    o = o || {};
    const sp = o.spread == null ? .006 : o.spread, dir = o.dir || 1, taken = new Set(), pairs = [];
    for (const m of [...ms].sort((a, b) => b - a)) {
      let s = 5; while (s > 0 && (GTR_OPEN[s] > m || taken.has(s))) s--;
      taken.add(s); pairs.push([s, m]);
    }
    pairs.sort((a, b) => dir * (a[0] - b[0]));
    pairs.forEach(([s, m], i) => {
      const off = i * sp * (.75 + .5 * G.rr());
      G.note(t + off, m, v * (.92 + .1 * G.rr()) * (i === 0 && o.accent ? 1.1 : 1), Math.max(.03, dur - off), Object.assign({}, o, { string: s }));
    });
  };
  G.stopAll = t => { if (!fin(t)) t = ac.currentTime; for (const rec of G.live) cut(rec, t, .02); G.live = []; G.str = [null, null, null, null, null, null]; };
  G.dispose = t => retire(ac, G, t, .5, () => { bus.disconnect(); body.disconnect(); });
  return G;
}
// Build the bank ahead of time, nearest the middle of the neck first; with a budget (ms) it stops early and returns
// false, so a page can call it again on the next idle moment. Returns true once every key in [lo, hi] is built.
function warmGuitar(budgetMs, lo, hi) {
  lo = lo || 40; hi = hi || 83;
  const clock = typeof performance !== 'undefined' ? performance : Date, t0 = clock.now();
  const todo = []; for (let m = lo; m <= hi; m++) for (let k = 0; k < GTR_TAKES; k++) if (!GTR.has(m * 8 + k)) todo.push([m, k]);
  todo.sort((a, b) => Math.abs(a[0] - 57) - Math.abs(b[0] - 57));
  for (const [m, k] of todo) { if (budgetMs != null && clock.now() - t0 > budgetMs) return false; gtrNote(m, k); }
  return true;
}
// how much of [lo, hi] warm has built, 0 to 1
function gtrProgress(lo, hi) { lo = lo || 40; hi = hi || 83; let n = 0; for (let m = lo; m <= hi; m++) for (let k = 0; k < GTR_TAKES; k++) if (GTR.has(m * 8 + k)) n++; return n / Math.max(1, (hi - lo + 1) * GTR_TAKES); }

// ===================== brass and woodwinds =====================
// What the measurements of recorded players showed (calibration/wind_env.py, on the tonejs-instruments trumpet,
// french horn, trombone, tuba, flute, clarinet and alto saxophone, all CC BY 3.0), and what these winds do about each:
//  - A held note is a steady tone: its harmonics sit exactly in tune with each other and each keeps its level, give
//    or take a decibel or two, while the player holds the note. WIND_CAL holds every recorded note's harmonic levels
//    over its first 1.5 s (the part of a note a phrase uses: held for five seconds, the recorded trumpet sags and
//    darkens, 5 dB down and its 5th harmonic 10 dB darker by 2 s), and the shape of its wave (where each harmonic
//    peaks against the fundamental, which gives a brass note its buzz), wherever the recording held it steady.
//  - Louder is brighter, much more than it is louder. On the recorded trumpet, for each decibel the fundamental grew
//    the 2nd harmonic grew about 1.3, the 4th 2.6 and the 6th to the 10th about 3: a soft note is nearly a pure tone,
//    a loud one the blare of a brass band. Each note here is three waves, soft, medium and loud, made with the same
//    phases so they add without cancelling, and how hard the note is blown at each instant crossfades them: an attack
//    blooms from dark to bright, a crescendo brightens as it grows, a note darkens as it dies away.
//  - Attacks take from 10 ms (the sax) to 50 ms and more (the horn, the clarinet's upper harmonics); the trumpet's and
//    tuba's tongued attacks overshoot the level they settle to by 2 to 5 dB, and a brass note starts a little flat as
//    the lips find it.
//  - Nobody holds a pitch dead still: it wanders a few cents, and the flute and trumpet sang with vibrato (5 to 6
//    times a second, 10 to 20 cents). Breath hisses under the tone, its strongest octave 30 to 45 dB under it: near
//    2 kHz on the flute and the sax, lower on the brass, across the range on the clarinet.
//  - A section is several players a few cents apart, each a few milliseconds early or late, each with their own breath.
// Marching bands need some instruments nobody recorded here, made from the nearest ones by their sizes: the
// mellophone (a bell-front horn, between the horn and the trumpet), the baritone (half a tuba, with a trombone's
// edge), the piccolo (half a flute, so a flute's note an octave down) and the tenor sax (an alto half as big again, so
// an alto's note a fifth up). The sousaphone is the tuba.
const WIND_CAL = {
  trumpet: {
    notes: [53, 57, 60, 63, 65, 67, 70, 74, 77, 81, 84],
    lv: ['EAFGEEDEHMOUVVWWXYZcegggjhjknnoqpppqqqrr', 'BDECBAFMQSRTaXacehgfhimnoqoqsssrssssstvu',
      'ABFGEGLTUUYXXdcgkkkmppopoqrrrqssutssvvxu', 'ADGLLROSVcdhkljjnoooorsqqsturrtvvsrtxu',
      'AFEDDFMQPPVXbabhkonmopqnoqtusqrrsr', 'ABEGUWaeijhoosqstssuwuvxxxwzyw',
      'ABDFNUdfghmnlprrsssvvstwv', 'AFJQbeilorprssuvyxwz',
      'BALOWddkmprqosqtr', 'AIMNPabhgiqls',
      'EAIJTQaaghp'],
    ph: ['AQYju26ICYOI.dd.x.......................', 'ABCDECA5rswwoabbaUSTWa..................',
      'AAGFI/u.dTMZQJH7..E1....................', 'A75qn03uspaZHCfl.k.Yn.................',
      'ASYH3lTBu..B0.....................', 'ATbWUj.M..6......Y............',
      'A/9xvZbYW....8A......a...', 'AOH+le..2z6.mt......',
      'ABqcZc...........', 'Aq+ukdvXI62..',
      'AW.........'],
    vib: [5.76, 13.4], noise: [-42.4, -40.7, -41.3, -33.1, -34.4, -42.9, -54.8, -59.8] },
  horn: {
    notes: [36, 39, 43, 50, 53, 57, 60, 74, 77],
    lv: ['uTLFDFBAFHIQRSSVQRXUWXeegdijjggkknosoojk', 'pMEFFEAIIINXZaZUXYcfgihgjjlimnlkkmonoqsr',
      'gEEBFAHPLQNQcWdkhejoptwxyyyyuzxvy10z00zw', 'DAAJSYgcpkutuuuvvwvwxwxxxxxwvwwyyzzyyzz0',
      'DBAHPbnpovwwxy0zz11001zyz011222222333322', 'JAMMYitvsuw412225655587888999989+99+9899',
      'AHQgjqwz14454654476677777688798888888888', 'AQUYgnlu0114588/+/++',
      'ALYZjwuz0y23086+8'],
    ph: ['A.......................................', 'A.......................................',
      'A.......................................', 'A9Bh.q.W.Y..i...........................',
      'A3H61nRZ..9.............................', 'A+.Mi...................................',
      'AsP.DUBF................................', 'AqB.999j........f...',
      'AoA/E.z.y.......y'],
    vib: [0, 0], noise: [-58.6, -47.6, -41.4, -48.1, -58.1, -65.6, -71.8, -73.8] },
  trombone: {
    notes: [37, 39, 41, 44, 46, 48, 50, 51, 53, 56, 58, 60, 61, 62, 63, 65],
    lv: ['EFEEBAAEJIOILOOVQVTQUdcUWfhiihjiojojmnmq', 'BAADDELCCHGIOPTWTTUYaVXdafdgggfihijjkkjk',
      'BBBAEGHIHNRTUZYbhffkfhmjjknpmkmpmlnppopp', 'HFJAIFDFJGHPOMRORTUUZaccdcdfihkkklkmonrr',
      'GBAECLHMNRYUeecfgmfpnpoopppqpqqqqqqqrqqr', 'EDELBACBIHGMIMKOKOPSTTVUUVUZZYcdbZbbfegf',
      'AHIGJORjbckopoqrrsssrrssssstrssrssssttsr', 'EGACBEGKEJJMNROOVUVabXXcagihhlikljonoppq',
      'DAPMRUdZlnonqqrrsssstssststsstttssstssst', 'HAGCHOMOWXYYcfggimimlqprrrtssvvvvvwuwwyy',
      'DAECDDKMKMNRUZUYWfedeffgkhmlmmoloppsrrrs', 'AJHRcehktrtttuvvvvwvvvvwwwvwvvvwvvvwwvvw',
      'FAHbbfolntqtttuuuvuvuuvvvvuvuuuvvvvvvvvv', 'JADKKNRUaagfhklnnnqrqrqpoqstuttvwvvwvwwv',
      'GAJXZgfkonolqtstrsqtuutttttuttsttuuuuu', 'AKPgikprttuvvxxxxyxxxwxxxwxxxxxxxx'],
    ph: ['AIUUhtxADFBNbfj/j2xFZWxGSYe..0v....n.8IP', 'AGTbm0uENTcvw.o.1....y...........K......',
      'AACFOZTQVWOKeoNUEQh....8................', 'ALZaPrqmt566..+.........................',
      'ADGSNIUMT.......R.i.....................', 'AERoXcQTENsDk8RKOPMW.cmYiYhch..rsns.y.2.',
      'AFMPPXWJLo..xc..........................', 'APSZkTGZYWsjXWliqwt.2v.778DFGM....X.....',
      'AFaKVMiY7...............................', 'AB+26vJf.hJNML7932qpq...................',
      'AKGB+/DD045866..........................', 'AM/r.fXf..F.............................',
      'AFO/1z.E................................', 'AQbE....................................',
      'AOX.l.....6...........................', 'AG8YB4.6E.........................'],
    vib: [4.6, 8.8], noise: [-49.2, -44.1, -38.2, -36.8, -44.2, -50.9, -51.3, -54.7] },
  tuba: {
    notes: [29, 34, 39, 41, 46, 50, 53, 58, 62],
    lv: ['OCABCCIIHHHGIJMNPTWXYZbdecaabeegiikjkmnm', 'MABAGIKLKNOORSaaZfkihebehmlmnqroppostrus',
      'AKAFMOKQSTaZckgdhjlopqrruvvwuvwyzxyz000x', 'ABFMMMORdeglijlnoprsutwwvwwxyyxzyyyyzz00',
      'DAFKPSUfedelomlprquvtwwuxxyy111011313323', 'AONUYfjmorstvwxxyxyzz001zzz0001000110010',
      'ASVfhortvy000122333343444455544444444554', 'ANYggiosvyz11241334454534554444556577676',
      'AFPYdjpppsrtqtmtrvuvtvsutvwyyzzz00zz0yzz'],
    ph: ['Awz.....................................', 'AKF.....................................',
      'AGtMq..........0........................', 'APGw+FJ.................................',
      'AgsaaOF.....1...........................', 'AiV.+...c...............................',
      'A6qQ+p.7................................', 'AaW0zA...M..............................',
      'A1sKNBULay3...O.........................'],
    vib: [3.62, 13.9], noise: [-30.9, -31.8, -34.7, -44, -57.8, -62.1, -61.4, -65] },
  flute: {
    notes: [60, 64, 69, 72, 81, 84, 88, 93, 96],
    lv: ['DABHONLQWXZcdccfiiigiiilmmjotnqtrnrtrptq', 'GDAIGNQPXaacdfiikklolnomsomqpqrnonpt',
      'ADJEKQWWXZdehjijnnmnnropkpp', 'BABIGSVVWdcdjgimkmikjn',
      'AHKUYabfhiklk', 'AIOYVggjjkk',
      'AJQUeagfi', 'AURdWi',
      'AaZnn'],
    ph: ['ALk8BNVa..V.............................', 'A3qpDy...K..........................',
      'Ak.mh......................', 'AnEy....I.pN..........',
      'A9g3.........', 'AeR........',
      'A6S0.....', 'A.B...',
      'AQjxT'],
    vib: [5.16, 11.7], noise: [-68.6, -65.9, -49.6, -44.1, -36, -40.3, -43.1, -51.6] },
  clarinet: {
    notes: [50, 53, 58, 62, 65, 70, 74, 77, 82, 86, 89],
    lv: ['HWAJARRMLSfVTdZZZhcZdhddhjkjhlkjnkolokol', 'FbARITDIMMWaSPeTYebccfddfghjkhlegimpokqr',
      'ATDTFHIUQQTPYUYiffddifdgjkrlqlorwxwwxywx', 'AdOUNXVcbYhdlemflkjksrxwtzy10z1123220243',
      'AbLWXebimimjnnrqqurwuwsytvxy0y0z0x', 'AZHaPSYXfejhsntyzut4trssx',
      'AJJNYXdbigentyrpwxpp', 'BAKMRYaZlilnqooos',
      'ADIHUbbgajid', 'ANNZbedskt',
      'BALSPYZb'],
    ph: ['A8fjoqAsPK..............................', 'AFG8YoOwlDUsfW.....sT...................',
      'ADQH/rteVNriHG/.JUP.ICGz.v.4............', 'AhBFG7WnrFnucW3ySN6vYT+rX...o...........',
      'AIRrNl0o.Y.C....AG.+.qr...........', 'A2qoQItiFSA2ZSBnS3c.rR0R4',
      'AKOFeY6mhhi...5uiWH.', 'ACJ.ZuKsI.es.Sx.I',
      'AXbnP.A7YVZv', 'ABIqV+1wi3',
      'AvLA0pit'],
    vib: [0, 0], noise: [-40.7, -43.9, -44.8, -45.6, -43.6, -42.7, -52.9, -59.7] },
  sax: {
    notes: [49, 50, 51, 52, 53, 54, 55, 56, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81],
    lv: ['AAAABBFJNKKKKNMPOQVVWUSPQPRRQRTadjkbXbXe', 'CBABAACHTOMJLKNNRSRRQQOPPPQPTXdkgcXaUbTV',
      'DABHEEKOJJMNPSVTRSSQPQRWZXVaflphfbYXUWZX', 'ECAKBHTIKMKNOOPOOPMNQTZVRVZhfcYYWXTXeaia',
      'EABHILHILOONPPOPQNPTVWWVaeifZaWZUXcWeYYb', 'BACIGEHSPMMOOMNPNMPUWTVZbXVWTWTTaRcSVYab',
      'BAFFFELNMKLNOOPLLOVWVWbdYZYZUWYWcabZfhfj', 'AADFMEJNNMOMLOPNPVYSWgdWYTVTVTWVXcbbiffe',
      'AAHHJGFKLLJKMLOROPSVWTVYSdXdicgZdgbdijce', 'ABCHJHEFJHFHHKSONOPRQUVSZPeVWaZbWWWXUVVX',
      'BAEGLIHGKJHIKLYQRSWQSWSXRdYZjcaXVYUWTWWb', 'ADGHFNKJGKKKMXUUSTRVccYYedicfcZbXZYZcini',
      'ABIIIJJKIJKMRWTTTWUTVVYcbedbcaaZZdZhljmp', 'AIEJROMKLOMNXWWXXaYcTXglffgccZbgeghnsr',
      'ADHNJNPQQPSVSfZYVUUXigfbihplpnhicgmj', 'AEJNMNRWYYZYigecdbackoijmoqssooqom',
      'AEDIGLORNQTccbXWVVVZacglmhhhjnml', 'ACFIIMPSRPVdbYUUabfdchfiikcchk',
      'AAFIGOZQOQbfcbaZfccdiinikloo', 'BALNNRXUeecbcddcefgitrqkjwq',
      'AHGGGNTWSVSWYamedbbifhjpv', 'ANGHMVOPeXbaefehcdcceitn',
      'ADHDNOOSVTZbYdjifgjkho', 'AEFFIMURRSSUfjeYchpop',
      'AMCFJRRUVUSdfbbhjhpl', 'AEHFKKQWZYRYZbgektp',
      'AFDGIOOQXTTeWYdfjl', 'AKFFLQRTUXiWYcdro',
      'AEIKOTSWXjahidbp', 'AJKOSZVWTZcmngn',
      'AIKJVWSSbVaXck', 'AISPZZXZigknq'],
    ph: ['AhBtdM4gZTE6nQ6oWK+.gaAuaGzhO0e.....RO.1', 'AgDyjP6mWeP/scJ3pdN8yeL6lVAsTCz.ZhGFliFo',
      'AgEzpT6O3mVBzhYO/weS+oWB0xXB0d1gIGpfGuhK', 'Ac/utSfEwlVG2saK7oZFxfbK3eNDz5fX8wX88inG',
      'AeCtttXH0ohXH7qZJ8pVI/ucHD79gZD0cF9i8Jgs', 'Ab72pYFA4oXE1jUD1eJ5wcCy3oWBsZH1XT.uI5Z.',
      'AjMAznSM/xmVD3naEvbIf/yueJ9reHvaIw.CFY3.', 'AjME5jUI7qWK4mYDudaFrjlSFqdFpd7/WAzL....',
      'AhRuTEuYE1cBnLwiMrSJxX/k................', 'Apd2iN3ZEyb/nK3pNziKvR6cPVoc9TCfKpN5Y3hA',
      'Ana17zR+jGmQqG8jDtRuRmLv3C2axS0QwQyMtKoF', 'ArmwJ5ZAmLsPsNDvX1StJ0Tcz..c1bDgAZ8Z2arn',
      'AryRzW4UyPxJi.2X0IcKPpqF7OPtYxLd7.t.qERP', 'A5BNaEtHdBZq6Bg5RkI.iW4..WlD.s.i6C..EK',
      'A18QXr8ZsCWx/SEXU9KcnCSXgj.igwMUfq+X', 'AzuVIK..q.E4z................xh...',
      'A9/TTSVYVSQFwtpdWOIB4mZdZcdGI...', 'A1t4reP6iMwsSBxg.wdS4eYWE6mNzj',
      'A6qyjR0T/mRwWCzcVDtP4ZCnFd..', 'AsgSJuoQ5B0pP4mToKu.d..uO.u',
      'AsXS9mg/E5dO1gNZ5UAeFnIP.', 'A+CrOCfywNl9WbKhxFKj7.uF',
      'Ac4Vucs6AMo6ga67MPj..m', 'AFhyKkdj55pmzi0+0A+zZ',
      'AaJMUh1Paf7r.K.DQy.6', 'ANRZX9lqMVLoBGrfF..',
      'APL8xD3rgeeylIyMce', 'ANvO22q8fnPo/j3.v',
      'APAg4wWy7PFIQTfy', 'AJdtru4B0....M.',
      'AFBJM1smAG1qI4', 'AJK5.VKp.5SWk'],
    vib: [0, 0], noise: [-62.9, -54.9, -48.7, -44.4, -41.5, -42, -47.4, -58.9] },
};
// every recorded instrument's measurements, the winds' and the strings' (further down), decoded: levels (dB), phases
// (radians, null where the recording didn't hold one steady) and, for the strings, each harmonic's swing with the
// vibrato (dB per cent)
const TCAL = {}, WLV = {}, WPH = {}, WVA = {};
function addCal(cal) {
  for (const [k, c] of Object.entries(cal)) {
    TCAL[k] = c;
    WLV[k] = c.lv.map(s => Array.from(s, ch => -1.5 * B64.indexOf(ch)));
    WPH[k] = c.ph.map(s => Array.from(s, ch => ch === '.' ? null : B64.indexOf(ch) / 64 * 2 * Math.PI));
    if (c.vam) WVA[k] = c.vam.map(s => s ? Array.from(s, ch => (B64.indexOf(ch) - 32) * .025) : null);
  }
}
addCal(WIND_CAL);
// The kinds. src: where the sound comes from ([recording, how far the note moves on it, share]); range (MIDI);
// bright: how much faster than the fundamental the upper harmonics grow as it is blown harder (the measured
// trumpet's 3); att: the attack's time constant (s), how far it overshoots (a share of the level) and how flat it
// starts (cents); breath: the band of the tongue's puff (Hz, Q) and its level (12 dB over this, under the tone; the
// breath under a held note is the recordings' own, from WIND_CAL's noise); vib: the vibrato it sings with
// (per second, cents; vibrato is off unless asked, except on the flutes); glide: how fast the pitch moves on a slur
// (time constant, s); wob: how far the pitch wanders slowly (cents) and the breath with it (a share), then the same
// fast (tens of times a second: the roughness of a real tone, a haze of noise round each harmonic, measured 33 to 45
// dB under the tone on the brass and reeds).
const WIND_KINDS = {
  trumpet: { src: [['trumpet', 0, 1]], range: [52, 86], bright: 3, att: [.014, .18, 22], ovRel: .04, rel: .056, bstart: .05, bover: .26, btc: .052, btau: .12, tongue: [.014, .38, .55, .008], breath: [1400, .8, -38], vib: [5.6, 14], glide: .016, wob: [8, .03, 2.2, .02] },
  mellophone: { src: [['horn', 0, .55], ['trumpet', 0, .45]], range: [48, 79], bright: 3, att: [.04, .3, 16], breath: [900, .8, -42], vib: [5.4, 10], glide: .018, wob: [6, .025, 1.8, .018] },
  baritone: { src: [['trombone', 0, .55], ['tuba', -12, .45]], range: [38, 72], bright: 2.8, att: [.045, .25, 18], breath: [700, .8, -42], vib: [5, 10], glide: .02, wob: [6, .025, 1.8, .018] },
  trombone: { src: [['trombone', 0, 1]], range: [40, 74], bright: 3.2, att: [.03, 0, 18], rel: .065, bstart: .05, tb: .045, bcont: .5, softTa: [1.1, .85], tongue: [.008, .45, .75, .008], breath: [800, .8, -40], vib: [5, 10], glide: .03, wob: [6, .025, 1.8, .018] },
  tuba: { src: [['tuba', 0, 1]], range: [26, 60], bright: 3, att: [.044, .25, 15], ovRel: .055, rel: .058, bstart: .04, bover: .4, btc: .02, btau: .19, breath: [320, .8, -42], vib: [4.5, 8], glide: .026, wob: [6, .02, 2.2, .022] },
  flute: { src: [['flute', 0, 1]], range: [60, 96], bright: 1.7, att: [.028, 0, 8], rel: .036, bstart: .02, tb: .12, bcont: .2, softTa: [1, .75], tongue: [.008, .45, .75, .008], puffLo: [850, 6, 1.4], breath: [2100, 1, -30], vib: [5.2, 12], glide: .008, wob: [4, .025, 1, .012] },
  piccolo: { src: [['flute', -12, 1]], range: [74, 108], bright: 1.7, att: [.04, 0, 8], breath: [4200, 1, -32], vib: [5.4, 10], glide: .007, wob: [4, .025, 1, .012] },
  clarinet: { src: [['clarinet', 0, 1]], range: [50, 91], bright: 2.2, att: [.052, 0, 6], rel: .052, bstart: 0, tb: .11, bcont: .18, softTa: [1.3, 1.05], tongue: [.008, .42, .72, .008], breath: [2000, .5, -45], vib: [5, 8], glide: .008, wob: [5, .012, 1.4, .012] },
  alto: { src: [['sax', 0, 1]], range: [49, 81], bright: 2.4, att: [.02, 0, 10], rel: .05, bstart: .4, bover: .15, btc: .018, btau: .05, tongue: [.008, .6, .75, .008], breath: [2500, .6, -42], vib: [5.5, 12], glide: .01, wob: [3, .015, 1.2, .012] },
  tenor: { src: [['sax', 7, 1]], range: [44, 76], bright: 2.4, att: [.035, .1, 10], breath: [1800, .6, -42], vib: [5.2, 12], glide: .01, wob: [3, .015, 1.2, .012] },
};
// the level (dB) of harmonic h of a recorded instrument's note m, between the measured notes either side (harmonic by
// harmonic, so each register keeps its own pattern, like the clarinet's strong odd harmonics low down); past the
// last harmonic measured it keeps falling 10 dB an octave
function windRefLevel(ref, m, h) {
  const N = TCAL[ref].notes, L = WLV[ref];
  const at = i => { const row = L[i]; return h <= row.length ? row[h - 1] : row[row.length - 1] - 10 * Math.log2(h / row.length); };
  if (m <= N[0]) return at(0);
  if (m >= N[N.length - 1]) return at(N.length - 1);
  let i = 0; while (N[i + 1] < m) i++;
  return lerp(at(i), at(i + 1), (m - N[i]) / (N[i + 1] - N[i]));
}
// the phase of harmonic h on the measured note nearest m (null where the recording didn't hold it steady)
function windRefPhase(ref, m, h) {
  const N = TCAL[ref].notes; let i = 0;
  for (let j = 1; j < N.length; j++) if (Math.abs(N[j] - m) < Math.abs(N[i] - m)) i = j;
  const row = WPH[ref][i]; return h <= row.length ? row[h - 1] : null;
}
// The three waves of each note are at these strengths (0..1, how hard the note is blown); the middle one is the
// recording's own (WIND_EREF). The fundamental grows WIND_DB dB for every tenfold in strength, 17 dB from the soft
// wave to the recording's and 9 more to the loud one (past mezzo-forte a player's extra breath goes mostly into the
// upper harmonics).
const WIND_E = [.12, .6, 1], WIND_EREF = .6, WIND_DB = [24, 40], WIND_P = 2048;
const windD = e => WIND_DB[e < WIND_EREF ? 0 : 1] * Math.log10(e / WIND_EREF);
const windSlope = (bright, h) => 1 + (bright - 1) * (1 - Math.exp(-Math.pow((h - 1) / 2.3, 1.4)));
const WIND_WAVES = new Map();
// One cycle of each of note m's three waves, WIND_P samples long, played in a loop at the note's pitch (a cycle this
// fine sampled needs no other care: every harmonic is far below its own sampling). Shared by every context. A bowed
// string's note has each wave three times over: as it sounds with the vibrato at its flattest, in the middle and at
// its sharpest, every harmonic up or down by its measured swing (nine waves, the soft three first, flat to sharp).
function windWaves(kind, m) {
  const key = kind + ':' + m; let w = WIND_WAVES.get(key); if (w) return w;
  const K = kindOf(kind), f0 = mtof(m), fMax = K.bow ? 18000 : 13500, fTap = K.bow ? 14000 : 10000, H = Math.min(96, Math.floor(fMax / f0)), r = mulberry32(hash(m, 4111, kind.length, kind.charCodeAt(0), kind.charCodeAt(1)));
  const lv = [], ph = [];
  for (let h = 1; h <= H; h++) {
    let L = 0;
    for (const [ref, sh, wt] of K.src) L += wt * windRefLevel(ref, m + sh, h);
    lv.push(L + .8 * gauss2(r));
    const p = windRefPhase(K.src[0][0], m + K.src[0][1], h);
    ph.push(p == null ? r() * 2 * Math.PI : p);
  }
  // each note's medium wave as loud as every other's (by the power of its harmonics)
  let e2 = 0; for (const L of lv) e2 += Math.pow(10, L / 10);
  const norm = .25 / Math.sqrt(e2 / 2);
  const wave = (D, sw) => {
    const y = new Float32Array(WIND_P);
    for (let h = 1; h <= H; h++) {
      const f = h * f0, taper = f < fTap ? 1 : Math.pow(Math.cos(Math.PI / 2 * (f - fTap) / (fMax - fTap)), 2);
      const L = Math.min(lv[h - 1] + windSlope(K.bright, h) * D, 3 + 1.5 * Math.max(0, D)) + (sw ? sw[h - 1] : 0);
      const a = norm * Math.pow(10, L / 20) * taper; if (a < 1e-6) continue;
      const dw = 2 * Math.PI * h / WIND_P, c = Math.cos(dw), s = Math.sin(dw);
      let x = Math.cos(ph[h - 1]), z = Math.sin(ph[h - 1]);
      for (let i = 0; i < WIND_P; i++) { y[i] += a * x; const nx = x * c - z * s; z = x * s + z * c; x = nx; }
    }
    return y;
  };
  if (!K.bow) w = WIND_E.map(e => wave(windD(e)));
  else {
    // each harmonic's swing (dB per cent) on the measured note nearest m that sang with vibrato, times the depth the
    // waves are made for (the kind's vibrato), at most 10 dB either way
    const [ref, sh] = K.swing || K.src[0], va = bowSwing(ref, m + sh), d = K.vib[1];
    const sw = [-1, 1].map(sg => lv.map((_, i) => clamp(sg * d * (va[i] || 0), -10, 10)));
    w = []; for (const e of WIND_E) { const D = windD(e); w.push(wave(D, sw[0]), wave(D), wave(D, sw[1])); }
  }
  WIND_WAVES.set(key, w); return w;
}
// how hard the note is blown (e) to the share of each wave: each wave alone at its own strength, two neighbours
// crossfaded between, the soft one fading in from silence below its strength. As tables over -1..1, which windCurve
// reads as the note plays.
const WIND_CURVES = WIND_E.map((ek, k) => {
  const n = 2049, c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const e = (i / (n - 1)) * 2 - 1; let w = 0;
    if (e > 0) {
      const lo = k ? WIND_E[k - 1] : 0, hi = WIND_E[k + 1];
      if (e <= ek) w = (e - lo) / (ek - lo);
      else w = hi == null ? 1 : Math.max(0, (hi - e) / (hi - ek));
    }
    c[i] = clamp(w, 0, 1);
  }
  return c;
});
// Exact RMS of each wave in windWaves(kind, m), cached lazily for decoupled wind brightness envelopes (USE_EB)
const WIND_RMS = new Map();
function windWaveRms(kind, m) {
  const key = kind + ':' + m; let r = WIND_RMS.get(key); if (r) return r;
  const ws = windWaves(kind, m);
  r = ws.map(a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / a.length); });
  WIND_RMS.set(key, r); return r;
}
// breath: the hiss grows more slowly than the tone, so a soft note is breathier
const WIND_BREATH = (() => { const n = 1025, c = new Float32Array(n); for (let i = 0; i < n; i++) { const e = (i / (n - 1)) * 2 - 1; c[i] = e > 0 ? Math.pow(e, .6) : 0; } return c; })();
// The notes are worked out sample by sample here, not built from audio nodes: a band of ten wind sections made of
// nodes (each player's three waves, envelope, wobbles and breath were a few dozen nodes a phrase) asked the browser
// for more than real time, while the same sums here cost a few milliseconds a note. Every WIND_CB samples the
// players' strength, pitch and mix of waves move on (in between they glide); the blocks are counted from the
// context's first sample, so a phrase cut into notes comes out the same as the phrase in one piece.
const WIND_CB = 32, WIND_FADE = 192;
// The breath under a held note, by octave from 125 Hz to 16 kHz, in dB against the tone at the recordings' strength:
// the recorded players' own (WIND_CAL's noise, measured between the harmonics), mixed and moved as each kind's sound
// is (the piccolo's flute an octave up, the tenor's alto a fifth down), falling 12 dB an octave beyond the bands
// measured (the recordings have next to nothing under 90 Hz but the tuba's own low notes and a room's rumble).
function windAir(kind, f) {
  const K = kindOf(kind); let p = 0;
  for (const [ref, sh, wt] of K.src) {
    const N = TCAL[ref].noise, x = Math.log2(f * Math.pow(2, sh / 12) / 125);
    const L = x <= 0 ? N[0] + 12 * x : x >= N.length - 1 ? N[N.length - 1] - 12 * (x - N.length + 1) : lerp(N[Math.floor(x)], N[Math.floor(x) + 1], x - Math.floor(x));
    p += wt * Math.pow(10, L / 10);
  }
  let db = 10 * Math.log10(p);
  if (!K.bow && K.range) { const fLo = mtof(K.range[0]) * .5; if (f < fLo) db += 12 * Math.log2(f / fLo); }
  return db;
}
// an FFT, in place (re, im; length a power of two), for building the breath
function windFFT(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const p = i + k, q = p + h, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const c2 = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = c2;
      }
    }
  }
}
// The breath and the tongue's puff, made once per kind and sample rate as loops a second and a half long. The breath
// is noise with exactly windAir's spectrum (made in the frequency domain, so the loop also joins without a seam), as
// strong against a steady tone of power 1 as the recorded breath is against the recorded tone; the puff is noise
// through the kind's own band.
const WIND_HISS = new Map();
function windHiss(kind, sr) {
  const key = kind + ':' + sr; let h = WIND_HISS.get(key); if (h) return h;
  const K = kindOf(kind), r = mulberry32(5150), n = 65536, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = r() * 2 - 1;
  const pass = (c, a) => { const y = new Float32Array(n); for (let k = 0; k < 2; k++) { let z1 = 0, z2 = 0; for (let i = 0; i < n; i++) { const v = c.b0 * a[i] + z1; z1 = c.b1 * a[i] - c.a1 * v + z2; z2 = c.b2 * a[i] - c.a2 * v; y[i] = v; } } return y; };
  // the level on a grid of 24 steps an octave from 20 Hz, then each frequency bin's between them, at a random phase
  const F = [], G = [], df = sr / n, rp = mulberry32(hash(5151, kind.length, kind.charCodeAt(0), kind.charCodeAt(1)));
  for (let f = 20; f < sr; f *= Math.pow(2, 1 / 24)) { F.push(f); G.push(Math.pow(10, windAir(kind, f) / 10) / (.7071 * f) * df); }   // (an octave's power spread over its width, per bin)
  const re = new Float64Array(n), im = new Float64Array(n); let want = 0;
  for (let k = Math.ceil(20 / df), i = 0; k < n / 2; k++) {    // (nothing below 20 Hz)
    const f = k * df; while (i < F.length - 2 && F[i + 1] <= f) i++;
    const pw = G[i] + (G[i + 1] - G[i]) * (f - F[i]) / (F[i + 1] - F[i]), a = Math.sqrt(2 * pw), ph = 2 * Math.PI * rp(); want += pw;
    re[k] = a * Math.cos(ph); im[k] = a * Math.sin(ph);
  }
  windFFT(re, im);
  let got = 0; for (let i = 0; i < n; i++) got += re[i] * re[i];
  const breath = new Float32Array(n), k = Math.sqrt(want / (got / n)); for (let i = 0; i < n; i++) breath[i] = re[i] * k;
  // (and a bowed kind's spiccato bite: a knock of noise from the low strings' range up to about 2 kHz on the cellos,
  // as measured between the recorded section's harmonics, moved up or down with the instrument's range, as strong
  // overall wherever it sits: a band twice as wide is each part of it 3 dB softer)
  const bs = Math.pow(2, (K.range[0] - 36) / 12);
  let bite = null;
  if (K.bow) { bite = Float32Array.from(x); const air = Float32Array.from(x), hp = biq('hp', 95 * bs, .7071, sr), lp = biq('lp', Math.min(sr * .4, 2600 * bs), .7071, sr), ahp = biq('hp', Math.min(sr * .4, 5000 * bs), .7071, sr), alp = biq('lp', Math.min(sr * .4, 8500 * bs), .7071, sr); filt(bite, hp); filt(bite, lp); filt(bite, lp); filt(air, ahp); filt(air, alp); const g = 1 / Math.sqrt(bs); for (let i = 0; i < bite.length; i++) bite[i] = (bite[i] + .045 * air[i]) * g; }
  let puff = pass(biq('bp', Math.min(6000, K.breath[0] * 1.8), .9, sr), x);
  if (K.puffLo) {
    // optional low-band chiff/air transient [freqHz, gainDb] for woodwind attacks
    const lo = pass(biq('bp', K.puffLo[0], K.puffLo[2] || .8, sr), x), lg = dB(K.puffLo[1]);
    for (let i = 0; i < n; i++) puff[i] += lo[i] * lg;
  }
  h = { breath, puff, bite };
  WIND_HISS.set(key, h); return h;
}
// a random source whose state can be copied, so a note can carry on exactly where the one before left off
const wrnd = g => { let t = (g.s = (g.s + 0x6D2B79F5) >>> 0); t = Math.imul(t ^ t >>> 15, 1 | t); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// near enough a bell curve for a wobble (three uniform draws, about as wide as a standard normal)
const wgauss = g => (wrnd(g) + wrnd(g) + wrnd(g) - 1.5) * 2;
const wcut = (sec, rate) => 1 - Math.exp(-1 / (sec * rate));
// The wobbles are smooth random lines: noise through two gentle lowpasses (83 and 50 ms for the slow one, about a
// twentieth of that for the fast one), scaled to wander about a third of their stated depth most of the time.
function windLineScale(a1, a2) { let u = 0, v = 0, s = 0; for (let i = 0; i < 4000; i++) { u += ((i ? 0 : 1) - u) * a1; v += (u - v) * a2; s += v * v; } return .385 / Math.sqrt(s); }
const windCurve = (c, e) => { const x = (clamp(e, -1, 1) + 1) * .5 * (c.length - 1), i = Math.min(c.length - 2, Math.floor(x)); return c[i] + (c[i + 1] - c[i]) * (x - i); };
// One section's line, written into plain arrays at sample rate sr (opt and the notes as for createWinds). note()
// returns the note's samples ({ n0: its first sample, L, R }); when it carries on from the note before, it starts
// with a stretch of that note's own sound and fades in over it, and fadePrev says where the note before must fade
// out (over WIND_FADE samples) for the two to join without a seam.
function windLine(sr, opt, KINDS, dflt) {
  opt = opt || {}; KINDS = KINDS || WIND_KINDS;
  const kind = KINDS[opt.kind] ? opt.kind : dflt || 'trumpet', K = KINDS[kind], seed = opt.seed == null ? 1 : opt.seed, BOW = !!K.bow;
  const SEC = !!K.section, np = clamp(Math.round(opt.players || K.players || 2), 1, 6), nd = SEC ? np : Math.min(np, 3);
  const spread = opt.spread == null ? K.spread || 9 : opt.spread, width = opt.width == null ? K.width || .5 : opt.width;
  const rr = mulberry32(hash(seed, 61, kind.length)), brass = !BOW && !/flute|piccolo|clarinet|alto|tenor/.test(kind);
  // vibrato: the flutes' and the strings' by default; a string's waves swing with it, so it has no other wobble in level
  const vibDef = opt.vib == null ? (BOW || /flute|piccolo/.test(kind) ? K.vib[1] : 0) : opt.vib;
  const fc = sr / WIND_CB, aw1 = wcut(.0833, fc), aw2 = wcut(.0498, fc), ws = windLineScale(aw1, aw2);
  // each player sits a little apart: their own pitch (cents), lateness (s), place in the stereo picture and level. A
  // string section's players each have a place of their own across the stage, at pitches that don't follow their
  // places, and each is heard by the right microphone up to K.spaced seconds before or after the left (dl, samples):
  // a spaced pair of microphones in front of a section, which is what keeps a recorded section from sounding mono
  const seats = [];
  for (let p = 0; p < np; p++) {
    const d = p % nd, x = (nd === 1 ? 0 : (d / (nd - 1) * 2 - 1) * width * .7) + (p >= nd ? .05 : 0);
    const q = 17 + 6 * rr(), aj1 = wcut(.0833 / q, fc), aj2 = wcut(.0498 / q, fc);
    const c0 = np === 1 ? 0 : SEC ? (rr() - .5) * spread : (p / (np - 1) - .5) * spread;
    seats.push({ cents: c0 + 1.5 * gauss2(rr), lag: d ? .003 + .009 * rr() : .002 * rr(),
      gl: Math.cos((x + 1) * Math.PI / 4), gr: Math.sin((x + 1) * Math.PI / 4), lv: dB(.8 * gauss2(rr)) / Math.sqrt(np),
      wob: K.wob[0] * (.8 + .4 * rr()), aj1, aj2, js: windLineScale(aj1, aj2), vf: K.vib[0] * (SEC ? .85 + .3 * rr() : .94 + .12 * rr()) / fc, seed: hash(seed, p, 977),
      dl: SEC && np > 1 ? Math.round(sr * K.spaced * clamp(x / .7 + .3 * gauss2(rr), -1, 1)) : 0 });
  }
  // (the breath's loop is as strong as it should be against a tone of power 1: scaled to the players' tone at the
  // recordings' strength, where it was measured)
  const breathLv = .25 / windCurve(WIND_BREATH, WIND_EREF), hiss = windHiss(kind, sr), puffRise = Math.round(.004 * sr), puffK = Math.exp(-1 / (.012 * sr));
  const USE_EB = !BOW && (K.tb != null || K.bover != null);
  const blk = n => Math.floor(n / WIND_CB) * WIND_CB;
  // (a bowed note's waves sounding in a block: which, and each one's weight and its step per sample)
  const AI = new Int32Array(9), AC = new Float64Array(9), AD = new Float64Array(9), QA = [0, 0, 0], QB = [0, 0, 0];
  const poles = (u, q) => { q[0] = u < 0 ? -u : 0; q[1] = 1 - Math.abs(u); q[2] = u > 0 ? u : 0; return q; };
  const W = { sr, kind, np, snap: null, last: null, ef: [], tp: [], vib: false };
  // a fresh phrase: everyone silent, each player at their own place in the cycle
  const fresh = () => ({
    pl: seats.map(S => { const g = { s: (S.seed ^ Math.floor(rr() * 4294967296)) >>> 0 }; return { ph: wrnd(g), e: 0, eT: 0, eK: 0, eb: 0, ebT: 0, ebK: 0, r: 0, rT: 0, rK: 1, sc: 0, scK: 0,
      wu: 0, wv: 0, ju: 0, jv: 0, vd: 0, vdT: 0, vdK: 0, va: 0, vaT: 0, vph: wrnd(g), sh: 0, shD: 0, shDT: 0, shDK: 0, shF: 0, shOn: false, shN: 0, w0: 0, w1: 0, w2: 0, u: 0, rate: 0, g }; }),
    ni: Math.floor(rr() * 65536), pn: -1, pL: 0, pv: 0, bw: 0, bv: 0, bK: 0, bn: -1, bL: 0, bRise: 1, sd: 1, sdT: 1, sdK: 0, sdL: 0, sdR: 0, ev: seats.map(() => []), lev: []
  });
  const clone = s => ({ pl: s.pl.map(p => Object.assign({}, p, { g: { s: p.g.s } })), ni: s.ni, pn: s.pn, pL: s.pL, pv: s.pv, bw: s.bw, bv: s.bv, bK: s.bK, bn: s.bn, bL: s.bL, bRise: s.bRise, sd: s.sd, sdT: s.sdT, sdK: s.sdK, sdL: s.sdL, sdR: s.sdR,
    ev: s.ev.map(e => e.slice()), lev: s.lev.slice() });
  // run state s from sample a to b (both on block lines) with waves A, turning into waves B over two blocks from
  // sample sw; with out, add the sound into out.L and out.R (which start at sample out.n0); snapAt: where to keep a copy
  function run(s, a, b, A, B, sw, out, snapAt, rW) {
    const P = WIND_P, M = P - 1;
    for (let n = a; n < b; n += WIND_CB) {
      if (n === snapAt) W.snap = { n, s: clone(s), waves: B };
      // events take effect at the start of the block they fall in
      for (let p = 0; p < np; p++) {
        const pl = s.pl[p], ev = s.ev[p];
        while (ev.length && ev[0].n < n + WIND_CB) {
          const e = ev.shift();
          if (e.e != null) { if (e.e0 != null) pl.e = e.e0; pl.eT = e.e; pl.eK = wcut(e.tc, fc); if (USE_EB && e.eb == null && e.e === 0) { pl.ebT = 0; pl.ebK = pl.eK; } }
          if (e.eb != null) { if (e.eb0 != null) pl.eb = e.eb0; pl.ebT = e.eb; pl.ebK = wcut(e.ebtc, fc); }
          if (e.r != null) { if (!e.rtc) pl.r = e.r; pl.rT = e.r; pl.rK = e.rtc ? wcut(e.rtc, fc) : 1; }
          if (e.sc != null) { pl.sc = e.sc; pl.scK = wcut(.025, fc); }
          if (e.vd != null) { pl.vdT = e.vd; pl.vaT = e.va; pl.vdK = wcut(e.vtc, fc); }
          if (e.sh != null) { pl.shOn = e.sh > 0; pl.shDT = e.sh; pl.shDK = e.sh > 0 ? wcut(e.shr / 3, fc) : 1; pl.shF = e.shf / fc; if (e.sh > 0) pl.shN = 0; }
        }
      }
      // (a puff starts the tongue's or bow's burst of noise; a bite, a spiccato's knock of noise, rising over br s and dying away over bt s; sd, spiccato free-ring damping)
      while (s.lev.length && s.lev[0].n < n + WIND_CB) { const e = s.lev.shift(); if (e.puff != null) { s.pn = 0; s.pL = e.puff; } if (e.bite != null) { s.bK = Math.exp(-1 / (e.bt * sr)); if (e.br > 0) { s.bn = 0; s.bL = e.bite; s.bRise = Math.max(1, Math.round(e.br * sr)); s.bv = 0; } else { s.bn = -1; s.bv = e.bite; } } if (e.sd != null) { if (e.sd0 != null) s.sd = e.sd0; s.sdT = e.sd; s.sdK = e.sdtc > 0 ? wcut(e.sdtc, fc) : 1; } }
      const nb = Math.min(WIND_CB, b - n), o0 = out ? n - out.n0 : 0;
      // which waves: A before sw, B two blocks after, a blend between
      const xa = clamp((n - sw) / (2 * WIND_CB), 0, 1), xb = clamp((n + nb - sw) / (2 * WIND_CB), 0, 1);
      let bwEnd = 0;
      for (let p = 0; p < np; p++) {
        const pl = s.pl[p], S = seats[p], g = pl.g;
        pl.e += (pl.eT - pl.e) * pl.eK; if (USE_EB) pl.eb += (pl.ebT - pl.eb) * pl.ebK; pl.r += (pl.rT - pl.r) * pl.rK; pl.sc -= pl.sc * pl.scK;
        pl.wu += (wgauss(g) - pl.wu) * aw1; pl.wv += (pl.wu - pl.wv) * aw2;
        pl.ju += (wgauss(g) - pl.ju) * S.aj1; pl.jv += (pl.ju - pl.jv) * S.aj2;
        pl.vd += (pl.vdT - pl.vd) * pl.vdK; pl.va += (pl.vaT - pl.va) * pl.vdK; pl.vph += S.vf; if (pl.vph >= 1) pl.vph -= 1;
        if (pl.shOn || pl.sh > .01) {
          pl.shD += (pl.shDT - pl.shD) * pl.shDK; pl.shN += pl.shF; if (pl.shN >= 1) pl.shN -= 1;
          pl.sh += ((pl.shOn && pl.shN >= .5 ? pl.shD : 0) - pl.sh) * .13;
        } else pl.sh = 0;
        const w = pl.wv * ws, j = pl.jv * S.js, vib = Math.sin(2 * Math.PI * pl.vph);
        const mod = 1 + K.wob[1] * w + K.wob[3] * j + pl.va * vib;
        const ee = pl.e * mod;
        let w0, w1, w2;
        if (USE_EB && rW && ee > 1e-5 && pl.eb > 1e-5) {
          const ebw = clamp(pl.eb * mod, .02, 1);
          const c0 = windCurve(WIND_CURVES[0], ebw), c1 = windCurve(WIND_CURVES[1], ebw), c2 = windCurve(WIND_CURVES[2], ebw);
          const e0 = windCurve(WIND_CURVES[0], ee), e1 = windCurve(WIND_CURVES[1], ee), e2 = windCurve(WIND_CURVES[2], ee);
          const want = e0 * rW[0] + e1 * rW[1] + e2 * rW[2];
          // crossfade equal-RMS waves so the much louder V[1] does not immediately drown out V[0]
          const csum = c0 + c1 + c2, sg = csum > 1e-6 ? want / csum : 0;
          w0 = rW[0] > 1e-6 ? c0 * sg / rW[0] : 0;
          w1 = rW[1] > 1e-6 ? c1 * sg / rW[1] : 0;
          w2 = rW[2] > 1e-6 ? c2 * sg / rW[2] : 0;
        } else {
          w0 = windCurve(WIND_CURVES[0], ee); w1 = windCurve(WIND_CURVES[1], ee); w2 = windCurve(WIND_CURVES[2], ee);
        }
        const rate = pl.r * Math.pow(2, (S.cents + S.wob * w + K.wob[2] * j + pl.vd * vib + pl.sh + pl.sc) / 1200);
        // a bowed note: where the vibrato has the pitch, between its flattest (-1) and sharpest (1) waves
        const u = BOW ? clamp(pl.vd * vib / K.vib[1], -1, 1) : 0;
        if (!p) bwEnd = windCurve(WIND_BREATH, ee);
        let ph = pl.ph, rt = pl.rate || rate;
        const dr = (rate - rt) / nb;
        if (out && (w0 + w1 + w2 > 0 || pl.w0 + pl.w1 + pl.w2 > 0)) {
          const OL = out.L, OR = out.R, gl = S.gl * S.lv, gr = S.gr * S.lv;
          let x0 = pl.w0, x1 = pl.w1, x2 = pl.w2;
          const d0 = (w0 - x0) / nb, d1 = (w1 - x1) / nb, d2 = (w2 - x2) / nb;
          if (BOW && S.dl) {
            // as below, each player heard S.dl samples later on the right than on the left: on a steady wave that is
            // the same wave read that many samples back
            poles(pl.u, QA); poles(u, QB); let na = 0;
            for (let k = 0; k < 3; k++) {
              const wa = k === 0 ? x0 : k === 1 ? x1 : x2, wb = k === 0 ? w0 : k === 1 ? w1 : w2; if (wa === 0 && wb === 0) continue;
              for (let q = 0; q < 3; q++) { const ca = wa * QA[q], cb = wb * QB[q]; if (ca === 0 && cb === 0) continue; AI[na] = 3 * k + q; AC[na] = ca; AD[na] = (cb - ca) / nb; na++; }
            }
            const one = xb === 0 || xa === 1, V = xb === 0 ? A : B, dl = S.dl;
            let xx = xa; const dx = (xb - xa) / nb;
            for (let i = 0; i < nb; i++) {
              rt += dr; xx += dx;
              const xi = ph * P, i0 = xi | 0, f = xi - i0, i1 = (i0 + 1) & M;
              let pr = ph - rt * dl; pr -= Math.floor(pr);
              const yi = pr * P, j0 = yi | 0, g = yi - j0, j1 = (j0 + 1) & M;
              let v = 0, vr = 0;
              if (one) for (let q = 0; q < na; q++) { AC[q] += AD[q]; const T = V[AI[q]], c = AC[q]; v += c * (T[i0] + f * (T[i1] - T[i0])); vr += c * (T[j0] + g * (T[j1] - T[j0])); }
              else {
                let va = 0, vb = 0, ra = 0, rb = 0;
                for (let q = 0; q < na; q++) {
                  AC[q] += AD[q]; const TA = A[AI[q]], TB = B[AI[q]], c = AC[q];
                  va += c * (TA[i0] + f * (TA[i1] - TA[i0])); vb += c * (TB[i0] + f * (TB[i1] - TB[i0]));
                  ra += c * (TA[j0] + g * (TA[j1] - TA[j0])); rb += c * (TB[j0] + g * (TB[j1] - TB[j0]));
                }
                v = va + (vb - va) * xx; vr = ra + (rb - ra) * xx;
              }
              OL[o0 + i] += v * gl; OR[o0 + i] += vr * gr;
              ph += rt; if (ph >= 1) ph -= 1;
            }
          } else if (BOW) {
            // up to two strengths, each between two of its vibrato's waves
            poles(pl.u, QA); poles(u, QB); let na = 0;
            for (let k = 0; k < 3; k++) {
              const wa = k === 0 ? x0 : k === 1 ? x1 : x2, wb = k === 0 ? w0 : k === 1 ? w1 : w2; if (wa === 0 && wb === 0) continue;
              for (let q = 0; q < 3; q++) { const ca = wa * QA[q], cb = wb * QB[q]; if (ca === 0 && cb === 0) continue; AI[na] = 3 * k + q; AC[na] = ca; AD[na] = (cb - ca) / nb; na++; }
            }
            const one = xb === 0 || xa === 1, V = xb === 0 ? A : B;
            let xx = xa; const dx = (xb - xa) / nb;
            for (let i = 0; i < nb; i++) {
              rt += dr; xx += dx;
              const xi = ph * P, i0 = xi | 0, f = xi - i0, i1 = (i0 + 1) & M;
              let v = 0;
              if (one) for (let q = 0; q < na; q++) { AC[q] += AD[q]; const T = V[AI[q]]; v += AC[q] * (T[i0] + f * (T[i1] - T[i0])); }
              else {
                let va = 0, vb = 0;
                for (let q = 0; q < na; q++) { AC[q] += AD[q]; const TA = A[AI[q]], TB = B[AI[q]]; va += AC[q] * (TA[i0] + f * (TA[i1] - TA[i0])); vb += AC[q] * (TB[i0] + f * (TB[i1] - TB[i0])); }
                v = va + (vb - va) * xx;
              }
              OL[o0 + i] += v * gl; OR[o0 + i] += v * gr;
              ph += rt; if (ph >= 1) ph -= 1;
            }
          } else if (xb === 0 || xa === 1) {
            // at most two of the three waves sound at once: mix just those
            const V = xb === 0 ? A : B, lo = x0 === 0 && w0 === 0, hi = x2 === 0 && w2 === 0;
            const Ta = lo ? V[1] : V[0], Tb = lo ? V[2] : V[1], Tc = V[2];
            let ya = lo ? x1 : x0, yb = lo ? x2 : x1, yc = x2;
            const da = lo ? d1 : d0, db = lo ? d2 : d1, dc = d2;
            if (lo || hi) {
              for (let i = 0; i < nb; i++) {
                ya += da; yb += db; rt += dr;
                const xi = ph * P, i0 = xi | 0, f = xi - i0, i1 = (i0 + 1) & M;
                const v = ya * (Ta[i0] + f * (Ta[i1] - Ta[i0])) + yb * (Tb[i0] + f * (Tb[i1] - Tb[i0]));
                OL[o0 + i] += v * gl; OR[o0 + i] += v * gr;
                ph += rt; if (ph >= 1) ph -= 1;
              }
            } else {
              for (let i = 0; i < nb; i++) {
                ya += da; yb += db; yc += dc; rt += dr;
                const xi = ph * P, i0 = xi | 0, f = xi - i0, i1 = (i0 + 1) & M;
                const v = ya * (Ta[i0] + f * (Ta[i1] - Ta[i0])) + yb * (Tb[i0] + f * (Tb[i1] - Tb[i0])) + yc * (Tc[i0] + f * (Tc[i1] - Tc[i0]));
                OL[o0 + i] += v * gl; OR[o0 + i] += v * gr;
                ph += rt; if (ph >= 1) ph -= 1;
              }
            }
          } else {
            let xx = xa; const dx = (xb - xa) / nb;
            for (let i = 0; i < nb; i++) {
              x0 += d0; x1 += d1; x2 += d2; rt += dr; xx += dx;
              const xi = ph * P, i0 = xi | 0, f = xi - i0, i1 = (i0 + 1) & M;
              let va = 0, vb = 0;
              for (let k = 0; k < 3; k++) { const wk = k === 0 ? x0 : k === 1 ? x1 : x2, TA = A[k], TB = B[k]; va += wk * (TA[i0] + f * (TA[i1] - TA[i0])); vb += wk * (TB[i0] + f * (TB[i1] - TB[i0])); }
              const v = va + (vb - va) * xx;
              OL[o0 + i] += v * gl; OR[o0 + i] += v * gr;
              ph += rt; if (ph >= 1) ph -= 1;
            }
          }
        } else { ph += nb * rt + (rate - rt) * (nb + 1) / 2; ph -= Math.floor(ph); }
        pl.ph = ph; pl.w0 = w0; pl.w1 = w1; pl.w2 = w2; pl.u = u; pl.rate = rate;
      }
      // breath (following the first player's strength) and the tongue's puff: one band of hiss for the section
      const HB = hiss.breath, HP = hiss.puff, HK = hiss.bite, dbw = (bwEnd - s.bw) * breathLv * .7071 / nb;
      let ni = s.ni, bw = s.bw * breathLv * .7071, pn = s.pn, pv = s.pv, bv = s.bv, bn = s.bn;
      const bK = s.bK, bL = s.bL, bRise = s.bRise;
      if (out && (bw > 0 || dbw !== 0 || pn >= 0 || bv > 0 || bn >= 0)) {
        const OL = out.L, OR = out.R;
        for (let i = 0; i < nb; i++) {
          bw += dbw;
          let v = HB[ni] * bw;
          if (pn >= 0) {
            pv = pn < puffRise ? s.pL * pn / puffRise : pv * puffK; pn++;
            v += HP[ni] * pv * .7071;
            if (pn > puffRise && pv < 1e-6) pn = -1;
          }
          if (bn >= 0) {
            if (bn < bRise) { bv = bL * bn / bRise; bn++; }
            else { bv *= bK; if (bv < 1e-7) { bv = 0; bn = -1; } }
          } else if (bv > 0) { bv *= bK; if (bv < 1e-7) bv = 0; }
          if (SEC) {
            const j = (ni + 32768) & 65535, vr = .6 * v + .8 * (HB[j] * bw + (pn >= 0 ? HP[j] * pv * .7071 : 0));   // (a section's bow noise comes from all over: alike between the microphones by about 0.6)
            if (bv > 0) { const bl = HK[ni] * bv, br = HK[j] * bv; OL[o0 + i] += v + bl; OR[o0 + i] += vr + .15 * bl + .9887 * br; }
            else { OL[o0 + i] += v; OR[o0 + i] += vr; }
          } else if (bv > 0) { const bl = HK[ni] * bv; OL[o0 + i] += v + bl; OR[o0 + i] += v + bl; }
          else { OL[o0 + i] += v; OR[o0 + i] += v; }
          ni = (ni + 1) & 65535;
        }
      } else {
        ni = (ni + nb) & 65535;
        if (pn >= 0) for (let i = 0; i < nb && pn >= 0; i++) { pv = pn < puffRise ? s.pL * pn / puffRise : pv * puffK; pn++; if (pn > puffRise && pv < 1e-6) pn = -1; }
        if (bn >= 0) for (let i = 0; i < nb && (bn >= 0 || bv > 0); i++) { if (bn >= 0 && bn < bRise) { bv = bL * bn / bRise; bn++; } else { bv *= bK; if (bv < 1e-7) { bv = 0; bn = -1; } } }
        else if (bv > 0) { bv *= Math.pow(bK, nb); if (bv < 1e-7) bv = 0; }
      }
      s.ni = ni; s.bw = bwEnd; s.pn = pn; s.pv = pv; s.bv = bv; s.bn = bn;
      // spiccato free-ring string damping: a one-pole lowpass whose coefficient falls once the bow leaves the string
      s.sd += (s.sdT - s.sd) * s.sdK;
      if (out && s.sd < .9999) {
        const OL = out.L, OR = out.R, a = clamp(s.sd, .01, 1), b1 = 1 - a;
        let dl = s.sdL, dr = s.sdR;
        for (let i = 0; i < nb; i++) { dl = a * OL[o0 + i] + b1 * dl; dr = a * OR[o0 + i] + b1 * dr; OL[o0 + i] = dl; OR[o0 + i] = dr; }
        s.sdL = dl; s.sdR = dr;
      } else if (out) { s.sdL = out.L[o0 + nb - 1]; s.sdR = out.R[o0 + nb - 1]; }
    }
  }
  // a note: t start (s), m MIDI, v how hard it is blown (0..1), dur (s); o as for createWinds
  W.note = (t, m, v, dur, o) => {
    o = o || {};
    // (a note dropped at the door is no samples at all, which a page lets go of as it does a note already over)
    if (!door(W, t, m, v, dur)) return { n0: 0, L: new Float32Array(0), R: new Float32Array(0), fadePrev: null, t, m, end: t };
    m = fold(W, Math.round(m), K.range[0] - 5, K.range[1] + 5); v = clamp(num(v, .6), .02, 1); dur = Math.max(.03, num(dur, .03));
    const prev = W.last, end = t + dur, N = x => Math.round(x * sr);
    const cont = !!prev && !!W.snap && t >= prev.end - .12 && t <= prev.end + .06, slur = cont && !!o.slur;
    // (o.tie: the note before carries on at its pitch, no new bow or breath, only its strength moving to v; o.open: the
    // note has no ending yet and stops at its end, for a page that learns later whether it is tied on or let go)
    const tie = cont && !!o.tie && prev.m === m, t0 = tie ? prev.t0 : t;
    const waves = windWaves(kind, m), r1 = mtof(m) / sr;
    const [ta0, over0, flat] = K.att, acc = o.accent ? 1 : 0;
    // (o.att: seconds to speak, for a pad's slow swell; a section eases in slower the softer it plays, K.attP at v .3)
    const ta = o.att != null ? Math.max(.005, o.att / 3) : K.attP ? ta0 * Math.pow(K.attP / ta0, clamp((.8 - v) / .5, 0, 1)) : ta0;
    const overBase = tie || slur ? 0 : o.soft ? (K.softOver || 0) * over0 : over0 * (.6 + .8 * acc) * (.8 + .4 * rr());
    const over = overBase, tr = o.stacc ? .018 : o.fall || o.doit ? .09 : K.rel || .045;
    const depth = o.vib == null ? vibDef : o.vib;
    // (o.spic, on a bowed note: spiccato, the bow thrown at the string and off it. It speaks at once with a bite of bow
    // noise and rings on after the bow leaves, however long the note's slot is)
    const sp = o.spic && BOW && !tie ? spicOf(v) : null;
    const softTa = K.softTa || [1.8, 1.6];
    const [tgGap, tgDipN, tgDipS, tgTc] = K.tongue || [.028, .12, .45, .006];
    let s, n0, A = waves;
    if (cont) {
      // carry on from where the last note left the players: the same breath, each at the same place in their cycle.
      // The last note's own events run on through the fade, so the first few milliseconds here are that note's sound.
      s = clone(W.snap.s); A = W.snap.waves;
      // (after an open note, from its copy, which sits before its end: a note carried on from a little after that end
      // started after the open note's samples had stopped, and left a gap of silence between the two)
      n0 = prev.open ? W.snap.n : Math.max(W.snap.n, blk(N(t - .035)));
      // (a tie keeps everything the note before had planned up to its end: it is the same note)
      const cutN = tie ? N(prev.end) : Math.max(n0 + WIND_FADE, N(Math.min(prev.end, t - .03)));
      s.ev = s.ev.map(ev => ev.filter(e => e.n < cutN)); s.lev = s.lev.filter(e => e.n < cutN);
    } else { s = fresh(); n0 = blk(N(t)); }
    seats.forEach((S, p) => {
      if (tie) {
        // the same bow: the strength moves to v if it changes (over o.att, else quickly), the vibrato carries on, or
        // arrives as it would have on a note this long, and the note ends at its new end
        const tEv = o.att != null ? Math.max(.005, o.att / 3) : .03, eNew = v * (W.ef[p] || 1);
        const ev = o.att != null || v !== prev.v ? [USE_EB ? { n: N(t), e: eNew, tc: tEv, eb: eNew, ebtc: tEv } : { n: N(t), e: eNew, tc: tEv }] : [];
        if (o.to != null) { const t1 = Math.max(t + .05, (t + end) / 2), eTo = clamp(o.to, .02, 1), tcTo = (end - t1) / 2.5; if (end > t1) ev.push(USE_EB ? { n: N(t1), e: eTo, tc: tcTo, eb: eTo, ebtc: tcTo } : { n: N(t1), e: eTo, tc: tcTo }); }
        if (!W.vib && depth > 0 && end - t0 > .45) ev.push({ n: N(Math.max(t, W.tp[p] + .22)), vd: depth, va: brass || BOW ? 0 : .04, vtc: .14 });
        if (!o.open) ev.push({ n: N(end), e: 0, tc: tr });
        s.ev[p] = s.ev[p].concat(ev).sort((x, y) => x.n - y.n);
        return;
      }
      const tp = W.tp[p] = Math.max(0, t + (slur ? 0 : S.lag * (.5 + rr()))), e = v * (W.ef[p] = .96 + .08 * rr()), ev = [];
      if (sp) {
        ev.push({ n: N(tp), e: e * sp.over, tc: sp.at, r: r1 });
        if (sp.ling > 0 && sp.ring2 > 0) ev.push({ n: N(tp + sp.hold), e: e * sp.ling, tc: sp.ring }, { n: N(tp + sp.hold + (sp.lt || sp.ring * 2)), e: 0, tc: sp.ring2 });
        else ev.push({ n: N(tp + sp.hold), e: 0, tc: sp.ring });
        ev.push({ n: N(tp), vd: 0, va: 0, vtc: .03 });
        if (!cont) ev[0].e0 = 0;
        s.ev[p] = s.ev[p].concat(ev).sort((x, y) => x.n - y.n);
        return;
      }
      const tcAtt = ta * (o.soft ? (cont ? softTa[1] : softTa[0]) : (cont ? .8 : 1));
      if (!cont) ev.push({ n: N(tp), e: e * (1 + over), e0: 0, tc: tcAtt, r: r1 });
      else if (slur) ev.push({ n: N(tp), e, tc: .03, r: r1, rtc: K.glide });
      else ev.push({ n: N(tp - tgGap), e: e * (o.soft ? tgDipS : tgDipN), tc: tgTc }, { n: N(tp), e: e * (1 + over), tc: tcAtt, r: r1 });
      if (USE_EB) {
        // decoupled timbral brightness envelope: brass blat (bover) or woodwind harmonic bloom (tb)
        const tb = K.tb != null ? K.tb * (o.soft ? (K.softTb || 1.2) : 1) : tcAtt;
        const bstart = K.bstart == null ? 0 : K.bstart;
        const bover = slur ? 0 : (K.bover || 0) * (o.soft ? (K.softBover || .35) : (.75 + .5 * acc));
        if (bover > 0) {
          const btc = K.btc || Math.max(.005, tcAtt * .5), btau = K.btau || .055, ebPk = clamp(e + bover, 0, 1);
          ev.push({ n: N(tp), eb: ebPk, eb0: cont ? undefined : e * bstart, ebtc: btc });
          ev.push({ n: N(tp + btc * 2.5), eb: e, ebtc: btau });
        } else if (slur) {
          ev.push({ n: N(tp), eb: e, ebtc: .03 });
        } else {
          ev.push({ n: N(tp), eb: e, eb0: !cont ? e * bstart : (K.bcont != null ? e * K.bcont : e * bstart), ebtc: tb });
        }
      }
      if (o.fp) ev.push({ n: N(tp + .07), e: e * .3, tc: .03 });
      else if (over) ev.push({ n: N(tp + ta * 3), e, tc: K.ovRel || .06 });
      if (o.to != null) { const t1 = Math.max(tp + ta * 6, (tp + end) / 2), eTo = clamp(o.to, .02, 1), tcTo = (end - t1) / 2.5; if (end > t1) ev.push(USE_EB ? { n: N(t1), e: eTo, tc: tcTo, eb: eTo, ebtc: tcTo } : { n: N(t1), e: eTo, tc: tcTo }); }
      if (!o.open) ev.push({ n: N(end), e: 0, tc: tr });
      // a brass note starts a little flat and the lips settle it
      if (!slur && flat) ev.push({ n: N(tp), sc: -flat * (o.soft ? .5 : 1) * (.6 + .8 * rr()) });
      if (o.fall || o.doit) ev.push({ n: N(end - .02), r: r1 * Math.pow(2, (o.doit || -o.fall) / 12), rtc: .07 });
      // vibrato after the note has settled, on notes long enough to have one
      ev.push({ n: N(tp), vd: 0, va: 0, vtc: .03 });
      if (depth > 0 && dur > .45) ev.push({ n: N(tp + .22), vd: depth, va: brass || BOW ? 0 : .04, vtc: .14 });
      // a lip trill between the note and the one o.shake semitones above, about seven times a second
      if (o.shake) ev.push({ n: N(tp), sh: o.shake * 100, shr: Math.min(.3, dur / 3), shf: 6.5 + rr() }, { n: N(end + .1), sh: 0, shr: .01, shf: 7 });
      s.ev[p] = s.ev[p].concat(ev).sort((x, y) => x.n - y.n);
    });
    // the tongue's puff (a slur or a tie has none)
    if (!slur && !tie) { s.lev.push({ n: N(t), puff: (o.soft ? .25 : .6 + .5 * acc) * v * dB(K.breath[2] + 12) / Math.sqrt(np) }); if (sp) { s.lev.push({ n: N(t), bite: sp.bite * v * dB(K.breath[2] + 12) / Math.sqrt(np), bt: sp.bt, br: sp.br || 0 }); if (sp.damp > 0) s.lev.push({ n: N(t), sd: 1, sdtc: .006 }, { n: N(t + sp.hold), sd: .04, sdtc: sp.damp }); } else if (s.sd < 1 || s.sdT < 1) s.lev.push({ n: N(t), sd: 1, sdtc: .006 }); s.lev.sort((x, y) => x.n - y.n); }
    // an open note stops a block after its end, and keeps its copy where a tie on from its end starts; a spiccato note
    // runs on until its ring has died
    const spTail = sp ? (sp.ling > 0 && sp.ring2 > 0 ? (sp.lt || sp.ring * 2) + 6 * sp.ring2 : 6 * sp.ring) : 0;
    const n1 = Math.max(n0 + WIND_CB, o.open ? blk(N(end)) + WIND_CB : blk(N(sp ? t + .05 + sp.hold + spTail : end + 6 * tr + .03)) + WIND_CB);
    // where a following note would carry on from: late in this one, before the overlap a slur allows
    const snapAt = Math.max(n0, blk(N(end - (o.open ? .035 : .16)))), sw = cont ? blk(N(t)) : n0;
    const rW = USE_EB ? windWaveRms(kind, m) : null;
    if (cont && W.snap.n < n0) {
      const tmp = s.sd < .9999 || s.sdT < 1 || s.lev.some(e => e.sd != null && e.n < n0) ? { n0: W.snap.n, L: new Float32Array(n0 - W.snap.n), R: new Float32Array(n0 - W.snap.n) } : null;
      run(s, W.snap.n, n0, A, A, 1e15, tmp, -1, W.snap.rW || rW);
    }
    W.snap = null;
    const out = { n0, L: new Float32Array(n1 - n0), R: new Float32Array(n1 - n0) };
    run(s, n0, n1, A, waves, sw, out, snapAt, rW);
    if (W.snap) W.snap.rW = rW;
    if (cont) for (let i = 0; i < WIND_FADE && i < out.L.length; i++) { const f = i / WIND_FADE; out.L[i] *= f; out.R[i] *= f; }
    // (an open note stops at full strength; whatever follows it has faded it out long before, but if nothing does, as
    // when a page stops, its last block fades to nothing rather than ending in a click)
    if (o.open) { fadeEnd(out.L, WIND_CB); fadeEnd(out.R, WIND_CB); }
    if (tie) W.vib = W.vib || (depth > 0 && end - t0 > .45); else W.vib = !sp && depth > 0 && dur > .45;
    W.last = { t, t0, m, end, v, open: !!o.open };
    return { n0, L: out.L, R: out.R, fadePrev: cont ? n0 : null, t, m, end };
  };
  W.reset = () => { W.snap = null; W.last = null; };
  return W;
}
// A section of wind players for one AudioContext, playing one line. opt: kind (see WIND_KINDS), out, seed, players
// (1 to 6, in up to three desks), spread (cents between the outer players), width (0..1, how far apart they sit), vib
// (vibrato depth in cents on long notes; default none for the brass, the kind's for the flutes), track(src, end) (told
// about every source it starts, for a page that stops them itself).
// note(t, m, v, dur, o): t start, m MIDI, v how hard it is blown (0..1), dur seconds. o: slur (move to it from the
// note before without tonguing), soft (a gentle "da" instead of "ta"), accent, stacc (a short release), to (strength
// at its end: a crescendo or fade), fp (loud, then at once soft), vib (cents), fall / doit (semitones the pitch drops
// or rises as the note ends), shake (semitones of a lip trill across the note), open (no ending yet: it stops at its
// end, and the page follows it with a tie on or a short tie that lets it go), tie (carry the note before on at the same
// pitch, only its strength moving to v, over att seconds if given). A note that starts as the one before ends, or a
// little after, carries on the same breath.
function createWinds(ac, opt, KINDS, dflt) {
  opt = opt || {};
  const sr = ac.sampleRate, line = windLine(sr, opt, KINDS, dflt), out = opt.out || ac.destination;
  // (live: every note handed over and not yet over, each { src, g, end, off: when the next one began fading it out })
  const W = { ac, out, kind: line.kind, line, cur: null, live: [] };
  W.note = (t, m, v, dur, o) => {
    const res = line.note(t, m, v, dur, o), now = ac.currentTime;
    if (res.fadePrev != null && W.cur) {
      const a = res.fadePrev / sr, g = W.cur.g.gain;
      g.setValueAtTime(1, a); g.linearRampToValueAtTime(0, a + WIND_FADE / sr);
      try { W.cur.src.stop(a + WIND_FADE / sr + .005); } catch (e) { /* already stopped */ }
      W.cur.off = a;
    }
    const len = res.L.length, t0 = res.n0 / sr, end = t0 + len / sr;
    // a note handed over after it was already over (a late timer, a hidden tab): nothing to start (and a note dropped
    // at the door, no samples at all, leaves the one before as it was)
    if (end <= now) { if (len) W.cur = null; return { t: res.t, m: res.m, end: res.end }; }
    const b = ac.createBuffer(2, len, sr);
    if (b.copyToChannel) { b.copyToChannel(res.L, 0); b.copyToChannel(res.R, 1); } else { b.getChannelData(0).set(res.L); b.getChannelData(1).set(res.R); }
    const src = ac.createBufferSource(), g = ac.createGain(); src.buffer = b; src.connect(g); g.connect(out);
    if (t0 >= now) src.start(t0); else src.start(now, now - t0);
    src.addEventListener('ended', () => { src.disconnect(); g.disconnect(); });
    W.cur = { src, g, end, off: null };
    W.live = W.live.filter(x => x.end > now); W.live.push(W.cur);
    if (opt.track) opt.track(src, end);
    return { t: res.t, m: res.m, end: res.end };
  };
  // every note still to sound stops, not only the last handed over (a note already fading under the next one is
  // left to finish its fade, a few milliseconds)
  W.stopAll = t => {
    if (!fin(t)) t = ac.currentTime;
    for (const x of W.live) if (x.end > t && (x.off == null || x.off > t)) {
      const g = x.g.gain; g.cancelScheduledValues(t); g.setValueAtTime(1, t); g.linearRampToValueAtTime(0, t + .02);
      try { x.src.stop(t + .03); } catch (e) { /* already stopped */ }
    }
    W.live = []; W.cur = null; line.reset();
  };
  // (a section keeps no nodes of its own: each note's leave the graph as it ends)
  W.dispose = W.stopAll;
  return W;
}
// Build the waves of every note in [lo, hi] for one kind ahead of time, nearest the middle first, and with sr the
// breath at that sample rate (a few milliseconds a kind); with a budget (ms) it stops early and returns false, so a
// page can call it again on the next idle moment.
function warmWinds(budgetMs, kind, lo, hi, sr) {
  const K = kindOf(kind); if (!K) return true;
  lo = lo == null ? K.range[0] : lo; hi = hi == null ? K.range[1] : hi;
  const clock = typeof performance !== 'undefined' ? performance : Date, t0 = clock.now(), mid = (lo + hi) / 2;
  if (sr) { windHiss(kind, sr); if (budgetMs != null && clock.now() - t0 > budgetMs) return false; }
  const todo = []; for (let m = lo; m <= hi; m++) if (!WIND_WAVES.has(kind + ':' + m)) todo.push(m);
  todo.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
  for (const m of todo) { if (budgetMs != null && clock.now() - t0 > budgetMs) return false; windWaves(kind, m); }
  return true;
}

// ===================== bowed strings =====================
// What the measurements of recorded players showed (calibration/str_env.py, on the tonejs-instruments violin, cello and
// double bass, all bowed, CC BY 3.0), and what these strings do about each:
//  - A bowed note is a steady tone, as a blown one is: its harmonics in tune with each other, each at its own level
//    while the bow keeps moving. So the strings are played by the winds' engine, from their own measurements
//    (STRING_CAL: every recorded note's harmonic levels and the shape of its wave, as for the winds).
//  - What a bowed string has that a wind doesn't is its wooden body, a thicket of resonances that colours each note
//    differently. As the vibrato swings the pitch, every harmonic slides up and down the sides of those resonances,
//    so its level swings too, up on one harmonic while down on the next: on the recorded cello by 1 to 10 dB across a
//    vibrato 10 to 15 cents wide. That shimmer is most of what makes a string section sound like strings. Each
//    note here has its waves three times over (at the vibrato's flattest, middle and sharpest, every harmonic moved by
//    its measured swing) and the vibrato moves between them.
//  - The violin's vibrato is 5 to 6 times a second and about 23 cents wide, the cello's as fast and 10 wide; the
//    recorded double bass has none to speak of. Bow noise sits 30 to 40 dB under the tone between the harmonics,
//    strongest from 500 Hz to 4 kHz on the violin, lower on the cello and the bass.
//  - The recorded violin speaks in about 50 ms, the cello and the bass in 200 to 300 (their players eased each note
//    in); a bow lifted off a string lets it ring on a moment, longer the bigger the instrument.
//  - A section (violins, violas, cellos, basses) is measured from recorded sections (calibration/sec_env.py, on the
//    violin and cello sections of VSCO 2 Community Edition, CC0, each note at two strengths). One player up close is
//    10 to 25 dB brighter in its upper harmonics than a section across a room, so a section's levels are its own,
//    measured by power (STRING_CAL's violins and cellos); each of its players still swings as a solo player does.
//  - A recorded section is wide: its two channels are alike by only 0.1 to 0.4 above 250 Hz, where players panned
//    across the stereo picture alone stay alike by about 0.75. A spaced pair of microphones is what does it, each
//    player reaching one a fraction of a millisecond before the other, so here each player is heard that way.
//  - Its harmonics wobble 4 to 6 dB as the players drift in and out of step, and its vibrato blurs (deep, at no one
//    clear rate): six players a few cents apart, with vibratos up to 15% apart in rate, do the same.
//  - Soft, a section swells in over about a second; loud, the violins speak in about 0.25 s and the cellos in 0.06.
//    Between its two strengths every harmonic grows about 1.4 dB for each dB the first does, which the solo
//    players here take too (they were recorded at one strength).
// The viola, which nobody recorded here, is the violin a little bigger: each note takes the violin's from three
// semitones up, so its body sits that much lower.
const STRING_CAL = {
  violin: {
    notes: [55, 57, 60, 64, 67, 69, 72, 76, 79, 81, 84, 88, 91, 93, 96],
    lv: ['TMAOEFUKMOIOQNSNRVNTPVUTRPVYXWWUcbZfgeje', 'EBDAEJAEBCAJGHKLKLGFIHHQOMTNRSTWTYYZadec',
      'BALLSPPRKUWWTRPRTVWcbddcghijllnpqopoprtr', 'AEDJKMFMLMLMKNPVVWXZYVXacdeddfhghhik',
      'EBAEIAJJGGKMNPTWVVXXbbbbdeefdd', 'DAIJALIIKDHQQVQUTaZaWccaYce',
      'AKPOOSOOSYbYbaeikgieik', 'AEDDBEDLJLMTWSVWUY',
      'ACBBBEIGIOQMRRT', 'AHIIJPNQVXUXW',
      'AFKJLPQYVZW', 'AADGGNLQQ',
      'AAEFOQS', 'DAIMQR',
      'AAHSU'],
    ph: ['ARA4bUdD................................', 'As6Y2ENnnAMYfnz.1.X.....................',
      'AhJG....................................', 'A5B5ZmMRy.j.ns17Dr..................',
      'Ar.X..........................', 'A..........................',
      'A/rfr.QNMxYfM.P..j.y..', 'A.................',
      'AG0............', 'A.b..........',
      'A..W.......', 'A........',
      'A......', 'A.....',
      'A....'],
    vam: ['', '',
      'ehigcbmclargnjgrkmejligl', 'dhebggZihgggXbaccmdjjogg',
      '', '',
      '', 'hgjcnhniigljdeigch',
      '', 'hhelhililnkjh',
      'cijgijgegef', 'hgijnopsq',
      'cfedecb', '',
      ''],
    vib: [5.53, 23.3], rise: 0.05, noise: [-60.9, -47.1, -34.8, -39, -33.7, -31.9, -37.4, -42] },
  cello: {
    notes: [36, 38, 39, 40, 41, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 69, 71],
    lv: ['VFAENLTXWSVTLVeaRZUdcedYfgZXWdaVfaVdaYaa', 'aAAFENMNYNLQRYQNTURYYedZUTZVXSaYSYVbWWeh',
      'ZEBAWNNWSTRONUMZTYXafeYSTZWgWXYTQSbcdXag', 'WCAJTTbTXRTUSRbgdZdjcfYYUVXgcVaXhacdipjr',
      'OAAGDJSLSPMQLTVdQVTbSPXVZZVPXUcVbZZjmZde', 'FAMPSXRQUWWUedZbdbWZYXehaZgahonmgjkllorq',
      'HAGTNYVTTTRZbWaYcUdSUcWbTXcfinqhjhimrqut', 'DAHMUTTQSYbZadZYVaSSZTXdWfjrpalinloqv27/',
      'BACEHPLOJMWPXXUPWPQTQTaVZiiafbfnkknsz++/', 'HAMKMMMPMPSWTdXWddQQcXemebdfgklsyu9z65//',
      'DAINKOOKSPQWVTUQcXPYWZedbagchmluvwx2/634', 'BAHTKLLKSUUXQTRUaTXUdimhfmjm244646656664',
      'AIKIPLONWSXWUcTXXZVfhckfdhqtqut08323ur11', 'DAILGMMOVVSNSRVTWTaabdecckpnsqvtrrqoqquv',
      'AHPORUPUVXXYZbYZcfhfgllnrqx025zzwvwx41vx', 'ABKIGKNUZROORRXUUYXbcgiloqrsrnkqqswrsxsq',
      'AGTMQLSVbRVVPSXeZdbZgfkoqsopnomnrootsqsr', 'BAEFIHNMMFIQKLVMLQPSWXXcacfacegdagebhkml',
      'AMUPOUeZRUcYceebcbhgmqnulooppqmltprrvvvz', 'APULNTbeXUSbbfcggilstzsrtux1osuw2/94////',
      'AOMLGRSNJPOUVabWacmpwhfmlrmjmmrtusvw02zx', 'ORAHMNVTTMOXUXYXZcgkhgfagjhihfjknnmmoprq',
      'JRAKPSWVULNWUXbZadhkhfeagliiihikmllloqss', 'AQOGNQJJNTROVUYaafeaaaXdcefbggfkhhjpnrpp',
      'AHBHHIENMPKMQVXYbYUXYVZZaYdcbgfghklmkloq', 'ACHIIEFKIIMLTZaZaVZZXZaaXbdegfhnmpoonu',
      'AFGHLFKLPJPOUXYYVXXVUZaZecfdhmnpmkrw', 'AHCKMHINQRRVcaZabYecebfejgjmkmmnp',
      'AQCHGIKTKKRXZWXYUZYZVccgfinlnmnx', 'AIJMMOROQVcebadZcfaefhjomoo',
      'GBDFANONWVSRWWZWbZafgijk'],
    ph: ['AkKqWc4J7eWt/I..EPd.....................', 'ATKx6WKU................................',
      'Ac8l.U4.................................', 'Ac5RWvFmvv6zbHz.........................',
      'AXDWtQX7i9nqYA.H........................', 'AS2+xU+v2sW.yw...M......................',
      'A4W5d0/bJPEV...Z........................', 'ApMb0cHf6qgSfxh8VUdn8eAIN....j........Z.',
      'A7m+rbDMI6CcnvRu46cNjc.yHV.4.e..........', 'Aoxryr30.DA16.t.........................',
      'Ao9TukhzEYLRUw5u..z.................g...', 'Ahx2qFz6IC1qovy3.p......................',
      'A34bYdwmWIVzUWwcwmyX4zU..O...f.....K....', 'AE5y.w3.................................',
      'AdH5gT.t................................', 'A6acH2d.................................',
      'AhIi3En.b9..H./.........................', 'A2z.B...................................',
      'AFJnUjnsSPjm.........wn.................', 'ALoDoD/xtFO..i...cJ7hM....Y..O..........',
      'A.nV..VJ................................', 'A.......................................',
      'A.......................................', 'Ast2J.Fen4..............................',
      'AE/A/Zdg................................', 'A./...................................',
      'AU6/................................', 'A................................',
      'AojThZ...2......................', 'AKoGN......................',
      'AmQm8...................'],
    vam: ['', '',
      'idWgRomMbdgkqZphuxicQdTs', 'hkhlgel2oiuceghlWuUmvrZn',
      'gZfXhejclSWgdclraahdedbm', 'iajjuGak/kcO/7guB3wLx8sJ',
      'hhghfklhspgeZlakhmboiqrl', 'ggeUdbeOsgjiSqXZsWffXjfT',
      'hglgghdiifijXjnkceclgmog', '',
      'ifYaVUPZXXqOZdZAA/vduOwQ', 'mcWVPcWzl3VPii0pN0FgA/kV',
      'fiIZxIecTAcaZzUI7KacAmgo', '',
      'jomHbsankZfecWWNgtqOqngV', 'gegdndebkckZmbUacYgXYeci',
      'kWTimwznWhgXsigggpdb2oYf', '4iSlrAelVb/cqWLbcluYjctj',
      '', 'dREZperVjaXegchfmglThUuq',
      'fjcccaigbeidigfechekkdde', 'qXpi1k1ehcntegaUMvKnvglZ',
      'ydsQ+2pfgcsrgicWVgRrxgog', 'cZimXmmQwgpnT/VssgtngSig',
      '', '',
      'jJp2acbhZmpgghdgdlngigld', 'TmhclljgZXOTOVKQNLhVdOaW',
      '', '',
      ''],
    vib: [5.48, 9.5], rise: 0.28, noise: [-47.7, -42, -47.8, -41.4, -39.1, -44.3, -54.5, -65.8] },
  contrabass: {
    notes: [30, 31, 34, 36, 38, 40, 42, 44, 45, 49, 52, 56, 59],
    lv: ['QAFHKVNPLJWMVcQXZaYaZVRTRXWVSWURWbYZfZen', 'MAECPNGLMTNOKTSTQTRVOQOSWVUUSWYYXdaehlji',
      'IAIQSWRQdUaebaZgdVYbbfcfebdjfdlmpmnltuqn', 'ADCEQRPQTSYPeSaPWWSWUSVZdadfeijnklpnlnmn',
      'AKKQRPTQbaaWcSXTbYaYYbbadnhljkpnnlmmpotr', 'GAHIKKKKUUPQUNPSQOTVXYZWZdcfZdecggfkilkj',
      'AGJJRKSMPPOQTUQPWVUWZhdcffhghflljpqlqomp', 'AFUMRbWbXWdeYbaafehhhjkglmlknqtqqmuppuuw',
      'ANMNQTPTUVPTZYZXcaehdeZcbgjjjnoiljloooop', 'AGDENNMLPRUPWXecWcXZaaffkffglljkjimmoopo',
      'AHHDNPMNHTPabVaYaaeheadejigihlknnnljonlk', 'ACFRKMPPNUdZaadedcfkhkhknnknoomjillnosrt',
      'ALUTUQVXbZdcikmimnjqsprtsqoortxwzzyxxy01'],
    ph: ['A.......................................', 'A.......................................',
      'ALFyDGPtt5TU/T..........................', 'AlwA9HHBl2IY.Cvi.Z.........5............',
      'A0of33uNA4LKgh/S07AF4...................', 'A.......................................',
      'AtrcTspvxRvwNqyQY.......................', 'A70Ug/n.i...............................',
      'A.h6.1..................................', 'ARU5u8OG8zPt5MR.8b.i..........+.........',
      'A3yg7D+QqERq+hzD.UN.....................', 'AODSKngDth.....In.......................',
      'A.Bum.kJ.Dl.............................'],
    vam: ['', '',
      '', '',
      '', '',
      '', '',
      '', '',
      '', '',
      ''],
    vib: [0, 0], rise: 0.23, noise: [-31.4, -38.4, -37.1, -35.6, -37.2, -50, -52.1, -61.8] },
  violins: {
    notes: [55, 57, 59, 62, 66, 69, 72, 76, 79, 83, 86],
    lv: ['bCAECHIKKKLMMLKOOQOQOTWUTWZZaacddcdedfgh', 'XAGHIHKMKLMQOPQQPSRTTVZYZbccddfefggiijkk',
      'MAEDHILJJKKMQOOQPTSUXYYZaccdefghhikkllmm', 'DAEHGIJKNMQQOMQSTWWXaabcdehhiijklmlmmnoo',
      'BBADEDGGJJLQRTTTUVXYabddfghhhhijjklllmmm', 'ADHIFJLMLQTVWXYYZdefhijjklllmnoppqq',
      'AHLIKLNQSVUVXYbddghhiikmnonoo', 'BABDDHHNPQRUWWXXabdffhh',
      'ACBDGHJKNRUVXYYZZbc', 'AEFIKMOTVYYZadd',
      'BAFHKMTUWYZce'],
    ph: ['A.......................................', 'A.......................................',
      'A.......................................', 'A.......................................',
      'A.......................................', 'A..................................',
      'A............................', 'A......................',
      'A..................', 'A..............',
      'A............'],
    vam: ['', '',
      '', '',
      '', '',
      '', '',
      '', '',
      ''],
    vib: [5.53, 23.3], rise: 0.27, noise: [-60.9, -47.1, -34.8, -39, -33.7, -31.9, -37.4, -42] },
  cellos: {
    notes: [36, 40, 43, 47, 50, 53, 57, 60, 64, 67, 71, 74, 77],
    lv: ['bECGAGOLKKKPKQORPQOQQVQUTUUWUUUWVXVZXXXX', 'GBEAPKJIIOPOSOOSUTUUVXVVYWVWXWYZZXZabcdd',
      'CAGIKJNQRRRRUSXWVVVWXWXYYbcaabeeffhghggh', 'BICIKJNOMNSVVVVUUYYWWYXabddeehggggijlllj',
      'ACIGDNMPQTSTSSUTTYVYYbacfeeffhjjjjijjjjk', 'GAJFEMHQNNPQSQTRTTTXZXZaZcdfecdffgghhjjk',
      'ADIHJNOQQRSWUTVYZbcedgfgihjijknonnmllmop', 'AKHJMILMPPPQRVWYXXZZaabbcfghfedghiiijjij',
      'ADFJIPLPRQTVXYaaZaadffhffjkjjkiklllmmmmn', 'AGKHLKNNQSTVXYaZbcccdfgfighjhkjkjnppqrr',
      'ABEGGJJMOSSUSVXZZbbdcdegfhikmmn', 'AEDGIKORSTUXZZcccdfghiklmo',
      'AGEHKPTVTXZacedegiknno'],
    ph: ['A.......................................', 'A.......................................',
      'A.......................................', 'A.......................................',
      'A.......................................', 'A.......................................',
      'A.......................................', 'A.......................................',
      'A.......................................', 'A......................................',
      'A..............................', 'A.........................',
      'A.....................'],
    vam: ['', '',
      '', '',
      '', '',
      '', '',
      '', '',
      '', '',
      ''],
    vib: [5.48, 9.5], rise: 0.06, noise: [-47.7, -42, -47.8, -41.4, -39.1, -44.3, -54.5, -65.8] },
};
addCal(STRING_CAL);
// The kinds, as for the winds (src, range, bright, att, breath: here the bow's bite as a note starts, vib, glide,
// wob), and: bow (a bowed string: its waves swing with the vibrato), swing (the recording whose swing it takes, and how
// far the note moves on it, where that isn't its own: the recorded double bass has no vibrato, so it takes the
// cello's from an octave up, a body twice the size) and rel (how long the string rings on once the bow leaves it, s).
// A section also has: section, players (how many by default, up to six), width (how far across the stereo picture
// they sit, 1 the whole way), spread (cents between its most out-of-tune players), spaced (s: the most one player is
// heard earlier by one microphone than by the other) and attP (its attack's time constant at v .3; att's is at v .8).
// Nobody recorded a viola section or a bass section: the violas are the violins three semitones down, the basses the
// solo double bass played as a section.
const STRING_KINDS = {
  violin: { src: [['violin', 0, 1]], range: [55, 100], bow: true, bright: 1.4, att: [.04, 0, 0], breath: [3000, .8, -36], vib: [5.5, 23], glide: .035, wob: [3, .02, 1.2, .015], rel: .15 },
  viola: { src: [['violin', 3, 1]], range: [48, 88], bow: true, bright: 1.4, att: [.06, .05, 0], breath: [2400, .8, -38], vib: [5.4, 18], glide: .035, wob: [3, .02, 1.2, .015], rel: .18 },
  cello: { src: [['cello', 0, 1]], range: [36, 76], bow: true, bright: 1.4, att: [.12, 0, 0], breath: [1600, .8, -40], vib: [5.5, 10], glide: .04, wob: [3, .02, 1, .012], rel: .25 },
  bass: { src: [['contrabass', 0, 1]], swing: ['cello', 12], range: [28, 64], bow: true, bright: 1.4, att: [.12, 0, 0], breath: [800, .8, -36], vib: [5, 8], glide: .045, wob: [3, .02, 1, .012], rel: .35 },
  // the sections
  violins: { src: [['violins', 0, 1]], swing: ['violin', 0], range: [55, 100], bow: true, section: true, players: 6, width: 1, spread: 6, spaced: .0008, bright: 1.4, att: [.13, 0, 0], attP: 1.2, breath: [3000, .8, -36], vib: [5.5, 15], glide: .04, wob: [3, .02, 1.2, .015], rel: .3 },
  violas: { src: [['violins', 3, 1]], swing: ['violin', 3], range: [48, 88], bow: true, section: true, players: 6, width: 1, spread: 6, spaced: .0006, bright: 1.4, att: [.12, 0, 0], attP: 1, breath: [2400, .8, -38], vib: [5.4, 16], glide: .04, wob: [3, .02, 1.2, .015], rel: .32 },
  cellos: { src: [['cellos', 0, 1]], swing: ['cello', 0], range: [36, 76], bow: true, section: true, players: 6, width: 1, spread: 5, spaced: .00075, bright: 1.4, att: [.027, 0, 0], attP: .25, breath: [1600, .8, -40], vib: [5.5, 20], glide: .045, wob: [3, .02, 1, .012], rel: .35 },
  basses: { src: [['contrabass', 0, 1]], swing: ['cello', 12], range: [28, 64], bow: true, section: true, players: 4, width: .8, spread: 5, spaced: .0004, bright: 1.4, att: [.04, 0, 0], attP: .35, breath: [800, .8, -36], vib: [5, 12], glide: .05, wob: [3, .02, 1, .012], rel: .45 },
};
const kindOf = k => WIND_KINDS[k] || STRING_KINDS[k];
// Spiccato by how hard the bow is thrown (soft at v .3, loud at .8, between them in step), measured from a recorded cello
// section's: how fast it speaks (s), how far its strength overshoots a held note's, how long the bow stays on the string
// (s), how fast the string's ring dies after it leaves (s), its bite of bow noise (against a held note's) and bite
// decay (s), plus optional bite rise (s), linger shelf, linger delay (s) and late ring decay (s).
const STRING_SPIC = { p: [.056, 2.25, .068, .135, 68, .125, .030, .22, .18, .22, .055], f: [.062, 1.56, .086, .155, 112, .135, .032, .32, .20, .48, .075] };
function spicOf(v) { const u = clamp((v - .3) / .5, 0, 1), P = STRING_SPIC.p, F = STRING_SPIC.f, q = (i, d = 0) => (P[i] != null ? P[i] : d) + ((F[i] != null ? F[i] : d) - (P[i] != null ? P[i] : d)) * u; return { at: q(0), over: q(1), hold: q(2), ring: q(3), bite: q(4), bt: q(5), br: q(6), ling: q(7), lt: q(8), ring2: q(9), damp: q(10) }; }
// each harmonic's swing with the vibrato (dB per cent) on the measured note nearest m that has one
function bowSwing(ref, m) {
  const N = TCAL[ref].notes, V = WVA[ref] || []; let i = -1;
  for (let j = 0; j < N.length; j++) if (V[j] && (i < 0 || Math.abs(N[j] - m) < Math.abs(N[i] - m))) i = j;
  return i < 0 ? [] : V[i];
}
// A section of string players for one AudioContext, playing one line: everything as for createWinds (opt.kind one of
// STRING_KINDS: violin, viola, cello, bass, or a section of them, violins, violas, cellos, basses; vibrato on by
// default, at the kind's depth). note(t, m, v, dur, o): v how hard the bow digs in (0..1);
// o.slur moves to the note under the same bow, o.soft eases it in, o.accent bites, o.stacc lifts the bow at once,
// o.tie carries the note before on (a held chord tone into the next chord), o.open leaves its ending for later,
// o.spic plays it spiccato (thrown and rung on, whatever dur is: dur only says when the next note may carry on from it).
function createStrings(ac, opt) { return createWinds(ac, opt, STRING_KINDS, 'violin'); }

// One rate for every bank, the piano's, the guitar's and (once band.js is loaded) the band room's: a page that makes
// its AudioContext as it loads (it starts suspended, and its rate can be read) calls Instruments.rate(ctx.sampleRate)
// before it warms anything, so nothing is built at 44.1 kHz and then played resampled at 48. Above 50 kHz it sets
// bankRate's. Changing it empties every bank. Returns the rate the banks are built at.
function setRate(sr) {
  if (sr) { sr = bankRate(sr); pianoRate(sr); gtrRate(sr); if (Instruments.kit) Instruments.kit.rate(sr); }
  return PIANO_SR;
}
// each instrument's version is the library version its sound last changed in (the lab counts blind-test answers by it)
const Instruments = {
  version: '0.11.0', rate: setRate,
  piano: { version: '0.11.0', create: createPiano, warm: warmPiano, progress: pianoProgress, note: pianoNote, knock: pianoKnock, level: pianoLevel, decay: pianoDecay, shelf: pianoShelf, gain: pianoGain, stretch: pianoStretch, B: pianoB, cal: PIANO_CAL, PD, HEAD: PIANO_HEAD, XF: PIANO_XF, rate: pianoRate, get SR() { return PIANO_SR; } },
  guitar: { version: '0.11.0', create: createGuitar, warm: warmGuitar, progress: gtrProgress, note: gtrNote, knock: gtrKnock, level: gtrLevel, fade: gtrFade, pull: gtrPull, B: gtrB, shelf: gtrShelf, gain: gtrGain, cal: GTR_CAL, OPEN: GTR_OPEN, HEAD: GTR_HEAD, XF: GTR_XF, TAKES: GTR_TAKES, rate: gtrRate, get SR() { return GTR_SR; } },
  winds: { version: '0.11.0', create: createWinds, line: windLine, warm: warmWinds, waves: windWaves, air: windAir, kinds: WIND_KINDS, cal: WIND_CAL, E: WIND_E, EREF: WIND_EREF, P: WIND_P, FADE: WIND_FADE, slope: windSlope, level: windRefLevel },
  strings: { version: '0.10.0', create: createStrings, line: (sr, opt) => windLine(sr, opt, STRING_KINDS, 'violin'), warm: warmWinds, waves: windWaves, air: windAir, kinds: STRING_KINDS, cal: STRING_CAL, swing: bowSwing, FADE: WIND_FADE, spic: STRING_SPIC },
  util: { clamp, lerp, mtof, mulberry32, hash, gauss, dB, curve, biq, filt, fadeEnd, peakOf, addSine, toBuf, irBuf, retire, bankRate, fin, num, warn, door, fold },
};
root.Instruments = Instruments;
if (typeof module === 'object' && module.exports) module.exports = Instruments;
})(typeof globalThis !== 'undefined' ? globalThis : this);
