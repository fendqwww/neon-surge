# Чистые версии звуков: контур частоты снят с записи настоящего блока (видео),
# звук заново собран без шума, эха и «качания» громкости — как у оригинального блока на выходе.
import numpy as np, wave, json, sys, os
SR = 44100
SRC = sys.argv[1]; DST = sys.argv[2]
meta_src = json.load(open(os.path.join(SRC, 'meta.json')))

def load(n):
    w = wave.open(os.path.join(SRC, n + '.wav'))
    return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(float) / 32768

def save(n, x):
    x = np.clip(x, -1, 1)
    w = wave.open(os.path.join(DST, n + '.wav'), 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((x * 32767).astype(np.int16).tobytes()); w.close()

def track(x, lo, hi, win=1024, hop=32):
    pad = np.concatenate([x[-win:], x, x[:win]])  # петля — дорожка тоже по кругу
    f = np.fft.rfftfreq(16384, 1 / SR); m = (f > lo) & (f < hi); idx = np.where(m)[0]
    out = []
    w = np.hanning(win)
    for c in range(0, len(x), hop):
        seg = pad[c + win // 2: c + win // 2 + win] * w
        X = np.abs(np.fft.rfft(seg, 16384))
        k = idx[np.argmax(X[idx])]
        a, b, g = np.log(X[k - 1] + 1e-12), np.log(X[k] + 1e-12), np.log(X[k + 1] + 1e-12)
        d = 0.5 * (a - g) / (a - 2 * b + g + 1e-12)
        out.append(f[k] + d * (f[1] - f[0]))
    t = np.arange(len(out)) * hop
    return np.interp(np.arange(len(x)), t, out, period=len(x))

def cyc_smooth(v, n):
    if n <= 1: return v
    k = np.ones(n) / n
    p = np.concatenate([v[-n:], v, v[:n]])
    return np.convolve(p, k, 'same')[n:-n]

def cyc_median(v, n, step=32):
    # медиана по кадрам — убирает выбросы трекера, не размывая скачки трели
    s = v[::step]; h = n // 2
    p = np.concatenate([s[-h:], s, s[:h]])
    med = np.array([np.median(p[i:i + n]) for i in range(len(s))])
    return np.interp(np.arange(len(v)), np.arange(len(s)) * step, med, period=len(v))

HARM = {2: 10 ** (-30 / 20), 3: 10 ** (-20 / 20), 5: 10 ** (-32 / 20)}  # чуть «тела», как у рупора
def synth(f, harm=HARM):
    # целое число периодов в петле — шов без щелчка
    cycles = f.sum() / SR
    f = f * (round(cycles) / cycles)
    ph = 2 * np.pi * np.cumsum(f) / SR
    ph -= ph[0]
    x = np.sin(ph)
    for h, a in harm.items(): x += a * np.sin(h * ph)
    return x / np.abs(x).max() * 0.97

meta = {}
def loop_part(n):
    x = load(n); m = meta_src[n]
    a, b = int(m.get('loopStart', 0) * SR), int(m.get('loopEnd', len(x) / SR) * SR)
    return x[a:b]

def envelope(x, ms=4):
    e = np.sqrt(cyc_smooth(x ** 2, int(SR * ms / 1000)))
    e = e / np.percentile(e, 98)
    return np.clip(e, 0, 1)

def make(n, lo, hi, med, smooth_ms, harm=HARM, src=None, env=0):
    x = loop_part(src or n)
    f = track(x, lo, hi)
    f = cyc_median(f, med)
    f = cyc_smooth(f, max(1, int(SR * smooth_ms / 1000)))
    y = synth(f, harm)
    if env:  # «кряк» ревуна пульсирует по громкости — переносим эту пульсацию с записи
        e = envelope(x)
        y = y * (1 - env + env * e)
        y = y / np.abs(y).max() * 0.97
    save(n, y)
    meta[n] = {'loopStart': 0.0, 'loopEnd': len(y) / SR, 'rms': round(float(np.sqrt(np.mean(y ** 2))), 4),
               'fmin': int(f.min()), 'fmax': int(f.max())}
    print(n, len(y) / SR, int(f.min()), int(f.max()))

make('wail', 900, 2100, 31, 60)
make('yelp', 500, 2100, 5, 6)
make('yelp2', 500, 2100, 5, 6)
make('pulsar', 600, 1700, 7, 2)
# HORN — «ревун»: в записи сильная 2-я гармоника (-18 дБ), её оставляем
HH = {2: 10 ** (-16 / 20), 3: 10 ** (-24 / 20), 4: 10 ** (-34 / 20)}
make('horn3', 600, 1100, 31, 30, HH, env=0.6)
make('horn', 700, 1300, 7, 5, HH, env=0.6)
make('horn2', 700, 1400, 7, 5, HH, env=0.6)

# ровный тон блока (для ручной сирены)
f0 = meta_src['tone']['hz']
N = int(round(f0 * 0.5)); L = int(round(N / f0 * SR)); f = np.full(L, N * SR / L / 1.0)
y = synth(np.full(L, f0)); save('tone', y)
meta['tone'] = {'loopStart': 0.0, 'loopEnd': len(y) / SR, 'rms': round(float(np.sqrt(np.mean(y ** 2))), 4), 'hz': f0}

# HI-LO по паспорту блока: 1100 / 670 Гц, 55 циклов в минуту, переключение без щелчка
half = 60 / 55 / 2
def nc(hz): return round(hz * half)
seg = []
for hz in (1100, 670):
    n = int(round(nc(hz) / hz * SR)); seg.append(np.full(n, nc(hz) * SR / n))
f = np.concatenate(seg)
y = synth(f); save('hilo', y)
meta['hilo'] = {'loopStart': 0.0, 'loopEnd': len(y) / SR, 'rms': round(float(np.sqrt(np.mean(y ** 2))), 4)}

meta['wolf'] = meta_src['wolf']
json.dump(meta, open(os.path.join(DST, 'meta.json'), 'w'), indent=1, ensure_ascii=False)
