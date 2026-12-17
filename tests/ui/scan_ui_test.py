"""Teste de tela dos links diretos da Transparência (build real, Chrome headless, relays falsos sem blocos).
Uso: python3 tests/ui/scan_ui_test.py   (na raiz; precisa de dist/ gerado por npm run build)"""
import http.server, os, socketserver, sys, threading
from playwright.sync_api import sync_playwright, expect

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FAKE = open(os.path.join(RAIZ, 'tests/ui/fake-relay.js')).read()
falhas, oks = [], []
def caso(nome):
    def deco(f):
        try: f(); oks.append(nome); print('  ✓', nome)
        except Exception as e: falhas.append(nome); print('  ✗', nome, '\n   ', str(e).splitlines()[0][:400])
    return deco
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=os.path.join(RAIZ, 'dist'), **k)
    def log_message(s, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H); srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
DOA = 'blk1ae3swd3lb6g3fobxuq64gxi7jk5qk2rq5z5zu5v6pxexfkhfvumvp6zpyn2q'
erros = []

with sync_playwright() as pw:
    nav = pw.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    ctx = nav.new_context(viewport={'width': 1280, 'height': 900}, permissions=['clipboard-read', 'clipboard-write'])
    ctx.add_init_script(FAKE); ctx.add_init_script("try{localStorage.setItem('blokun.language','pt-BR')}catch{}")
    def abrir(hash):
        p = ctx.new_page(); p.on('pageerror', lambda e: erros.append(str(e)))
        p.goto(BASE + hash); return p
    print('Transparência · links diretos')

    @caso('#scan/bloco/0 abre a gênese direto, com "Copiar link" e endereço na barra')
    def _():
        p = abrir('#scan/bloco/0')
        expect(p.get_by_role('heading', name='Bloco #0')).to_be_visible(timeout=20000)
        p.get_by_role('button', name='Copiar link').click()
        expect(p.get_by_role('button', name='Link copiado')).to_be_visible()
        assert p.evaluate('navigator.clipboard.readText()') == 'https://blokun.org/#scan/bloco/0'
        assert p.url.endswith('#scan/bloco/0'), p.url
        global TXID; TXID = p.locator('.tp-row code').first.inner_text() if p.locator('.tp-row code').count() else None
        p.close()

    @caso('transação da gênese pelo link #scan/tx/<txid> e voltar')
    def _():
        p = abrir('#scan/bloco/0')
        expect(p.get_by_role('heading', name='Bloco #0')).to_be_visible(timeout=20000)
        p.locator('.tp-detail .tp-row, .tp-row').first.click()
        expect(p.get_by_text('Recompensa de bloco')).to_be_visible()
        assert '#scan/tx/' in p.url, p.url
        url = p.url; p.close()
        q = ctx.new_page(); q.on('pageerror', lambda e: erros.append(str(e))); q.goto(url)
        expect(q.get_by_text('Recompensa de bloco')).to_be_visible(timeout=20000)
        q.locator('.tp-back').click()
        expect(q.get_by_role('heading', name='Transparência')).to_be_visible()
        q.close()

    @caso('bloco que ainda não chegou: "Procurando na rede…", sem dizer que não existe')
    def _():
        p = abrir('#scan/bloco/99999')
        expect(p.get_by_text('Procurando na rede…')).to_be_visible(timeout=20000)
        p.close()

    @caso('endereço pelo link (doação)')
    def _():
        p = abrir('#scan/endereco/' + DOA)
        expect(p.get_by_role('heading', name='Endereço')).to_be_visible(timeout=20000)
        expect(p.get_by_text(DOA).first).to_be_visible()
        p.close()

    @caso('link estranho ou malicioso cai na página inicial, sem executar nada')
    def _():
        p = abrir('#scan/endereco/%22%3E%3Cimg%20src=x%20onerror=window.__xss=1%3E')
        expect(p.get_by_role('heading', name='Transparência')).to_be_visible(timeout=20000)
        expect(p.get_by_text('Todos os blocos')).to_be_visible()
        assert not p.evaluate('window.__xss')
        p.close()

    @caso('#scan simples continua abrindo a lista de blocos; colar outro link na mesma aba navega')
    def _():
        p = abrir('#scan')
        expect(p.get_by_text('Todos os blocos')).to_be_visible(timeout=20000)
        p.evaluate("location.hash = '#scan/bloco/0'")
        expect(p.get_by_role('heading', name='Bloco #0')).to_be_visible(timeout=5000)
        p.close()
    nav.close()

if erros: falhas.append('erros'); print('  ✗ erros na página:', *erros[:5], sep='\n    ')
print(f'\n{len(oks)} ok, {len(falhas)} falha(s)'); sys.exit(1 if falhas else 0)
