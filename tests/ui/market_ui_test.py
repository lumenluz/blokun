"""Teste de tela do Mercado P2P (Playwright, Chrome headless, relays falsos dentro da página).
Uso: python3 tests/ui/market_ui_test.py   (na raiz do repositório; precisa de dist/ gerado por npm run build)"""
import http.server, os, secrets, socketserver, sys, threading, time
from playwright.sync_api import sync_playwright, expect

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FAKE = open(os.path.join(RAIZ, 'tests/ui/fake-relay.js')).read()
falhas, oks = [], []

def caso(nome):
    def deco(f):
        def run(*a):
            try: f(*a); oks.append(nome); print('  ✓', nome)
            except Exception as e: falhas.append(nome); print('  ✗', nome, '\n   ', str(e).splitlines()[0][:400])
        return run
    return deco

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=RAIZ, **k)
    def log_message(s, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H); srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}'

def nova(ctx, url, erros):
    p = ctx.new_page()
    p.on('pageerror', lambda e: erros.append(f'pageerror {e}'))
    p.on('console', lambda m: m.type == 'error' and 'favicon.ico' not in m.location.get('url','') and erros.append(f'console {m.text} {m.location.get("url","")}'))
    p.on('dialog', lambda d: d.accept())
    p.goto(url)
    return p

def preencher(p, lado='vender', moeda='BRL', preco='0,35', mn='10', mx='1000', pag='Pix', tipo='telegram', contato='@vendedor_teste', nota='', ciente=True):
    f = p.locator('form.mk-form')
    sel = f.locator('select')
    sel.nth(0).select_option(lado); sel.nth(1).select_option(moeda)
    ins = f.locator('input:not([type=checkbox])')
    ins.nth(0).fill(preco); ins.nth(1).fill(mn); ins.nth(2).fill(mx); ins.nth(3).fill(pag)
    sel.nth(2).select_option(tipo); ins.nth(4).fill(contato)
    f.locator('textarea').fill(nota)
    cb = f.locator('input[type=checkbox]')
    if ciente != cb.is_checked(): cb.click()

