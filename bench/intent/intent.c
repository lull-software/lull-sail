// The intent model's arithmetic (src/engine/intent.ts), a BERT encoder with 8-bit weights.
// Built into src/engine/intent.wasm with bench/intent/build.sh. No libc: it only computes.
#include <wasm_simd128.h>

enum { D = 384, F = 1536, HEADS = 12, DH = D / HEADS, LAYERS = 6, LABELS = 32, MAX = 40 };

typedef signed char i8;
typedef short i16;

static float x[MAX * D], y[MAX * D], q[MAX * D], k[MAX * D], v[MAX * D], f[MAX * F];
static i16 fixed[MAX * F] __attribute__((aligned(16)));
static float step[MAX], out[LABELS], mean[D] __attribute__((aligned(16)));
static int ids[MAX];

__attribute__((export_name("ids"))) int *ids_at(void) { return ids; }
__attribute__((export_name("out"))) float *out_at(void) { return out; }
__attribute__((export_name("mean"))) float *mean_at(void) { return mean; }

static inline float sum4(v128_t a) {
	return wasm_f32x4_extract_lane(a, 0) + wasm_f32x4_extract_lane(a, 1) +
	       wasm_f32x4_extract_lane(a, 2) + wasm_f32x4_extract_lane(a, 3);
}

static inline v128_t exp4(v128_t a) {
	a = wasm_f32x4_max(a, wasm_f32x4_splat(-87.0f));
	v128_t n = wasm_f32x4_nearest(wasm_f32x4_mul(a, wasm_f32x4_splat(1.44269504f)));
	v128_t r = wasm_f32x4_sub(a, wasm_f32x4_mul(n, wasm_f32x4_splat(0.693147181f)));
	v128_t p = wasm_f32x4_splat(1.0f / 720);
	const float c[] = {1.0f / 120, 1.0f / 24, 1.0f / 6, 0.5f, 1, 1};
	for (int i = 0; i < 6; i++) p = wasm_f32x4_add(wasm_f32x4_mul(p, r), wasm_f32x4_splat(c[i]));
	v128_t e = wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(n), wasm_i32x4_splat(127)), 23);
	return wasm_f32x4_mul(p, e);
}

// Abramowitz and Stegun 7.1.26, off by 1.5e-7 at most.
static inline v128_t gelu4(v128_t a) {
	v128_t z = wasm_f32x4_mul(wasm_f32x4_abs(a), wasm_f32x4_splat(0.707106781f));
	v128_t one = wasm_f32x4_splat(1);
	v128_t t = wasm_f32x4_div(one, wasm_f32x4_add(one, wasm_f32x4_mul(z, wasm_f32x4_splat(0.3275911f))));
	v128_t p = wasm_f32x4_splat(1.061405429f);
	const float c[] = {-1.453152027f, 1.421413741f, -0.284496736f, 0.254829592f, 0};
	for (int i = 0; i < 5; i++) p = wasm_f32x4_add(wasm_f32x4_mul(p, t), wasm_f32x4_splat(c[i]));
	v128_t e = wasm_f32x4_sub(one, wasm_f32x4_mul(p, exp4(wasm_f32x4_neg(wasm_f32x4_mul(z, z)))));
	v128_t erf = wasm_v128_or(e, wasm_v128_and(a, wasm_f32x4_splat(-0.0f)));
	return wasm_f32x4_mul(wasm_f32x4_mul(a, wasm_f32x4_splat(0.5f)), wasm_f32x4_add(one, erf));
}

