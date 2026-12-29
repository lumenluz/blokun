"""Teste de tela do painel "Rede ao longo do tempo" (cadeia SIMULADA, Chrome headless).
Uso: python3 tests/ui/network_ui_test.py  (na raiz do repositório)"""
import http.server, os, socketserver, sys, threading
from playwright.sync_api import sync_playwright, expect
RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=RAIZ, **k)
    def log_message(s, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H); srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/tests/ui/network-harness.html'
erros, falhas = [], []
def ok(c, m):
    print(('  ✓ ' if c else '  ✗ ') + m)
    if not c: falhas.append(m)
with sync_playwright() as pw:
    nav = pw.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    print('Transparência · números e gráficos da rede')
    for w, hh in [(1280, 900), (390, 844)]:
        c = nav.new_context(viewport={'width': w, 'height': hh})
        c.add_init_script("try{localStorage.setItem('blokun.language','pt-BR')}catch{}")
        p = c.new_page()
        p.on('pageerror', lambda e: erros.append(str(e)))
        p.on('console', lambda m: m.type == 'error' and 'favicon' not in (m.location.get('url') or '') and erros.append(m.text))
        p.goto(URL); p.wait_for_function('window.__pronto')
        expect(p.locator('.nw-card svg').first).to_be_visible(timeout=10000)
        ok(p.locator('.nw-rich, .tp-gauge, .risk-chip').count() == 0, f'{w}px: sem ranking de endereços nem medidor')
        ok('55.000' in p.locator('.nw-marcos').inner_text(), f'{w}px: BLUN emitidos')
        ok(p.locator('.nw-card svg').count() == 3, f'{w}px: 3 gráficos desenhados')
        ok(p.locator('.nw-tip:visible').count() == 0, f'{w}px: nenhum balão aparece sem o ponteiro')
        larg = p.evaluate("[...document.querySelectorAll('.nw-svg')].map(s=>[s.getBoundingClientRect().width, s.parentElement.clientWidth])")
        ok(all(abs(a - b) <= 8 for a, b in larg), f'{w}px: gráficos na largura real do cartão (texto nítido)')
        ok(p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), f'{w}px: sem rolagem lateral')
        ok('208.901' in p.locator('.nw-marcos').inner_text() and '#210.001' in p.locator('.nw-marcos').inner_text(), f'{w}px: halving no bloco #210.001')
        if w > 500:
            box = p.locator('.nw-svg').first.bounding_box()
            p.mouse.move(box['x'] + box['width'] * 0.7, box['y'] + box['height'] / 2)
            ok(p.locator('.nw-tip:visible').count() == 1 and 'bloco #' in p.locator('.nw-tip:visible').inner_text(), 'balão de leitura com valor e bloco')
            p.locator('.nw-card').first.focus(); p.keyboard.press('ArrowLeft')
            ok(p.locator('.nw-tip:visible').count() >= 1, 'teclado: setas leem o gráfico')
            p.get_by_role('radio', name='Desde a gênese').click(); p.wait_for_timeout(300)
            ok(p.locator('.nw-svg text').filter(has_text='#13').count() >= 1, 'período "Desde a gênese" redesenha a partir do começo')
            p.locator('.nw-table summary').first.click()
            ok(p.locator('.nw-table table').first.is_visible(), 'tabela acessível com os valores')
        c.close()
    nav.close()
if erros: falhas.append('erros'); print('  ✗ erros:', erros[:5])
print(f'\n{len(falhas)} falha(s)'); sys.exit(1 if falhas else 0)
