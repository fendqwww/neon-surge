#!/usr/bin/env python3
"""Нарезает звуки пульта из видео с настоящим Hazard 7007.

Запуск:  python3 tools/make_sounds.py <папка с v1.wav … v4.wav> [tone.wav]
  v1…v4.wav — дорожки четырёх видео (ffmpeg -i видео.mp4 -ac 1 -ar 44100 vN.wav);
  tone.wav  — ровный тон блока (904 Гц, видео 1), из него ручная сирена и HI-LO.
Результат: sounds/*.wav (бесшовные петли) и sounds/meta.json (точки петель и частота по времени).

Что делается с записью:
  • срез гула ниже 250 Гц и шипения выше 7.5 кГц;
  • выравнивание «качания» громкости (комната и автоусиление телефона), не до конца — живость остаётся;
  • бесшовная петля: шов ставится там, где волна совпадает с началом, и сглаживается перекрёстным переходом;
  • одинаковая громкость всех звуков, пик не выше −0.5 дБ.
"""
import json, os, sys, wave
import numpy as np

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'sounds')

# какие куски брать (секунды в видео) — подобраны по спектрограммам: только чистый тон, без наложений
CUTS = {
    'wail':   ('v3', 12.60, 17.05, 0.150),   # один полный цикл 1120 → 1767 → 1126 Гц, запись как есть
    'yelp':   ('v4', 20.45, 21.10, 0.030),   # два цикла 520 ↔ 1775 Гц
    'phaser': ('v4', 7.62, 8.10, 0.025),     # ~10 циклов 720 ↔ 1745 Гц
    'horn':   ('v3', 6.20, 6.62, 0.030),     # самый чистый HORN, с началом нажатия
    'trill':  ('v5', 2.25, 3.60, 0.020),     # трель, пока держат MAN: 20 раз в секунду 500 ↔ 1260 Гц (видео «Hazard 070»)
}
# одиночные куски (без петли): что блок делает при удержании MAN (видео 4, 7.3–8.8 с)
SHOTS = {}  # разгон и спад MAN теперь из ровного тона блока по замерам с видео


def load(p):
    w = wave.open(p)
    assert w.getframerate() == SR and w.getsampwidth() == 2, p
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768
    if w.getnchannels() > 1:
        x = x.reshape(-1, w.getnchannels()).mean(1)
    return x


def save(p, x):
    with wave.open(p, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).round().astype(np.int16).tobytes())