// A row at a time in 14 bits: 8191 * 127 * 1536 still fits in 32.
static void to_fixed(const float *a, int n, int width) {
	for (int i = 0; i < n; i++, a += width) {
		v128_t top = wasm_f32x4_splat(1e-9f);
		for (int j = 0; j < width; j += 4) top = wasm_f32x4_max(top, wasm_f32x4_abs(wasm_v128_load(a + j)));
		float m = 0;
		float lanes[4];
		wasm_v128_store(lanes, top);
		for (int j = 0; j < 4; j++) m = lanes[j] > m ? lanes[j] : m;
		step[i] = m / 8191;
		v128_t s = wasm_f32x4_splat(8191 / m);
		for (int j = 0; j < width; j += 8) {
			v128_t lo = wasm_f32x4_nearest(wasm_f32x4_mul(wasm_v128_load(a + j), s));
			v128_t hi = wasm_f32x4_nearest(wasm_f32x4_mul(wasm_v128_load(a + j + 4), s));
			wasm_v128_store(fixed + i * width + j,
			                wasm_i16x8_narrow_i32x4(wasm_i32x4_trunc_sat_f32x4(lo), wasm_i32x4_trunc_sat_f32x4(hi)));
		}
	}
}

static inline float total(v128_t a) {
	return (float)(wasm_i32x4_extract_lane(a, 0) + wasm_i32x4_extract_lane(a, 1) +
	               wasm_i32x4_extract_lane(a, 2) + wasm_i32x4_extract_lane(a, 3));
}

// Each weight row meets every word before the next one, so the weights pass the cache once.
static const i8 *linear(const i8 *w, const float *in, int n, int width, float *to, int rows) {
	const float *scale = (const float *)w;
	const i8 *weights = w + rows * 4;
	const float *bias = (const float *)(weights + rows * width);
	to_fixed(in, n, width);
	for (int r = 0; r < rows; r++, weights += width) {
		int i = 0;
		for (; i + 4 <= n; i += 4) {
			const i16 *a = fixed + i * width, *b = a + width, *c = b + width, *d = c + width;
			v128_t sa = wasm_i32x4_splat(0), sb = sa, sc = sa, sd = sa;
			for (int j = 0; j < width; j += 8) {
				v128_t e = wasm_i16x8_load8x8(weights + j);
				sa = wasm_i32x4_add(sa, wasm_i32x4_dot_i16x8(e, wasm_v128_load(a + j)));
				sb = wasm_i32x4_add(sb, wasm_i32x4_dot_i16x8(e, wasm_v128_load(b + j)));
				sc = wasm_i32x4_add(sc, wasm_i32x4_dot_i16x8(e, wasm_v128_load(c + j)));
				sd = wasm_i32x4_add(sd, wasm_i32x4_dot_i16x8(e, wasm_v128_load(d + j)));
			}
			to[i * rows + r] = total(sa) * scale[r] * step[i] + bias[r];
			to[(i + 1) * rows + r] = total(sb) * scale[r] * step[i + 1] + bias[r];
			to[(i + 2) * rows + r] = total(sc) * scale[r] * step[i + 2] + bias[r];
			to[(i + 3) * rows + r] = total(sd) * scale[r] * step[i + 3] + bias[r];
		}
		for (; i < n; i++) {
			const i16 *a = fixed + i * width;
			v128_t sa = wasm_i32x4_splat(0);
			for (int j = 0; j < width; j += 8)
				sa = wasm_i32x4_add(sa, wasm_i32x4_dot_i16x8(wasm_i16x8_load8x8(weights + j), wasm_v128_load(a + j)));
			to[i * rows + r] = total(sa) * scale[r] * step[i] + bias[r];
		}
	}
	return (const i8 *)(bias + rows);
}

// a becomes norm(a + b), row by row.
static const i8 *add_norm(const i8 *w, float *a, const float *b, int n) {
	const float *gain = (const float *)w, *bias = gain + D;
	for (int i = 0; i < n; i++, a += D, b += D) {
		v128_t sum = wasm_f32x4_splat(0), square = sum;
		for (int j = 0; j < D; j += 4) {
			v128_t s = wasm_f32x4_add(wasm_v128_load(a + j), wasm_v128_load(b + j));
			wasm_v128_store(a + j, s);
			sum = wasm_f32x4_add(sum, s);
		}
		v128_t mean = wasm_f32x4_splat(sum4(sum) / D);
		for (int j = 0; j < D; j += 4) {
			v128_t s = wasm_f32x4_sub(wasm_v128_load(a + j), mean);
			square = wasm_f32x4_add(square, wasm_f32x4_mul(s, s));
		}
		v128_t by = wasm_f32x4_splat(1 / __builtin_sqrtf(sum4(square) / D + 1e-12f));
		for (int j = 0; j < D; j += 4) {
			v128_t s = wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(a + j), mean), by);
			wasm_v128_store(a + j, wasm_f32x4_add(wasm_f32x4_mul(s, wasm_v128_load(gain + j)), wasm_v128_load(bias + j)));
		}
	}
	return (const i8 *)(bias + D);
}

