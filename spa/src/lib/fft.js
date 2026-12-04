// Frequency analysis for the Play tab's frequency graph: a Hann-windowed radix-2 FFT of a block
// of samples, computed in the page (the worklet sends raw output blocks, no AnalyserNode).

const windows = {};

const hann = n => {
  if(!windows[n]){
    const w = new Float32Array(n);
    for(let i = 0; i < n; i++){
      w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
    }
    windows[n] = w;
  }
  return windows[n];
};

// In-place complex FFT; re and im have the same power-of-two length.
export const fft = (re, im) => {
  const n = re.length;
  if(n < 1 || (n & (n - 1)) !== 0){
    throw new Error('fft length must be a power of two');
  }
  for(let i = 1, j = 0; i < n; i++){
    let bit = n >> 1;
    for(; j & bit; bit >>= 1){
      j ^= bit;
    }
    j ^= bit;
    if(i < j){
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for(let len = 2; len <= n; len <<= 1){
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for(let i = 0; i < n; i += len){
      let cr = 1;
      let ci = 0;
      for(let k = 0; k < len / 2; k++){
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
};

// Magnitudes of the n/2 bins (bin k is k * sampleRate / n Hz) of a Hann-windowed block, scaled so
// that a sine of amplitude A exactly on a bin reads A.
export const fftMagnitudes = samples => {
  const n = samples.length;
  const w = hann(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let sum = 0;
  for(let i = 0; i < n; i++){
    re[i] = samples[i] * w[i];
    sum += w[i];
  }
  fft(re, im);
  const out = new Float32Array(n / 2);
  for(let k = 0; k < n / 2; k++){
    out[k] = 2 * Math.hypot(re[k], im[k]) / sum;
  }
  return out;
};
