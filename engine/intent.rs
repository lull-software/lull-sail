//! The arithmetic of Sail's own small model (engine/intent.fret), a BERT encoder of six layers with 8-bit weights. It counts in the same
//! order as bench/intent/intent.c, so both give the same numbers to the last bit. bench/intent/pack.py writes the file with the weights.
const D: usize = 384;
const F: usize = 4 * D;
const DH: usize = D / 12;
const LAYERS: usize = 6;
pub const MAX: usize = 40;

struct Linear {
    /// What the weights of a row are multiplied by, one for each number it gives.
    scale: Vec<f32>,
    weights: Vec<i8>,
    bias: Vec<f32>,
}
struct Norm {
    gain: Vec<f32>,
    bias: Vec<f32>,
}
struct Layer {
    query: Linear,
    key: Linear,
    value: Linear,
    joined: Linear,
    attended: Norm,
    wide: Linear,
    narrow: Linear,
    done: Norm,
}
pub struct Encoder {
    word_scale: Vec<f32>,
    words: Vec<i8>,
    places: Vec<f32>,
    start: Norm,
    layers: Vec<Layer>,
    pool: Linear,
    labels: Linear,
    line: Vec<f64>,
}
pub struct Meaning {
    /// One number for each label, before they are made into chances.
    pub scores: Vec<f64>,
    /// Where the sentence points, as a vector of length 1.
    pub direction: Vec<f64>,
}

struct File<'a>(&'a [u8]);
impl File<'_> {
    fn take(&mut self, n: usize) -> Result<&[u8], String> {
        if n > self.0.len() {
            return Err("This model does not fit the engine.".into());
        }
        let (now, rest) = self.0.split_at(n);
        self.0 = rest;
        Ok(now)
    }
    fn floats(&mut self, n: usize) -> Result<Vec<f32>, String> {
        Ok(self.take(4 * n)?.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
    }
    fn small(&mut self, n: usize) -> Result<Vec<i8>, String> {
        Ok(self.take(n)?.iter().map(|b| *b as i8).collect())
    }
    fn linear(&mut self, gives: usize, takes: usize) -> Result<Linear, String> {
        Ok(Linear { scale: self.floats(gives)?, weights: self.small(gives * takes)?, bias: self.floats(gives)? })
    }
    fn norm(&mut self) -> Result<Norm, String> {
        Ok(Norm { gain: self.floats(D)?, bias: self.floats(D)? })
    }
}

/// `labels` is how many labels a model can have. The file does not say it, but only the right number uses the file up. Two numbers for
/// comparing sentences may follow.
pub fn open(path: &str, vocabulary: i64, labels: Vec<i64>) -> Result<Encoder, String> {
    let all = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
    let mut file = File(&all);
    let vocabulary = vocabulary as usize;
    let word_scale = file.floats(vocabulary)?;
    let words = file.small(vocabulary * D)?;
    let places = file.floats(MAX * D)?;
    let start = file.norm()?;
    let mut layers = Vec::new();
    for _ in 0..LAYERS {
        layers.push(Layer {
            query: file.linear(D, D)?,
            key: file.linear(D, D)?,
            value: file.linear(D, D)?,
            joined: file.linear(D, D)?,
            attended: file.norm()?,
            wide: file.linear(F, D)?,
            narrow: file.linear(D, F)?,
            done: file.norm()?,
        });
    }
    let pool = file.linear(D, D)?;
    let left = file.0.len();
    let size = |labels: &usize| labels * (4 + D + 4);
    let found = labels.iter().map(|n| *n as usize).find(|n| left == size(n) || left == size(n) + 8);
    let labels = file.linear(found.ok_or("This model does not fit the engine.")?, D)?;
    let line = exact(file.floats(file.0.len() / 4)?);
    Ok(Encoder { word_scale, words, places, start, layers, pool, labels, line })
}

/// Fret counts in 64 bits.
fn exact(l: Vec<f32>) -> Vec<f64> {
    l.into_iter().map(f64::from).collect()
}

