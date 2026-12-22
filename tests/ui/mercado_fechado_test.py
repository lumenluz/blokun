"""O Mercado P2P está fora do ar: nada no site leva a ele, e o link antigo explica o que houve (build real, Chrome headless).
Uso: python3 tests/ui/mercado_fechado_test.py   (na raiz; precisa de dist/ gerado por npm run build)"""
import http.server, os, socketserver, sys, threading
from playwright.sync_api import sync_playwright, expect

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FAKE = open(os.path.join(RAIZ, 'tests/ui/fake-relay.js')).read()
falhas, oks = [], []
def caso(nome):
    def deco(f):
        try: f(); oks.append(nome); print('  ✓', nome)
        except Exception as e: falhas.append(nome); print('  ✗', nome, '\n   ', (str(e) or repr(e)).splitlines()[0][:400])
    return deco
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=os.path.join(RAIZ, 'dist'), **k)
    def log_message(s, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H); srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
erros = []
AVISO = {'pt-BR': 'O Mercado P2P foi encerrado', 'en': 'The P2P market is closed', 'es': 'El Mercado P2P se ha cerrado', 'zh-Hans': 'P2P 市场已关闭'}

with sync_playwright() as pw:
    nav = pw.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    def pagina(lingua, hash, largura=1280):
        ctx = nav.new_context(viewport={'width': largura, 'height': 844})
        ctx.add_init_script(FAKE); ctx.add_init_script(f"try{{localStorage.setItem('blokun.language','{lingua}')}}catch{{}}")
        ctx.add_init_script("window.__pedidos=[];const S=WebSocket.prototype.send;WebSocket.prototype.send=function(m){window.__pedidos.push(String(m));return S?.call(this,m)}")
        p = ctx.new_page(); p.on('pageerror', lambda e: erros.append(str(e))); p.goto(BASE + hash); return p

    for lingua, texto in AVISO.items():
        for largura in (1280, 390):
            @caso(f'link antigo #mercado mostra o aviso · {lingua} · {largura}px')
            def _():
                p = pagina(lingua, '#mercado', largura)
                expect(p.get_by_role('heading', name=texto)).to_be_visible(timeout=8000)
                assert p.locator('.mk-form, .mk-col, .mk-contact').count() == 0, 'ainda mostra ofertas ou contato'
                assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'estoura a largura'
                expect(p.locator('a[href="./"]')).to_be_visible()
                if os.environ.get('FOTOS'): p.screenshot(path=f"{os.environ['FOTOS']}/mercado-{lingua}-{largura}.png")
                p.context.close()

    @caso('a tela inicial não oferece mais o mercado')
    def _():
        p = pagina('pt-BR', ''); expect(p.get_by_role('button', name='Criar carteira nova')).to_be_visible(timeout=15000)
        assert p.locator('a[href="#mercado"]').count() == 0; assert p.get_by_text('Mercado P2P').count() == 0; p.context.close()

    @caso('dentro da carteira, o menu não tem o mercado e as outras opções continuam')
    def _():
        p = pagina('pt-BR', ''); p.wait_for_timeout(1200); p.get_by_role('button', name='Criar carteira nova').click(timeout=15000); p.wait_for_timeout(1200)
        for _k in range(2):
            for d in '123456': p.keyboard.press(d)
            p.wait_for_timeout(1500)
        p.get_by_role('button', name='Anotei no papel').click(timeout=15000)
        p.get_by_role('button', name='Fechar carteira').click(); p.wait_for_selector('.product-command', state='attached', timeout=20000)
        nomes = [x.strip() for x in p.locator('.product-command').evaluate_all('l=>l.map(x=>x.textContent)')]
        assert not any('Mercado' in x for x in nomes), nomes
        for x in ('Transparência', 'Como funciona', 'Trancar'): assert any(x in y for y in nomes), nomes
        p.context.close()
    nav.close()

if erros: falhas.append('erros'); print('  ✗ erros na página:', *erros[:5], sep='\n    ')
print(f'\n{len(oks)} ok, {len(falhas)} falha(s)'); sys.exit(1 if falhas else 0)
