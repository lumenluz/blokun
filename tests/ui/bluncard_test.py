"""Bluncard: abre pelo menu do app e pela página própria, isolado da carteira; joga sozinho e a dois (build real, Chrome headless).
Uso: python3 tests/ui/bluncard_test.py   (na raiz; precisa de dist/ gerado por npm run build; CASO=trecho do nome roda só ele)"""
import http.server, json, os, re, socketserver, sys, threading
from playwright.sync_api import sync_playwright, expect

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FAKE = open(os.path.join(RAIZ, 'tests/ui/fake-relay.js')).read()
FOTOS = os.environ.get('FOTOS')
falhas, oks, erros = [], [], []
def caso(nome):
    def deco(f):
        if os.environ.get('CASO', '') not in nome: return
        try: f(); oks.append(nome); print('  ✓', nome)
        except Exception as e: falhas.append(nome); print('  ✗', nome, '\n   ', (str(e) or repr(e)).splitlines()[0][:400])
    return deco
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=os.path.join(RAIZ, 'dist'), **k)
    def end_headers(s): s.send_header('Access-Control-Allow-Origin', '*'); super().end_headers()  # como o GitHub Pages
    def log_message(s, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H); srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}/'
exe = os.environ.get('CHROME', '/usr/bin/google-chrome')