type Four = [f32; 4];
fn four(a: &[f32]) -> Four {
    [a[0], a[1], a[2], a[3]]
}
/// A sum in four lanes, as the numbers come in fours.
fn add(sum: &mut Four, with: impl Fn(usize) -> f32) {
    for (l, s) in sum.iter_mut().enumerate() {
        *s += with(l)
    }
}
fn total(a: Four) -> f32 {
    a[0] + a[1] + a[2] + a[3]
}

#[inline(always)]
fn exp(a: f32) -> f32 {
    let a = a.max(-87.0);
    let n = (a * 1.44269504_f32).round_ties_even();
    let r = a - n * 0.693147181_f32;
    let mut p = 1.0 / 720.0;
    for c in [1.0 / 120.0, 1.0 / 24.0, 1.0 / 6.0, 0.5, 1.0, 1.0] {
        p = p * r + c
    }
    p * f32::from_bits(((n as i32 + 127) << 23) as u32)
}
/// Abramowitz and Stegun 7.1.26, off by 1.5e-7 at most.
#[inline(always)]
fn gelu(a: f32) -> f32 {
    let z = a.abs() * 0.707106781_f32;
    let t = 1.0 / (1.0 + z * 0.3275911_f32);
    let mut p = 1.061405429_f32;
    for c in [-1.453152027_f32, 1.421413741, -0.284496736, 0.254829592, 0.0] {
        p = p * t + c
    }
    let e = 1.0 - p * exp(-(z * z));
    a * 0.5 * (1.0 + e.copysign(a))
}

/// A row at a time in 14 bits: 8191 * 127 * 1536 still fits in 32. Gives what each row was divided by.
fn to_fixed(a: &[f32], width: usize, fixed: &mut Vec<i16>) -> Vec<f32> {
    fixed.clear();
    a.chunks_exact(width)
        .map(|row| {
            let top = row.iter().fold(1e-9_f32, |m, x| m.max(x.abs()));
            let by = 8191.0 / top;
            fixed.extend(row.iter().map(|x| (x * by).round_ties_even() as i16));
            top / 8191.0
        })
        .collect()
}
/// Both have a multiple of 16 numbers.
#[cfg(target_arch = "x86_64")]
fn dot(a: &[i8], b: &[i16]) -> i32 {
    use std::arch::x86_64::*;
    #[target_feature(enable = "avx2")]
    unsafe fn wide(a: &[i8], b: &[i16]) -> i32 {
        let mut sum = _mm256_setzero_si256();
        for (a, b) in a.chunks_exact(16).zip(b.chunks_exact(16)) {
            let a = _mm256_cvtepi8_epi16(_mm_loadu_si128(a.as_ptr().cast()));
            sum = _mm256_add_epi32(sum, _mm256_madd_epi16(a, _mm256_loadu_si256(b.as_ptr().cast())));
        }
        std::mem::transmute::<__m256i, [i32; 8]>(sum).iter().sum()
    }
    if std::is_x86_feature_detected!("avx2") {
        return unsafe { wide(a, b) };
    }
    plain_dot(a, b)
}
#[cfg(not(target_arch = "x86_64"))]
use plain_dot as dot;
fn plain_dot(a: &[i8], b: &[i16]) -> i32 {
    a.iter().zip(b).map(|(a, b)| *a as i32 * *b as i32).sum()
}
impl Linear {
    /// Each weight row meets every word before the next one, so the weights pass the cache once.
    fn run(&self, from: &[f32], fixed: &mut Vec<i16>) -> Vec<f32> {
        let gives = self.scale.len();
        let takes = self.weights.len() / gives;
        let step = to_fixed(from, takes, fixed);
        let mut to = vec![0.0; step.len() * gives];
        for (r, row) in self.weights.chunks_exact(takes).enumerate() {
            for (i, word) in fixed.chunks_exact(takes).enumerate() {
                to[i * gives + r] = dot(row, word) as f32 * self.scale[r] * step[i] + self.bias[r]
            }
        }
        to
    }
}
impl Norm {
    /// `a` becomes the norm of `a + b`, row by row.
    fn add(&self, a: &mut [f32], b: &[f32]) {
        for (a, b) in a.chunks_exact_mut(D).zip(b.chunks_exact(D)) {
            let mut sum = Four::default();
            for (a, b) in a.chunks_exact_mut(4).zip(b.chunks_exact(4)) {
                a.iter_mut().zip(b).for_each(|(a, b)| *a += b);
                add(&mut sum, |l| a[l])
            }
            let mean = total(sum) / D as f32;
            let mut square = Four::default();
            for a in a.chunks_exact(4) {
                add(&mut square, |l| (a[l] - mean) * (a[l] - mean))
            }
            let by = 1.0 / (total(square) / D as f32 + 1e-12).sqrt();
            for (a, (gain, bias)) in a.iter_mut().zip(self.gain.iter().zip(&self.bias)) {
                *a = (*a - mean) * by * gain + bias
            }
        }
    }
}
fn attend(q: &[f32], k: &[f32], v: &[f32]) -> Vec<f32> {
    let n = q.len() / D;
    let mut y = vec![0.0; q.len()];
    for head in (0..D).step_by(DH) {
        for i in 0..n {
            let part = |a: &[f32], i: usize| i * D + head..i * D + head + DH.min(a.len());
            let mine = &q[part(q, i)];
            let mut score = [0.0; MAX];
            for (j, s) in score[..n].iter_mut().enumerate() {
                let mut sum = Four::default();
                for (q, k) in mine.chunks_exact(4).zip(k[part(k, j)].chunks_exact(4)) {
                    let (q, k) = (four(q), four(k));
                    add(&mut sum, |l| q[l] * k[l])
                }
                *s = total(sum) * 0.176776695_f32 // 1 / sqrt(DH)
            }
            let top = score[..n].iter().fold(-1e30_f32, |a, b| a.max(*b));
            score[..n].iter_mut().for_each(|s| *s = exp(*s - top));
            let sum: f32 = score[..n].iter().fold(0.0, |a, b| a + b);
            for (j, s) in score[..n].iter().enumerate() {
                let s = s / sum;
                y[part(q, i)].iter_mut().zip(&v[part(v, j)]).for_each(|(y, v)| *y += s * v)
            }
        }
    }
    y
}

