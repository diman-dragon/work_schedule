#!/usr/bin/env python3
"""Генератор иконок. Запускать НЕ обязательно — готовые PNG уже лежат в android/app/src/main/res.
Нужен только если захотите поменять рисунок иконки:
    pip install pillow cairosvg      (или: pip install pillow playwright && playwright install chromium)
    python resources/generate-icons.py
Источники: icon-background.svg и icon-foreground.svg (холст 108x108, как у adaptive icon).
"""
import io, os
from PIL import Image, ImageDraw, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, '..', 'android', 'app', 'src', 'main', 'res')

try:                                   # быстрый путь
    import cairosvg
except Exception:                      # запасной: Chromium из Playwright (pip install playwright; playwright install chromium)
    cairosvg = None
_pw = {}


def _chromium_png(svg, px):
    from playwright.sync_api import sync_playwright
    if 'page' not in _pw:
        _pw['p'] = sync_playwright().start()
        kw = {}
        exe = os.environ.get('CHROMIUM_PATH') or ('/opt/pw-browsers/chromium' if os.path.exists('/opt/pw-browsers/chromium') else None)
        if exe:
            kw['executable_path'] = exe
        _pw['b'] = _pw['p'].chromium.launch(**kw)
        _pw['page'] = _pw['b'].new_page()
    page = _pw['page']
    page.set_viewport_size({'width': px, 'height': px})
    page.set_content('<style>html,body{margin:0;background:transparent}svg{display:block;width:%dpx;height:%dpx}</style>%s' % (px, px, svg))
    return page.screenshot(omit_background=True, clip={'x': 0, 'y': 0, 'width': px, 'height': px})


def render(svg_text_or_path, px):
    if svg_text_or_path.lstrip().startswith('<'):
        svg = svg_text_or_path
    else:
        svg = open(svg_text_or_path, encoding='utf-8').read()
    if cairosvg:
        data = cairosvg.svg2png(bytestring=svg.encode(), output_width=px, output_height=px)
    else:
        data = _chromium_png(svg, px)
    return Image.open(io.BytesIO(data)).convert('RGBA')


def alpha_of(svg_body, px):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">{svg_body}</svg>'
    return render(svg, px).split()[3]


def monochrome(px):
    """Однотонный силуэт для тематических иконок Android 13+ (слои add/cut без <mask>)."""
    card = ('<rect x="28" y="27" width="48" height="47" rx="9" fill="#000"/>'
            '<rect x="39" y="23.5" width="3.8" height="9" rx="1.9" fill="#000"/>'
            '<rect x="65.2" y="23.5" width="3.8" height="9" rx="1.9" fill="#000"/>')
    cuts = ('<rect x="28" y="40.4" width="48" height="1.6" fill="#000"/>'
            '<rect x="33" y="45.5" width="7.6" height="6.6" rx="2" fill="#000"/>'
            '<rect x="43.6" y="45.5" width="7.6" height="6.6" rx="2" fill="#000"/>'
            '<rect x="43.6" y="54.7" width="7.6" height="6.6" rx="2" fill="#000"/>'
            '<rect x="54.2" y="54.7" width="7.6" height="6.6" rx="2" fill="#000"/>'
            '<circle cx="70" cy="70" r="15" fill="#000"/>')
    badge = '<circle cx="70" cy="70" r="12.6" fill="#000"/>'
    bus_cut = ('<rect x="63.6" y="62.8" width="12.8" height="13" rx="3" fill="#000"/>')
    win = '<rect x="65.4" y="64.6" width="9.2" height="4.2" rx="1.1" fill="#000"/>'
    a = alpha_of(card, px)
    a = ImageChops.multiply(a, ImageChops.invert(alpha_of(cuts, px)))
    a = ImageChops.lighter(a, alpha_of(badge, px))
    a = ImageChops.multiply(a, ImageChops.invert(alpha_of(bus_cut, px)))
    a = ImageChops.lighter(a, alpha_of(win, px))
    img = Image.new('RGBA', (px, px), (255, 255, 255, 0))
    img.putalpha(a)
    return img


def legacy(px, shape):
    bg = render(os.path.join(HERE, 'icon-background.svg'), px * 3)
    fg = render(os.path.join(HERE, 'icon-foreground.svg'), px * 3)
    comp = Image.alpha_composite(bg, fg)
    s = px * 3
    crop = int(s * 0.10)                       # убираем «поля» adaptive-холста
    comp = comp.crop((crop, crop, s - crop, s - crop)).resize((px * 3, px * 3), Image.LANCZOS)
    mask = Image.new('L', comp.size, 0)
    d = ImageDraw.Draw(mask)
    if shape == 'round':
        d.ellipse((0, 0, comp.size[0] - 1, comp.size[1] - 1), fill=255)
    else:
        d.rounded_rectangle((0, 0, comp.size[0] - 1, comp.size[1] - 1), radius=int(comp.size[0] * 0.22), fill=255)
    comp.putalpha(mask)
    return comp.resize((px, px), Image.LANCZOS)


def save(img, *parts):
    path = os.path.join(RES, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, optimize=True)


layers = {'mdpi': 108, 'hdpi': 162, 'xhdpi': 216, 'xxhdpi': 324, 'xxxhdpi': 432}
legacy_sizes = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}

for dpi, px in layers.items():
    save(render(os.path.join(HERE, 'icon-background.svg'), px), f'mipmap-{dpi}', 'ic_launcher_background.png')
    save(render(os.path.join(HERE, 'icon-foreground.svg'), px), f'mipmap-{dpi}', 'ic_launcher_foreground.png')
    save(monochrome(px), f'mipmap-{dpi}', 'ic_launcher_monochrome.png')
    lp = legacy_sizes[dpi]
    save(legacy(lp, 'square'), f'mipmap-{dpi}', 'ic_launcher.png')
    save(legacy(lp, 'round'), f'mipmap-{dpi}', 'ic_launcher_round.png')

# сплэш-логотип (Android 12+ рисует его в круге 2/3 холста; на старых — по центру окна)
save(render(os.path.join(HERE, 'icon-foreground.svg'), 560), 'drawable-xxhdpi', 'splash_logo.png')

# иконка для магазина / README (1024x1024)
full = Image.alpha_composite(render(os.path.join(HERE, 'icon-background.svg'), 1024),
                             render(os.path.join(HERE, 'icon-foreground.svg'), 1024))
m = Image.new('L', full.size, 0)
ImageDraw.Draw(m).rounded_rectangle((0, 0, 1023, 1023), radius=230, fill=255)
full.putalpha(m)
full.save(os.path.join(HERE, 'icon-1024.png'), optimize=True)
if 'b' in _pw:
    _pw['b'].close(); _pw['p'].stop()
print('icons generated')