with sync_playwright() as pw:
    nav = pw.chromium.launch(executable_path=exe if os.path.exists(exe) else None, args=['--no-sandbox', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    def pagina(lingua, caminho='index.html', largura=1280, altura=844):
        ctx = nav.new_context(viewport={'width': largura, 'height': altura}, reduced_motion='reduce'); ctx.add_init_script("globalThis.BLUNCARD_TETO=60000;Object.defineProperty(navigator,'audioSession',{value:{type:'auto'}})"); caminho == 'index.html' and ctx.add_init_script(FAKE)
        ctx.add_init_script(f"try{{localStorage.setItem('blokun.language','{lingua}')}}catch{{}}")
        p = ctx.new_page(); # o relay de mentira dos testes tenta usar localStorage até dentro do quadro isolado; a recusa é esperada
        p.on('pageerror', lambda e: 'sandboxed and lacks' in str(e) or erros.append(str(e))); p.goto(BASE + caminho); return p
    def foto(p, nome):
        if FOTOS: p.screenshot(path=os.path.join(FOTOS, nome + '.png'))

    def pronto(q): q.locator('body.pronto').wait_for(timeout=60000)
    def isolado(p, fim):
        q = next(x for x in p.frames if fim in x.url)
        assert q.evaluate("()=>{try{localStorage.length;return 'leu'}catch(e){return e.name}}") == 'SecurityError', 'o jogo não lê a carteira'
        assert q.evaluate("()=>{try{return 'leu '+parent.document.title}catch(e){return e.name}}") == 'SecurityError', 'o jogo não alcança a página'
    def saldo(p): return p.evaluate("JSON.parse(localStorage.getItem('bluncard.treino')||'{}').saldo ?? 1e10")

    def dado(p, k, d=None): return p.evaluate("([k,d])=>JSON.parse(localStorage.getItem('bluncard.treino')||'{}')[k]??d", [k, d])
    def escolhe(f, n):
        """Abre o baralho e escolhe n cartas; elas vão sozinhas para a mesa, abertas."""
        f.locator('#monte').click(); f.locator('body.mao').wait_for(); q = f.locator('#leque button'); assert q.count() >= 5
        for k in range(n): q.nth(k).click()
        f.locator('body.arma').wait_for(timeout=60000); assert f.locator('#modos div').count() == n
    def joga(f, i, m): f.locator(f'#modos [data-i="{i}"][data-p="{m}"]').click(); expect(f.locator(f'#modos [data-i="{i}"][data-p="{m}"]')).to_have_attribute('aria-pressed', 'true')

    for lingua, largura, altura in (('pt-BR', 1280, 844), ('en', 390, 844), ('pt-BR', 320, 640)):
        @caso(f'DUELOS dentro do Blokun Art abre a arena por cima do app, sem tocar na carteira, e fechar volta ao Blokun Art · {lingua} {largura}px')
        def _():
            p = pagina(lingua, largura=largura, altura=altura); p.wait_for_timeout(1200); p.locator('button', has_text=re.compile('Criar carteira nova|Create (a )?new wallet', re.I)).first.click(timeout=15000); p.wait_for_timeout(1200)
            for _k in range(2):
                for d in '123456': p.keyboard.press(d)
                p.wait_for_timeout(1500)
            p.locator('button', has_text=re.compile('Anotei no papel|wrote|paper', re.I)).last.click(timeout=15000)
            p.get_by_role('button', name='Fechar carteira' if lingua == 'pt-BR' else 'Close wallet').click(timeout=15000)
            assert p.locator('.main-jogo').count() == 0, 'o Bluncard mora no Blokun Art'; b = p.locator('.main-expo'); expect(b).to_be_visible(timeout=20000)
            def duelos():
                d = p.frame_locator('.expo-quadro').locator('#duelos'); expect(d).to_be_visible(timeout=20000); c = d.bounding_box(); assert c['x'] >= 0 and c['x'] + c['width'] <= largura and c['height'] >= 56, c; assert ('DUELOS' if lingua == 'pt-BR' else 'DUELS') in d.inner_text(); foto(p, f'duelos-{largura}'); d.click()
            antes = p.evaluate("JSON.stringify(Object.keys(localStorage).filter(k=>!k.startsWith('bluncard')).sort())")
            b.click(); duelos(); f = p.frame_locator('.expo-quadro'); pronto(f); isolado(p, 'jogo.html'); f.locator('#jogar').click(); f.locator('body.pede').wait_for()
            x, a = p.locator('.expo-fechar').bounding_box(), f.locator('#bAjuda').bounding_box(); assert a['x'] + a['width'] <= x['x'], 'o botão de fechar cobre a ajuda'
            escolhe(f, 3); f.locator('#vai').click(); f.locator('body.fim').wait_for(timeout=150000); p.wait_for_timeout(900); foto(p, f'bluncard-app-{largura}'); s = saldo(p); assert 99e8 <= s <= 101e8, s
            p.locator('.expo-fechar').click(); expect(p.frame_locator('.expo-quadro').locator('#duelos')).to_be_visible(timeout=20000); p.locator('.expo-fechar').click(); assert p.locator('.universe-expo').count() == 0; expect(b).to_be_focused(); assert p.evaluate("JSON.stringify(Object.keys(localStorage).filter(k=>!k.startsWith('bluncard')).sort())") == antes, 'mexeu no que é da carteira'
            b.click(); duelos(); pronto(p.frame_locator('.expo-quadro')); p.frame_locator('.expo-quadro').locator('#jogar').click(); expect(p.frame_locator('.expo-quadro').locator('#saldo b')).to_have_text(re.compile(str(int(s / 1e8)))); p.context.close()

    for lingua, caminho, telas in (('pt-BR', 'pt/bluncard/', ((1536, 640), (844, 390), (320, 640))), ('en', 'en/bluncard/', ((390, 844), (320, 640)))):
        for largura, altura in telas:
            @caso(f'página do jogo: 1 a 5 cartas, saldo confere e nada sai da tela · {lingua} {largura}x{altura}')
            def _():
                p = pagina(lingua, caminho, largura, altura); fora = []; p.on('request', lambda r: r.url.startswith((BASE, 'data:')) or fora.append(r.url)); f = p.frame_locator('#jogo'); pronto(f); isolado(p, 'jogo.html'); assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'); quadro = p.locator('#jogo').bounding_box(); som = lambda: p.evaluate('navigator.audioSession.type'); assert som() == 'playback', 'a página de fora pede som, para o iPhone no silencioso'
                for n in ((1, 2, 3, 4, 5) if largura == 1536 else (1, 5)):
                    f.locator(f'#tam button >> nth={n - 1}').click(); f.locator('#jogar').click(); f.locator('body.pede').wait_for(); f.locator('#bSom').click(); expect(f.locator('#bSom')).to_have_attribute('aria-pressed', 'false'); p.wait_for_timeout(60); assert som() == 'auto'; f.locator('#bSom').click(); f.locator('#tBlun').click(); f.locator('#mais').click(); antes = saldo(p)
                    for s in ('#toque', '#saldo', '.quanto', '#tipo', '#bInicio', '#bAjuda', '#linha'):
                        c = f.locator(s).bounding_box(); assert c['x'] >= 0 and c['x'] + c['width'] <= largura and c['y'] >= quadro['y'] and c['y'] + c['height'] <= quadro['y'] + quadro['height'] + 1, f'{s} fora com {n}: {c}'
                    carta = n in (3, 5); f.locator('#tCarta' if carta else '#tBlun').click(); tinha = dado(p, 'cartas'); escolhe(f, n); joga(f, 0, 1); joga(f, n - 1, 2)
                    if n > 1: joga(f, 0, 2); assert f.locator('#modos [data-p="2"][aria-pressed=true]').count() == 1, 'só um Reverte'; assert f.locator(f'#modos [data-i="{n - 1}"][data-p="0"]').get_attribute('aria-pressed') == 'true'
                    caixas = [f.locator('#modos button').nth(k).bounding_box() for k in range(3 * n)] + [f.locator(x).bounding_box() for x in ('#vai', '#troca')]
                    for c in caixas: assert c['x'] >= 0 and c['x'] + c['width'] <= largura and c['y'] >= quadro['y'] and c['y'] + c['height'] <= quadro['y'] + quadro['height'] + 1 and c['height'] >= 40 and c['width'] >= 18, f'botão fora ou pequeno com {n}: {c}'
                    for k, c in enumerate(caixas):
                        for e in caixas[k + 1:]: assert c['x'] + c['width'] <= e['x'] + 1 or e['x'] + e['width'] <= c['x'] + 1 or c['y'] + c['height'] <= e['y'] + 1 or e['y'] + e['height'] <= c['y'] + 1, f'botões um sobre o outro com {n}: {c} {e}'
                    assert all(abs(caixas[3 * k + a]['y'] - caixas[3 * k]['y']) < 6 for k in range(n) for a in (1, 2)), 'os três símbolos ficam lado a lado'; assert f.locator('#modos button').evaluate_all("l=>l.every(e=>e.getAttribute('aria-label'))"); n == 5 and foto(p, f'bluncard-jogada-{lingua}-{largura}')
                    f.locator('body').evaluate("b=>{globalThis.olhoP?.disconnect();globalThis.pagos=[];olhoP=new MutationObserver(l=>l.forEach(m=>m.addedNodes.forEach(e=>e.className?.startsWith?.('ganhou')&&pagos.push(e.textContent))));olhoP.observe(b,{childList:true})}")
                    f.locator('body').evaluate("""b=>{globalThis.focos=[];globalThis.torto=[];const r=b.querySelector('.foco');new MutationObserver(()=>{if(+r.style.opacity<.95)return;const d=[...r.querySelectorAll('.dito')].map(e=>e.dataset.id).join(),k=document.querySelector('#linha').textContent+r.innerText.split('\\n')[0];
                        if(focos.at(-1)?.k!==k)focos.push({k,v:[]});if(focos.at(-1).v.at(-1)!==d)focos.at(-1).v.push(d);const q=r.getBoundingClientRect();if(q.left<0||q.right>innerWidth||q.top<0||q.bottom>innerHeight||[...r.querySelectorAll('.item>span')].some(e=>e.scrollWidth>e.clientWidth+1))torto.push([q.left,q.top,q.right,q.bottom,r.innerText])}).observe(r,{attributes:true,subtree:true})}""")
                    f.locator('#vai').click(); f.locator('body.fim').wait_for(timeout=150000); vi = f.locator('body').evaluate('()=>focos'); assert len(vi) == n and all(x['v'][-1] == 'raridade,metal,forca,jogada' for x in vi), ('cada combate compara os quatro itens do verso', vi); assert not f.locator('body').evaluate('()=>torto'), ('a comparação cabe na tela', f.locator('body').evaluate('()=>torto[0]')); a, b = int(f.locator('#eu').inner_text()), int(f.locator('#ele').inner_text()); r = f.locator('#fala b').inner_text(); p.wait_for_timeout(150); d = saldo(p) - antes
                    assert (a > b) == (r in ('Vitória', 'Victory')) and (a < b) == (r in ('Derrota', 'Defeat')), (r, a, b); assert a + b <= n; pg = f.locator('body').evaluate('()=>pagos'); assert [sum(x[0] == s for x in pg) for s in '+−'] == ([0, 0] if carta else [a, b]), (pg, a, b); assert carta or f.locator('#bolsa b').text_content().split()[0][:4] == f.locator('#saldo b').inner_text().split()[0][:4], 'o saldo do duelo termina igual ao saldo'
                    if carta: assert d == 0; fica = dado(p, 'cartas'); assert len(fica) == len(tinha) + a - b or len(fica) == 10, (len(tinha), a, b, len(fica))
                    else: assert dado(p, 'cartas') == tinha; assert (d > 0) == (a > b) and (d < 0) == (a < b), (a, b, d)
                    f.locator('#bInicio').click(); f.locator('body.inicio').wait_for()
                foto(p, f'bluncard-{lingua}-{largura}'); assert not fora, fora; p.context.close()

    @caso('duelo a dois por salas: criar, listar, entrar, jogar, e os saldos fecham')
    def _():
        ligados = []
        def relay(ws):
            est = {'f': None}; ligados.append((ws, est))
            def ouve(m):
                d = json.loads(m)
                if d[0] == 'REQ': est['f'] = d[2]
                elif d[0] == 'EVENT':
                    ws.send(json.dumps(['OK', d[1]['id'], True, '']))
                    for o, e in ligados:
                        if e['f'] and d[1]['kind'] in e['f']['kinds'] and d[1]['tags'][0][1] in e['f']['#t']: o.send(json.dumps(['EVENT', 'mesa', d[1]]))
            ws.on_message(ouve)
        ps = []
        for lingua, w, h in (('pt-BR', 1280, 760), ('en', 390, 844)):
            ctx = nav.new_context(viewport={'width': w, 'height': h}, reduced_motion='reduce'); ctx.add_init_script('globalThis.BLUNCARD_TETO=60000'); ctx.route_web_socket(re.compile('^wss:'), lambda ws: None if 'damus' in ws.url else relay(ws)); p = ctx.new_page(); p.on('pageerror', lambda e: erros.append(str(e))); p.goto(BASE + ('pt' if lingua == 'pt-BR' else 'en') + '/bluncard/'); pronto(p.frame_locator('#jogo')); ps.append(p)
        A, B = ps; a, b = A.frame_locator('#jogo'), B.frame_locator('#jogo')
        for k, (n, valor, un, mostra) in enumerate(((2, '2,5', 'BLUN', '2.5 BLUN'), (3, '700', 'Kostab', '700 Kostab'), (5, None, None, 'Playing for the cards'))):
            # B olha a lista antes de a sala existir; A cria; a linha aparece sozinha com a chave, as cartas e o valor.
            b.locator('#desafia').click(); expect(b.locator('#diz')).to_contain_text('No open rooms', timeout=20000); assert b.locator('#lista button').count() == 0
            a.locator('#desafia').click(); expect(a.locator('#cria')).to_be_enabled(timeout=20000); a.locator('#cria').click(); a.locator(f'[data-n="{n}"]').click(); a.locator('[data-t="blun"]' if valor else '[data-t="carta"]').click()
            if valor:
                if a.locator('#nUn').inner_text() != un: a.locator('#nUn').click()
                a.locator('#nValor').fill(valor)
            k == 0 and foto(A, 'bluncard-cria'); a.locator('#abreSala').click(); a.locator('.minha').wait_for(timeout=20000); linha = b.locator('#lista button'); expect(linha).to_have_count(1, timeout=15000); t = linha.inner_text(); assert mostra in t and f'{n} cards' in t and a.locator('.minha b').inner_text() in t, t
            k == 0 and foto(B, 'bluncard-salas'); assert re.fullmatch('[0-9a-f]{4}…', a.locator('.minha b').inner_text()); linha.click()
            for q in (a, b): q.locator('body.pede').wait_for(timeout=30000); assert not q.locator('.quanto').first.is_visible()
            q, o = ((a, b), (b, a), (a, b))[k]; antes = saldo(A) + saldo(B); cartas = sorted(dado(A, 'cartas') + dado(B, 'cartas')); escolhe(q, n); joga(q, 1, 2); q.locator('#vai').click(); expect(o.locator('#linha')).to_have_class('bom', timeout=15000); k == 0 and foto(B, 'bluncard-aceitou'); escolhe(o, n); joga(o, 0, 1); assert o.locator('body.joga').count() == 0; o.locator('#vai').click()
            for z in (a, b): z.locator('body.joga').wait_for(timeout=20000)
            for z in (a, b): z.locator('body.fim').wait_for(timeout=60000)
            A.wait_for_timeout(300); assert (a.locator('#eu').inner_text(), a.locator('#ele').inner_text()) == (b.locator('#ele').inner_text(), b.locator('#eu').inner_text()); assert saldo(A) + saldo(B) == antes == 2e10, (saldo(A), saldo(B)); k == 0 and foto(A, 'bluncard-dois'); fica = dado(A, 'cartas') + dado(B, 'cartas'); assert sorted(fica) == cartas or min(len(cartas), 10) >= 5 and len(fica) > len(cartas), 'carta que sai de um entra no outro'
            for q in (a, b): q.locator('#bInicio').click(); q.locator('body.inicio').wait_for()
           
        [p.context.close() for p in ps]

    nav.close()
if erros: falhas.append('erros de página'); print('  ✗ erros:', erros[:4])
print(f'{len(oks)} ok, {len(falhas)} falhas'); sys.exit(bool(falhas))
