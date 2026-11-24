#!/usr/bin/env python3
"""Собирает пульт в один HTML-файл (стили, скрипты, иконки и «Волк» внутри).

Нужен для хостингов, куда можно залить только одну страницу.
Запуск из корня проекта:  python3 tools/single.py  →  dist/hazard7007.html
"""
import base64, os, re, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'dist', 'hazard7007.html')


def read(p):
    with open(os.path.join(ROOT, p), encoding='utf-8') as f:
        return f.read()


def b64(p):
    with open(os.path.join(ROOT, p), 'rb') as f:
        return base64.b64encode(f.read()).decode()


def wav_half(name):
    """Петлю ужимаем до 22 кГц (в записях нет ничего выше 7.5 кГц): через БПФ, шов петли остаётся целым."""
    import wave
    import numpy as np
    w = wave.open(os.path.join(ROOT, 'sounds', name))
    sr = w.getframerate(); x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64)
    n = len(x) - len(x) % 2
    X = np.fft.rfft(x[:n]); y = np.fft.irfft(X[:n // 4 + 1], n // 2) / 2
    import io
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as o:
        o.setnchannels(1); o.setsampwidth(2); o.setframerate(sr // 2)
        o.writeframes(np.clip(np.round(y), -32768, 32767).astype(np.int16).tobytes())
    return 'data:audio/wav;base64,' + base64.b64encode(buf.getvalue()).decode()


def wolf_data_uri():
    # «Волк» сжимаем в MP3 (в WAV он ~240 КБ); без ffmpeg кладём WAV как есть
    src = os.path.join(ROOT, 'sounds', 'wolf.wav')
    try:
        with tempfile.TemporaryDirectory() as d:
            mp3 = os.path.join(d, 'wolf.mp3')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-ac', '1', '-b:a', '96k', mp3], check=True)
            with open(mp3, 'rb') as f:
                return 'data:audio/mpeg;base64,' + base64.b64encode(f.read()).decode()
    except (OSError, subprocess.CalledProcessError):
        return 'data:audio/wav;base64,' + b64('sounds/wolf.wav')


def files_json():
    import json
    files = {'sounds/meta.json': 'data:application/json;base64,' + b64('sounds/meta.json'),
             'sounds/wolf.wav': wolf_data_uri()}
    for n in ('wail', 'yelp', 'phaser', 'horn', 'trill', 'tone'):
        files['sounds/' + n + '.wav'] = wav_half(n + '.wav')
    return json.dumps(files)


def safe_script(js):
    return js.replace('</script', '<\\/script')


def main():
    html = read('index.html')
    css = read('css/style.css')
    synth = read('js/synth.js')
    engine = read('js/engine.js')
    app = read('js/app.js')

    # engine + app одним модулем
    engine = re.sub(r'^export\s+', '', engine, flags=re.M)
    app = re.sub(r"^import\s+\{[^}]*\}\s+from\s+'./engine.js[^']*';\s*$", '', app, flags=re.M)
    bundle = engine + '\n' + app

    icon192 = 'data:image/png;base64,' + b64('icons/icon-192.png')
    touch = 'data:image/png;base64,' + b64('icons/apple-touch-icon.png')
    html = html.replace('<link rel="stylesheet" href="css/style.css?v=25">', '<style>\n' + css + '\n</style>')
    html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
    html = html.replace('href="icons/icon-192.png"', 'href="' + icon192 + '"')
    html = html.replace('src="icons/icon-192.png"', 'src="' + icon192 + '"')
    html = html.replace('href="icons/apple-touch-icon.png"', 'href="' + touch + '"')

    scripts = (
        # генератор: выполняется здесь (запасной режим) и отдаётся звуковому потоку как blob
        '<script id="hz-synth">\n' + safe_script(synth) + '\n</script>\n'
        '<script>\n'
        "window.HZ_SYNTH_URL = URL.createObjectURL(new Blob([document.getElementById('hz-synth').textContent], { type: 'text/javascript' }));\n"
        "window.HZ_FILES = " + files_json() + ";\n"
        '</script>\n'
        '<script type="module">\n' + safe_script(bundle) + '\n</script>'
    )
    tag = '<script type="module" src="js/app.js?v=25"></script>'
    if tag not in html:
        sys.exit('не нашёл подключение js/app.js в index.html')
    html = html.replace(tag, scripts)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(html)
    print(OUT, round(len(html.encode()) / 1024), 'КБ')


if __name__ == '__main__':
    main()