with sync_playwright() as pw:
    nav = pw.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    ctx = nav.new_context(viewport={'width': 1280, 'height': 900}, locale='pt-BR')
    ctx.add_init_script(FAKE)
    ctx.add_init_script("try{localStorage.setItem('blokun.language','pt-BR')}catch{}")
    erros = []
    skA, skB = secrets.token_hex(32), secrets.token_hex(32)
    A = nova(ctx, f'{BASE}/tests/ui/market-harness.html?sk={skA}', erros)
    A.wait_for_function('window.__pronto')
    print('Mercado P2P · tela')

    @caso('vazio: mostra que não há ofertas, sem travar')
    def _():
        expect(A.locator('.mk-status')).to_contain_text('5 de 5 relays', timeout=5000)
        expect(A.get_by_text('Nenhuma oferta de venda em BRL.')).to_be_visible()
    _()

    @caso('formulário recusa dados ruins com mensagem clara e não publica nada')
    def _():
        A.get_by_role('button', name='Publicar oferta').click()
        A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-error')).not_to_be_empty()
        for preco, msg in [('abc', 'Preço inválido.'), ('-1', 'Preço inválido.'), ('0', 'Preço inválido.')]:
            preencher(A, preco=preco); A.get_by_role('button', name='Publicar', exact=True).click()
            expect(A.locator('.mk-error')).to_have_text(msg)
        preencher(A, mn='50', mx='10'); A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-error')).to_have_text('A quantidade mínima não pode passar da máxima.')
        preencher(A, contato='https://golpe.example/pix'); A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-error')).to_contain_text('Contato inválido')
        preencher(A, ciente=False); A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-error')).to_contain_text('Confirme que entendeu')
        assert A.evaluate('window.__relayStore.length') == 0, 'publicou algo com dados inválidos'
    _()

    @caso('publica venda: aparece no livro, com link de contato montado por nós')
    def _():
        preencher(A, nota='<img src=x onerror="window.__xss=1"> pago rápido')
        A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-flash')).to_contain_text('publicada em 5 de 5', timeout=8000)
        card = A.locator('.mk-card').first
        expect(card).to_contain_text('0,35'); expect(card).to_contain_text('Sua oferta')
        expect(card.locator('a.mk-contact')).to_have_attribute('href', 'https://t.me/vendedor_teste')
        assert A.locator('.mk-card img').count() == 0 and not A.evaluate('window.__xss'), 'HTML da observação foi interpretado'
        expect(card).to_contain_text('<img src=x')
    _()

    @caso('espera de 20 s entre publicações')
    def _():
        A.get_by_role('button', name='Publicar oferta').click()
        preencher(A, lado='comprar', preco='0,20', contato='comprador@exemplo.com', tipo='email')
        A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-error')).to_contain_text('Aguarde')
    _()

    @caso('compra publicada vai para a coluna certa; e-mail vira mailto')
    def _():
        time.sleep(20.5)
        A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-flash')).to_contain_text('publicada', timeout=8000)
        compra = A.get_by_role('region', name='Quem compra BLUN')
        expect(compra.locator('.mk-card')).to_have_count(1)
        expect(compra.locator('a.mk-contact')).to_have_attribute('href', 'mailto:comprador@exemplo.com')
    _()

    @caso('limite de 3 ofertas ativas por pessoa')
    def _():
        time.sleep(20.5)
        A.get_by_role('button', name='Publicar oferta').click()
        preencher(A, preco='0,40'); A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-flash')).to_contain_text('publicada', timeout=8000)
        time.sleep(20.5)
        A.get_by_role('button', name='Publicar oferta').click()
        preencher(A, preco='0,45'); A.get_by_role('button', name='Publicar', exact=True).click()
        expect(A.locator('.mk-error')).to_contain_text('3 ofertas ativas')
        assert len(A.evaluate('window.__relayStore')) == 3
        A.get_by_role('button', name='Fechar').click()
    _()

    @caso('outra pessoa vê as ofertas ordenadas, sem botão de cancelar nas alheias')
    def _():
        B = nova(ctx, f'{BASE}/tests/ui/market-harness.html?sk={skB}', erros)
        B.wait_for_function('window.__pronto')
        venda = B.get_by_role('region', name='Quem vende BLUN')
        expect(venda.locator('.mk-card')).to_have_count(2, timeout=5000)
        precos = venda.locator('.mk-price b').all_inner_texts()
        assert precos[0].startswith('R$') and '0,35' in precos[0] and '0,40' in precos[1], precos
        assert B.get_by_role('button', name='Cancelar oferta').count() == 0
        B.close()
    _()

    @caso('cancelar some do livro para todos')
    def _():
        venda = A.get_by_role('region', name='Quem vende BLUN')
        venda.locator('.mk-card').filter(has_text='0,40').get_by_role('button', name='Cancelar oferta').click()
        expect(A.locator('.mk-flash')).to_contain_text('Oferta cancelada', timeout=8000)
        expect(venda.locator('.mk-card')).to_have_count(1, timeout=5000)
        C = nova(ctx, f'{BASE}/tests/ui/market-harness.html?sk={skB}', erros); C.wait_for_function('window.__pronto')
        expect(C.get_by_role('region', name='Quem vende BLUN').locator('.mk-card')).to_have_count(1, timeout=5000)
        C.close()
    _()

    @caso('troca de moeda filtra o livro e é lembrada')
    def _():
        A.get_by_role('radio', name='USDT').click()
        expect(A.get_by_text('Nenhuma oferta de venda em USDT.')).to_be_visible()
        A.reload(); A.wait_for_function('window.__pronto')
        expect(A.get_by_role('radio', name='USDT')).to_have_attribute('aria-checked', 'true')
        A.get_by_role('radio', name='BRL').click()
    _()

    @caso('4 relays mudos: ainda funciona com 1; todos mudos: aviso, sem travar')
    def _():
        D = ctx.new_page(); D.on('pageerror', lambda e: erros.append(f'pageerror {e}'))
        D.add_init_script("window.__relaysMudos=['damus','nos.lol','primal','snort']")
        D.goto(f'{BASE}/tests/ui/market-harness.html?sk={skB}'); D.wait_for_function('window.__pronto')
        expect(D.locator('.mk-status')).to_contain_text('1 de 5', timeout=15000)
        expect(D.locator('.mk-card')).to_have_count(2)
        D.close()
        E = ctx.new_page(); E.on('pageerror', lambda e: erros.append(f'pageerror {e}'))
        E.add_init_script("window.__relaysMudos=['damus','nos.lol','primal','snort','nostr.mom']")
        E.goto(f'{BASE}/tests/ui/market-harness.html?sk={skB}'); E.wait_for_function('window.__pronto')
        expect(E.locator('.mk-status')).to_contain_text('Nenhum relay respondeu', timeout=15000)
        expect(E.get_by_role('button', name='Atualizar')).to_be_enabled()
        E.close()
    _()

    @caso('página pública blokun.org/#mercado (build real): lê ofertas, não publica')
    def _():
        P = nova(ctx, f'{BASE}/dist/index.html#mercado', erros)
        expect(P.get_by_role('heading', name='Mercado P2P')).to_be_visible(timeout=8000)
        expect(P.locator('.mk-card')).to_have_count(2, timeout=8000)
        expect(P.get_by_text('Para publicar uma oferta')).to_be_visible()
        assert P.get_by_role('button', name='Publicar oferta').count() == 0
        P.screenshot(path='/tmp/mk-desktop.png', full_page=True)
        P.close()
    _()

    @caso('celular 390 px: sem rolagem lateral, botões com 40 px+')
    def _():
        m = nav.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        m.add_init_script(FAKE); m.add_init_script("try{localStorage.setItem('blokun.language','pt-BR')}catch{}")
        M = nova(m, f'{BASE}/tests/ui/market-harness.html?sk={skA}', erros); M.wait_for_function('window.__pronto')
        expect(M.locator('.mk-status')).to_contain_text('relays', timeout=8000)
        M.get_by_role('button', name='Publicar oferta').click()
        assert M.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'rolagem lateral no celular'
        pequenos = M.evaluate("[...document.querySelectorAll('.market button,.market select,.market input:not([type=checkbox])')].filter(e=>e.offsetParent).map(e=>e.getBoundingClientRect().height).filter(h=>h<36)")
        assert not pequenos, f'alvos pequenos: {pequenos}'
        M.screenshot(path='/tmp/mk-mobile.png', full_page=True)
        m.close()
    _()

    @caso('inglês e espanhol: textos traduzidos, sem português sobrando')
    def _():
        for code, titulo, venda in [('en', 'P2P market', 'Selling BLUN'), ('es', 'Mercado P2P', 'Venden BLUN')]:
            c = nav.new_context(); c.add_init_script(FAKE)
            c.add_init_script(f"try{{localStorage.setItem('blokun.language','{code}')}}catch{{}}")
            L = nova(c, f'{BASE}/tests/ui/market-harness.html?sk={skA}', erros); L.wait_for_function('window.__pronto')
            expect(L.get_by_role('heading', name=titulo)).to_be_visible()
            expect(L.get_by_role('heading', name=venda)).to_be_visible()
            L.get_by_role('button', name='Post an offer' if code == 'en' else 'Publicar oferta').click()
            txt = L.locator('.market').inner_text()
            for pt in ['Quem vende', 'Formas de pagamento', 'Entendi:', 'Preço por', 'Publicar oferta' if code == 'en' else 'Quem compra']:
                assert pt not in txt, f'{code}: sobrou "{pt}"'
            c.close()
    _()

    @caso('dentro da carteira (build real): menu › Mercado P2P abre e publica com a chave do aparelho')
    def _():
        c = nav.new_context(viewport={'width': 1280, 'height': 900}); c.add_init_script(FAKE)
        c.add_init_script("try{localStorage.setItem('blokun.language','pt-BR')}catch{}")
        W = nova(c, f'{BASE}/dist/index.html', erros); W.wait_for_timeout(1200)
        W.get_by_role('button', name='Criar carteira nova').click(); W.wait_for_timeout(1200)
        for _k in range(2):
            for d in '123456': W.keyboard.press(d)
            W.wait_for_timeout(1500)
        W.get_by_role('button', name='Anotei no papel').click(timeout=15000)
        W.get_by_role('button', name='Fechar carteira').click(); W.wait_for_timeout(600)
        W.locator('summary.product-trigger').first.click()
        W.get_by_role('button', name='Mercado P2P · comprar e vender').click()
        expect(W.get_by_role('heading', name='Mercado P2P')).to_be_visible(timeout=5000)
        assert '#p2p' in W.url or W.locator('.market').count() == 1
        W.get_by_role('button', name='Publicar oferta').click()
        preencher(W, preco='0,50', contato='@dono_da_carteira')
        W.get_by_role('button', name='Publicar', exact=True).click()
        expect(W.locator('.mk-flash')).to_contain_text('publicada', timeout=8000)
        expect(W.locator('.mk-card.mine')).to_have_count(1, timeout=5000)
        W.reload(); W.wait_for_timeout(1500)
        W.screenshot(path='/tmp/mk-app.png')
        c.close()
    _()

    nav.close()

if erros: falhas.append('erros no console'); print('  ✗ erros no console:', *erros[:8], sep='\n    ')
print(f'\n{len(oks)} ok, {len(falhas)} falha(s)')
sys.exit(1 if falhas else 0)