static void attend(int n) {
	__builtin_memset(y, 0, n * D * sizeof(float));
	for (int h = 0; h < D; h += DH) {
		for (int i = 0; i < n; i++) {
			float score[MAX + 3], top = -1e30f, sum = 0;
			for (int j = 0; j < n; j++) {
				v128_t s = wasm_f32x4_splat(0);
				for (int c = h; c < h + DH; c += 4)
					s = wasm_f32x4_add(s, wasm_f32x4_mul(wasm_v128_load(q + i * D + c), wasm_v128_load(k + j * D + c)));
				score[j] = sum4(s) * 0.176776695f; // 1 / sqrt(DH)
				if (score[j] > top) top = score[j];
			}
			for (int j = 0; j < n; j += 4)
				wasm_v128_store(score + j, exp4(wasm_f32x4_sub(wasm_v128_load(score + j), wasm_f32x4_splat(top))));
			for (int j = 0; j < n; j++) sum += score[j];
			for (int j = 0; j < n; j++) {
				v128_t s = wasm_f32x4_splat(score[j] / sum);
				for (int c = h; c < h + DH; c += 4)
					wasm_v128_store(y + i * D + c, wasm_f32x4_add(wasm_v128_load(y + i * D + c), wasm_f32x4_mul(s, wasm_v128_load(v + j * D + c))));
			}
		}
	}
}

// `w`: the weights, in the order bench/intent/pack.py writes them, for a model with this many
// `labels`, at most LABELS. Leaves the scores in `out` and
// the direction of the sentence, as a vector of length 1, in `mean`. Returns where the weights end.
__attribute__((export_name("run"))) const i8 *run(const i8 *w, int vocab, int n, int labels) {
	const float *scale = (const float *)w;
	const i8 *words = w + vocab * 4;
	w = words + vocab * D;
	for (int i = 0; i < n; i++)
		for (int j = 0; j < D; j++) x[i * D + j] = words[ids[i] * D + j] * scale[ids[i]];
	const float *places = (const float *)w;
	w = add_norm((const i8 *)(places + MAX * D), x, places, n);
	for (int l = 0; l < LAYERS; l++) {
		w = linear(w, x, n, D, q, D);
		w = linear(w, x, n, D, k, D);
		w = linear(w, x, n, D, v, D);
		attend(n);
		w = linear(w, y, n, D, q, D);
		w = add_norm(w, x, q, n);
		w = linear(w, x, n, D, f, F);
		for (int j = 0; j < n * F; j += 4) wasm_v128_store(f + j, gelu4(wasm_v128_load(f + j)));
		w = linear(w, f, n, F, y, D);
		w = add_norm(w, x, y, n);
	}
	__builtin_memset(mean, 0, sizeof mean);
	for (int i = 0; i < n; i++)
		for (int j = 0; j < D; j++) mean[j] += x[i * D + j];
	float length = 1e-12f;
	for (int j = 0; j < D; j++) length += mean[j] * mean[j];
	for (int j = 0; j < D; j++) mean[j] /= __builtin_sqrtf(length);
	w = linear(w, x, 1, D, y, D);
	for (int j = 0; j < D; j += 4) {
		// tanh
		v128_t e = exp4(wasm_f32x4_mul(wasm_f32x4_min(wasm_v128_load(y + j), wasm_f32x4_splat(20)), wasm_f32x4_splat(2)));
		v128_t one = wasm_f32x4_splat(1);
		wasm_v128_store(y + j, wasm_f32x4_div(wasm_f32x4_sub(e, one), wasm_f32x4_add(e, one)));
	}
	return linear(w, y, 1, D, out, labels);
}