def band(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    g = np.ones_like(f)
    g *= 1 / np.sqrt(1 + (lo / np.maximum(f, 1)) ** 8)      # ФВЧ 4-го порядка
    g *= 1 / np.sqrt(1 + (f / hi) ** 8)                       # ФНЧ 4-го порядка
    return np.fft.irfft(X * g, len(x))


def smooth(x, sec):
    k = max(1, int(sec * SR))
    return np.convolve(x, np.ones(k) / k, 'same')


def flatten(x, amount=0.7):
    """Выравнивает медленные провалы и всплески громкости, форму волны не трогает."""
    env = np.sqrt(smooth(x ** 2, 0.012)) + 1e-6
    env = smooth(env, 0.02)
    ref = np.median(env)
    g = np.clip((ref / env) ** amount, 0.35, 5.0)
    return x * smooth(g, 0.01)


def ifreq(x):
    """Мгновенная частота (Гц) по аналитическому сигналу."""
    y = band(x, 380, 2200)
    n = len(y); X = np.fft.fft(y); h = np.zeros(n); h[0] = 1
    h[1:(n + 1) // 2] = 2
    if n % 2 == 0: h[n // 2] = 1
    a = np.fft.ifft(X * h)
    f = np.diff(np.unwrap(np.angle(a))) * SR / (2 * np.pi)
    return np.concatenate([smooth(f, 0.004), [f[-1]]])


def best_end(x, start, end, xf, search=0.012):
    """Сдвигает конец петли так, чтобы хвост лучше всего совпал с началом (для шва)."""
    head = x[start:start + xf]
    best, best_e = -2, end
    for e in range(end - int(search * SR), end + int(search * SR)):
        tail = x[e:e + xf]  # то, что идёт сразу после конца, вливается в начало
        c = np.dot(head, tail) / (np.linalg.norm(head) * np.linalg.norm(tail) + 1e-9)
        if c > best: best, best_e = c, e
    return best_e, best


def make_loop(x, a, b, xf):
    """Тело петли [a, b) с перекрёстным переходом в начале: конец плавно перетекает в начало."""
    L = x[a:b].copy()
    t = np.linspace(0, np.pi / 2, xf)
    fi, fo = np.sin(t), np.cos(t)                 # равная мощность
    L[:xf] = L[:xf] * fi + x[b:b + xf] * fo if b + xf <= len(x) else L[:xf]
    return L


def level(x, rms_db=-10.0, peak=0.944):
    """Одинаковая громкость; редкие пики мягко прижимаются к потолку."""
    x = x / (np.sqrt(np.mean(x ** 2)) + 1e-9) * 10 ** (rms_db / 20)
    knee = 0.85
    over = np.abs(x) > knee
    x[over] = np.sign(x[over]) * (knee + (peak - knee) * np.tanh((np.abs(x[over]) - knee) / (peak - knee)))
    return x


def peak_track(x, lo, hi, n=4096, hop=256):
    """Частота самой сильной линии (сирена) по кадрам, сглаженная, на каждый сэмпл."""
    win = np.hanning(n); pts, fs = [], []
    xp = np.concatenate([np.zeros(n // 2), x, np.zeros(n // 2)])
    f = np.fft.rfftfreq(n, 1 / SR); m = (f > lo) & (f < hi)
    for i in range(0, len(x), hop):
        s = np.abs(np.fft.rfft(xp[i:i + n] * win))
        k = np.argmax(np.where(m, s, 0))
        a, b, c = np.log(s[k - 1] + 1e-12), np.log(s[k] + 1e-12), np.log(s[k + 1] + 1e-12)
        d = 0.5 * (a - c) / (a - 2 * b + c) if (a - 2 * b + c) != 0 else 0
        pts.append(i); fs.append((k + d) * SR / n)
    fs = np.array(fs)
    fs = np.array([np.median(fs[max(0, i - 3):i + 4]) for i in range(len(fs))])
    return smooth(np.interp(np.arange(len(x)), pts, fs), 0.03)


def isolate(x, ftrack, bw=35, harmonics=(1, 2, 3)):
    """Оставляет только тон сирены (и его обертоны): узкая полоса, которая идёт за частотой.
    Живая неровность тона и ближнее эхо остаются, рык HORN и шум вокруг уходят."""
    n = len(x); X = np.fft.fft(x); h = np.zeros(n); h[0] = 1
    h[1:(n + 1) // 2] = 2
    if n % 2 == 0: h[n // 2] = 1
    a = np.fft.ifft(X * h)
    phi = 2 * np.pi * np.cumsum(ftrack) / SR
    f = np.fft.fftfreq(n, 1 / SR)
    lp = np.clip((bw * 1.5 - np.abs(f)) / (bw * 0.5), 0, 1)   # мягкий край
    out = np.zeros(n)
    for k in harmonics:
        base = np.fft.ifft(np.fft.fft(a * np.exp(-1j * k * phi)) * lp)
        out += np.real(base * np.exp(1j * k * phi))
    return out


def track(x, step=0.02):
    f = ifreq(x); k = int(step * SR)
    return [int(round(np.median(f[i:i + k]))) for i in range(0, len(x) - k + 1, k)]


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = sys.argv[1]
    tone_src = sys.argv[2] if len(sys.argv) > 2 else None
    vids = {v: load(os.path.join(src, v + '.wav')) for v in ('v1', 'v3', 'v4', 'v5')}
    meta = {}
    for name, (v, t0, t1, xfs) in CUTS.items():
        x = vids[v]
        pad = int(0.3 * SR)
        a0, b0 = int(t0 * SR) - pad, int(t1 * SR) + pad
        y = band(x[a0:b0], 150, 9000)
        if name == 'wail':
            pass  # запись как есть: без вырезания и выравнивания (так звучит живее всего)
        a, b, xf = pad, pad + int((t1 - t0) * SR), int(xfs * SR)
        loop_start = 0
        if name == 'horn':
            # начало нажатия — по росту огибающей; петля — после атаки
            env = np.sqrt(smooth(y ** 2, 0.005))
            on = a + int(np.argmax(env[a:a + int(0.3 * SR)] > 0.25 * env[a:b].max()))
            a = max(pad, on - int(0.004 * SR))
            loop_start = int(0.06 * SR)
            ls = a + loop_start
            b, c = best_end(y, ls, b, xf)
            body = np.concatenate([y[a:ls], make_loop(y, ls, b, xf)])
            fade = np.linspace(0, 1, int(0.003 * SR)); body[:len(fade)] *= fade
        else:
            b, c = best_end(y, a, b, xf)
            body = make_loop(y, a, b, xf)
        body = level(body)
        save(os.path.join(OUT, name + '.wav'), body)
        meta[name] = {'loopStart': round(loop_start / SR, 5), 'dur': round(len(body) / SR, 5),
                      'from': f'{v} {t0:.2f}–{t1:.2f} с', 'seam': round(float(c), 3)}
        if name != 'horn':
            meta[name]['track'] = track(body)
            meta[name]['trackStep'] = 0.02
        print(f'{name:7s} {len(body) / SR:5.2f} с  шов {c:.3f}  {meta[name]["from"]}')
    for name, (v, t0, t1) in SHOTS.items():
        x = vids[v]
        y = band(x[int(t0 * SR) - 2000:int(t1 * SR)], 150, 9000)[2000:]
        f_in = np.linspace(0, 1, int(0.004 * SR)); y[:len(f_in)] *= f_in
        f_out = np.linspace(1, 0, int(0.01 * SR)); y[-len(f_out):] *= f_out
        y = level(y)
        save(os.path.join(OUT, name + '.wav'), y)
        meta[name] = {'oneShot': True, 'dur': round(len(y) / SR, 5), 'from': f'{v} {t0:.2f}–{t1:.2f} с'}
        print(f'{name:7s} {len(y) / SR:5.2f} с  {meta[name]["from"]}')
    if tone_src:
        x = load(tone_src)
        y = level(band(x, 150, 9000))
        save(os.path.join(OUT, 'tone.wav'), y)
        meta['tone'] = {'loopStart': 0, 'dur': round(len(y) / SR, 5), 'hz': 904.4, 'from': 'v1, ровный тон'}
        print(f'tone    {len(y) / SR:5.2f} с  904.4 Гц')
    meta['wolf'] = {'oneShot': True, 'from': 'v2'}
    with open(os.path.join(OUT, 'meta.json'), 'w') as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