impl Encoder {
    /// The two numbers that make a chance of how close two directions are. Empty for a model that never learned to compare.
    pub fn line(&self) -> Vec<f64> {
        self.line.clone()
    }
    pub fn read(&self, ids: &[i64]) -> Result<Meaning, String> {
        let n = ids.len();
        if n == 0 || n > MAX || ids.iter().any(|i| *i < 0 || *i as usize >= self.word_scale.len()) {
            return Err("These are not words of this model.".into());
        }
        let mut x = Vec::with_capacity(n * D);
        for i in ids {
            let i = *i as usize;
            x.extend(self.words[i * D..(i + 1) * D].iter().map(|w| *w as f32 * self.word_scale[i]))
        }
        self.start.add(&mut x, &self.places);
        let mut fixed = Vec::new();
        for l in &self.layers {
            let [q, k, v] = [&l.query, &l.key, &l.value].map(|m| m.run(&x, &mut fixed));
            l.attended.add(&mut x, &l.joined.run(&attend(&q, &k, &v), &mut fixed));
            let mut f = l.wide.run(&x, &mut fixed);
            f.iter_mut().for_each(|a| *a = gelu(*a));
            l.done.add(&mut x, &l.narrow.run(&f, &mut fixed));
        }
        let mut direction = vec![0.0; D];
        for row in x.chunks_exact(D) {
            direction.iter_mut().zip(row).for_each(|(m, x)| *m += x)
        }
        let length = direction.iter().fold(1e-12_f32, |sum, m| sum + m * m).sqrt();
        direction.iter_mut().for_each(|m| *m /= length);
        let mut pooled = self.pool.run(&x[..D], &mut fixed);
        for y in &mut pooled {
            let e = exp(y.min(20.0) * 2.0);
            *y = (e - 1.0) / (e + 1.0) // tanh
        }
        Ok(Meaning { scores: exact(self.labels.run(&pooled, &mut fixed)), direction: exact(direction) })
    }
}
