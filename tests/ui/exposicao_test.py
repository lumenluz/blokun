"""Exposição: o menu abre por cima do app, isolado da carteira, e a galeria funciona (build real, Chrome headless).
Uso: python3 tests/ui/exposicao_test.py   (na raiz; precisa de dist/ gerado por npm run build)"""
import http.server, os, re, shutil, socketserver, subprocess, sys, tempfile, threading
from playwright.sync_api import sync_playwright, expect

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FAKE = open(os.path.join(RAIZ, 'tests/ui/fake-relay.js')).read()
FOTOS = os.environ.get('FOTOS')
falhas, oks, erros = [], [], []
def caso(nome):
    def deco(f):
        try: f(); oks.append(nome); print('  ✓', nome)
        except Exception as e: falhas.append(nome); print('  ✗', nome, '\n   ', (str(e) or repr(e)).splitlines()[0][:400])
    return deco
# A galeria com as peças abertas volta quando a primeira Blokita nascer. Até lá ela não vai para o site, mas continua testada aqui.
GAL = tempfile.mkdtemp(); shutil.copytree(os.path.join(RAIZ, 'dist'), GAL, dirs_exist_ok=True, ignore=shutil.ignore_patterns('*.zip', '*.gz'))
subprocess.run(['node', '--input-type=module', '-e', "import{mkdirSync,writeFileSync}from'node:fs';import{pagina}from'./scripts/monolitos.mjs';for(const c of['pt','en']){mkdirSync(process.argv[1]+'/galeria/'+c,{recursive:true});writeFileSync(process.argv[1]+'/galeria/'+c+'/index.html',pagina(c,()=>''))}", GAL], cwd=RAIZ, check=True)
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=GAL, **k)
    def end_headers(s): s.send_header('Access-Control-Allow-Origin', '*'); super().end_headers()  # como o GitHub Pages
    def log_message(s, *a): pass
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), H); srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_address[1]}/'
exe = os.environ.get('CHROME', '/usr/bin/google-chrome')

with sync_playwright() as pw:
    nav = pw.chromium.launch(executable_path=exe if os.path.exists(exe) else None, args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    def pagina(lingua, caminho='index.html', largura=1280, altura=844):
        ctx = nav.new_context(viewport={'width': largura, 'height': altura}, reduced_motion='reduce'); ctx.add_init_script(FAKE)
        ctx.add_init_script(f"try{{localStorage.setItem('blokun.language','{lingua}')}}catch{{}}")
        p = ctx.new_page(); # o relay de mentira dos testes tenta usar localStorage até dentro do quadro isolado; a recusa é esperada
        p.on('pageerror', lambda e: 'sandboxed and lacks' in str(e) or erros.append(str(e))); p.goto(BASE + caminho); return p
    def foto(p, nome):
        if FOTOS: p.screenshot(path=os.path.join(FOTOS, nome + '.png'))

    for lingua, largura, quadro in (('pt-BR', 1280, 'pt/exposicao/'), ('en', 390, 'en/exhibition/')):
        @caso(f'menu Exposição abaixo da pool, abre e fecha sem tocar na carteira · {lingua} {largura}px')
        def _():
            p = pagina(lingua, largura=largura); p.wait_for_timeout(1200); p.locator('button', has_text=re.compile('Criar carteira nova|Create (a )?new wallet', re.I)).first.click(timeout=15000); p.wait_for_timeout(1200)
            for _k in range(2):
                for d in '123456': p.keyboard.press(d)
                p.wait_for_timeout(1500)
            p.locator('button', has_text=re.compile('Anotei no papel|wrote|paper', re.I)).last.click(timeout=15000)
            p.get_by_role('button', name='Fechar carteira' if lingua == 'pt-BR' else 'Close wallet').click(timeout=15000)
            b, pool = p.locator('.main-expo'), p.locator('.main-pool'); expect(b).to_be_visible(timeout=20000)
            assert b.bounding_box()['y'] > pool.bounding_box()['y'], 'fica abaixo da pool'; foto(p, f'menu-{largura}')
            b.click(); f = p.frame_locator('.expo-quadro'); expect(f.locator('#nome')).not_to_be_empty(timeout=30000); p.wait_for_timeout(3000); foto(p, f'dentro-{largura}')
            q = next(x for x in p.frames if x.url.endswith(quadro))
            assert q.evaluate("()=>{try{localStorage.length;return 'leu'}catch(e){return e.name}}") == 'SecurityError', 'o quadro não lê a carteira'
            assert q.evaluate("()=>{try{return 'leu '+parent.document.title}catch(e){return e.name}}") == 'SecurityError', 'o quadro não alcança o app'
            p.locator('.expo-fechar').click(); assert p.locator('.universe-expo').count() == 0; expect(b).to_be_focused(); p.context.close()

    for lingua, caminho, bloco, vago in (('pt-BR', 'pt/exposicao/', 'bloco 3.200', 'Lugar vago'), ('en', 'en/exhibition/', 'block 3,200', 'Empty spot')):
        for largura, altura in ((1440, 900), (1280, 640), (768, 1024), (390, 844), (320, 640)):
            @caso(f'espera da primeira Blokita: contagem, três abas e nenhuma peça à venda · {lingua} {largura}x{altura}')
            def _():
                p = pagina(lingua, caminho, largura, altura); expect(p.locator('.pv.acesa').nth(2)).to_be_attached(timeout=60000); expect(p.locator('#relogio:not(.mudo)')).to_be_visible(timeout=15000); foto(p, f'espera-{lingua}-{largura}')
                expect(p.locator('#ate')).to_contain_text(bloco); assert int(re.sub(r'\D', '', p.locator('#numero').inner_text())) > 0
                for aba in ('venda', 'minhas', 'nasceram'):
                    antes = p.locator('#nome').inner_text(); p.click(f'[data-aba={aba}]'); expect(p.locator('#nome')).not_to_have_text(antes); expect(p.locator(f'[data-aba={aba}]')).to_have_attribute('aria-selected', 'true')
                    a, t = p.locator('.a').bounding_box(), p.locator('.trilho').bounding_box(); assert a['y'] + a['height'] <= t['y'] + 1, f'{aba}: o botão passa por cima das abas'
                    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'estoura a largura'
                    if aba == 'minhas': expect(p.locator('.pv b').first).to_have_text(vago)
                texto = p.locator('body').inner_text(); assert 'blk1' not in texto and not re.search(r'\d BLUN', texto), 'nenhum dono e nenhum preço antes da hora'
                p.focus('[data-aba=nasceram]'); p.keyboard.press('ArrowRight'); expect(p.locator('[data-aba=venda]')).to_be_focused(); p.context.close()

    @caso('contagem ao vivo: segue a altura do relay, ignora salto impossível e muda de marco no 3.200')
    def _():
        import base64, json, struct
        def ev(h): return dict(id=f'{h:064x}', pubkey='0' * 64, sig='', kind=4747, created_at=2000000000 + h, tags=[['t', 'blokun-1'], ['d', str(h)]], content=base64.b64encode(bytes(85) + bytes([1, 0]) + struct.pack('>I', h) + bytes(80)).decode())
        for alturas, quer in (([2700], '500'), ([2700, 3_000_000], '500'), ([3190, 3200], '288')):
            ctx = nav.new_context(viewport={'width': 1280, 'height': 800}, reduced_motion='reduce'); ctx.add_init_script("const D=Date.now.bind(Date);Date.now=()=>D()+20*864e5")
            ctx.add_init_script(f"localStorage.setItem('__relay',{json.dumps(json.dumps([ev(h) for h in alturas]))})"); ctx.add_init_script(FAKE); p = ctx.new_page(); p.on('pageerror', lambda e: erros.append(str(e))); p.goto(BASE + 'pt/exposicao/')
            expect(p.locator('#numero')).to_have_text(quer, timeout=6000); ctx.close()

    @caso('contagem: aba que abre escondida conecta ao aparecer, e a altura do relay vale mais que a estimativa')
    def _():
        import base64, json, struct
        ev = lambda h: dict(id=f'{h:064x}', pubkey='0' * 64, sig='', kind=4747, created_at=2000000000 + h, tags=[['t', 'blokun-1'], ['d', str(h)]], content=base64.b64encode(bytes(85) + bytes([1, 0]) + struct.pack('>I', h) + bytes(80)).decode())
        for some in (1500, 9000):  # volta antes e depois de a estimativa aparecer
            ctx = nav.new_context(viewport={'width': 1280, 'height': 800}, reduced_motion='reduce'); ctx.add_init_script("const D=Date.now.bind(Date);Date.now=()=>D()+20*864e5;globalThis.some=true;Object.defineProperty(document,'hidden',{get:()=>globalThis.some})")
            ctx.add_init_script(f"localStorage.setItem('__relay',{json.dumps(json.dumps([ev(2700)]))})"); ctx.add_init_script(FAKE); p = ctx.new_page(); p.on('pageerror', lambda e: erros.append(str(e))); p.goto(BASE + 'pt/exposicao/'); p.wait_for_timeout(some)
            p.evaluate("()=>{globalThis.some=false;document.dispatchEvent(new Event('visibilitychange'))}"); expect(p.locator('#numero')).to_have_text('500', timeout=4000); expect(p.locator('#agora')).to_have_text('Bloco 2.700'); ctx.close()

    for lingua, largura in (('pt-BR', 1280), ('en', 390)):
        @caso(f'aba Blokitas na carteira: lugares vagos, sem ver a carteira, e o saldo volta igual · {lingua} {largura}px')
        def _():
            p = pagina(lingua, largura=largura); p.wait_for_timeout(1200); p.locator('button', has_text=re.compile('Criar carteira nova|Create (a )?new wallet', re.I)).first.click(timeout=15000); p.wait_for_timeout(1200)
            for _k in range(2):
                for d in '123456': p.keyboard.press(d)
                p.wait_for_timeout(1500)
            p.locator('button', has_text=re.compile('Anotei no papel|wrote|paper', re.I)).last.click(timeout=15000)
            endereco = p.locator('.universe-wallet').inner_text(); abas = p.locator('.wallet-main-tabs button'); abas.nth(1).click(); expect(p.locator('.wallet-overview')).to_be_hidden()
            q = p.frame_locator('.wallet-blokitas-quadro'); expect(q.locator('.pv.acesa').nth(5)).to_be_attached(timeout=60000); expect(q.locator('.ficha')).to_be_hidden(); p.wait_for_timeout(900); foto(p, f'carteira-{lingua}-{largura}')
            f = next(x for x in p.frames if x.url.endswith('#carteira')); assert f.evaluate("()=>{try{localStorage.length;return 'leu'}catch(e){return e.name}}") == 'SecurityError', 'o quadro não lê a carteira'
            m = p.locator('.wallet-menu-toggle'); m.click(); expect(p.locator('.wallet-blokitas')).to_be_hidden(); expect(p.locator('.wallet-main-tabs')).to_be_hidden(); m.click(); expect(p.locator('.wallet-overview')).to_be_visible(); assert p.locator('.universe-wallet').inner_text() == endereco
            abas.nth(1).click(); p.locator('.wallet-blokitas .wallet-menu-action').click(); expect(p.locator('.expo-quadro')).to_be_visible(); p.context.close()

    for lingua, caminho in (('pt-BR', 'galeria/pt/'), ('en', 'galeria/en/')):
        for largura, altura in ((1440, 900), (1707, 772), (1280, 640), (390, 844), (320, 640)):
            @caso(f'galeria abre, confere, mostra os números e anda na cadeia · {lingua} {largura}x{altura}')
            def _():
                p = pagina(lingua, caminho, largura, altura); expect(p.locator('#nome')).not_to_be_empty(timeout=30000); p.wait_for_timeout(1500); foto(p, f'galeria-{lingua}-{largura}')
                assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'estoura a largura'
                fim = p.locator('.a').bounding_box(); topo = p.locator('.trilho').bounding_box(); assert fim['y'] + fim['height'] <= topo['y'] + 2, 'os botões passam por cima da linha do tempo'
                p.click('#verificar'); expect(p.locator('#prova.ok')).to_be_visible(timeout=20000); foto(p, f'verificar-{lingua}-{largura}')
                fim = p.locator('#prova').bounding_box(); topo = p.locator('.trilho').bounding_box(); assert fim['y'] + fim['height'] <= topo['y'] + 1, f"a resposta do Verificar passa por cima da linha do tempo ({fim['y'] + fim['height'] - topo['y']:.0f} px)"
                p.click('#numeros'); expect(p.locator('#contas dd')).to_have_count(5, timeout=10000); expect(p.locator('#contas dd').last).not_to_be_empty(); p.wait_for_timeout(1500); foto(p, f'numeros-{lingua}-{largura}')
                fim = p.locator('.a').bounding_box(); topo = p.locator('.trilho').bounding_box(); assert fim['y'] + fim['height'] <= topo['y'] + 2, 'os números empurram os botões para cima da linha do tempo'
                p.click('#numeros'); antes = p.locator('#metal').inner_text(); p.click('#depois'); expect(p.locator('#metal')).not_to_have_text(antes, timeout=15000)
                p.focus('#linha'); p.keyboard.press('End'); expect(p.locator('#cena.vazia')).to_be_visible(timeout=15000); expect(p.locator('#verificar')).to_be_hidden()
                if altura >= 700: p.locator('#cunhos button').first.scroll_into_view_if_needed(); p.locator('#cunhos button').first.click(); expect(p.locator('#metal')).to_contain_text('Plasma', timeout=15000)
                p.context.close()

    # Placa de mentira: cada desenho custa nada e é contado. Mede o que a página PEDE à placa, em qualquer máquina, com o movimento ligado.
    PLACA = """(()=>{const W=WebGL2RenderingContext.prototype;globalThis.raios=0;globalThis.copias=0;let n=0;
      W.drawArrays=function(){raios++;this.clearColor((n=(n+37)%255)/255,.5,.5,1);this.clear(16384)};
      W.clientWaitSync=()=>0x911A;W.flush=()=>{};
      W.readPixels=function(){globalThis.espera=(globalThis.espera||0)+1};
      const d=CanvasRenderingContext2D.prototype.drawImage;CanvasRenderingContext2D.prototype.drawImage=function(...a){if(this.canvas.id==='peca')copias++;return d.apply(this,a)}})()"""
    @caso('depois de pronta, a peça se move sem pedir mais nada à placa de vídeo; pausa, arraste e troca de bloco seguem funcionando')
    def _():
        ctx = nav.new_context(viewport={'width': 1280, 'height': 800}, reduced_motion='no-preference'); ctx.add_init_script(FAKE); ctx.add_init_script(PLACA)
        p = ctx.new_page(); p.on('pageerror', lambda e: erros.append(str(e))); p.goto(BASE + 'galeria/pt/'); expect(p.locator('#nome')).not_to_be_empty(timeout=30000)
        def conta(ms):
            a = p.evaluate('[raios,copias]'); p.wait_for_timeout(ms); b = p.evaluate('[raios,copias]'); return b[0] - a[0], b[1] - a[1]
        def sossega(quando, move=True):
            for _k in range(40):
                r, c = conta(1500)
                if r == 0 and (c > 10) == move: break
            assert r == 0, f'{quando}: a placa não descansa ({r} desenhos em 1,5 s)'
            assert (c > 10) == move, f'{quando}: a peça deveria {"se mover" if move else "ficar parada"} ({c} quadros; botão: {p.locator("#girar").get_attribute("aria-label")}; peça: {p.evaluate("document.getElementById(\'peca\').width")})'
        sossega('ao abrir')
        assert p.evaluate('globalThis.espera||0') == 0, 'nenhum desenho pode parar a página esperando a placa'
        p.click('#girar'); sossega('em pausa', False)
        p.click('#girar'); sossega('de volta do repouso')
        c = p.locator('#peca').bounding_box(); x, y = c['x'] + c['width'] * .6, c['y'] + c['height'] * .5
        r0 = p.evaluate('raios'); p.mouse.move(x, y); p.mouse.down(); p.mouse.move(x + 60, y, steps=8); p.wait_for_timeout(200); assert p.evaluate('raios') > r0, 'arrastar gira a peça'; p.mouse.up()
        sossega('depois do arraste')
        antes = p.locator('#metal').inner_text(); p.click('#depois'); expect(p.locator('#metal')).not_to_have_text(antes, timeout=15000); sossega('no bloco seguinte')
        ctx.close()

    for nome, demora, dura, move in (('placa fria só no começo: a peça se move', 300, 5000, True), ('placa lenta de verdade: a peça fica parada, nítida, e a placa descansa', 700, 1e9, False)):
        @caso(nome)
        def _():
            ctx = nav.new_context(viewport={'width': 1280, 'height': 800}, reduced_motion='no-preference'); ctx.add_init_script(FAKE); ctx.add_init_script(PLACA)
            ctx.add_init_script("{const W=WebGL2RenderingContext.prototype,f=W.fenceSync,d=W.drawArrays,q=new WeakMap();let ja=0,t0=0;W.drawArrays=function(...a){ja=1;t0||=performance.now();return d.apply(this,a)};W.fenceSync=function(...a){const s=f.apply(this,a);q.set(s,ja&&performance.now()-t0<%d?performance.now()+%d:0);ja=0;return s};W.clientWaitSync=s=>performance.now()<q.get(s)?0x911B:0x911A}" % (dura, demora))
            p = ctx.new_page(); p.on('pageerror', lambda e: erros.append(str(e))); p.goto(BASE + 'galeria/pt/'); expect(p.locator('#nome')).not_to_be_empty(timeout=30000)
            for _k in range(120):
                if p.evaluate('copias') > 400 if move else p.locator('#girar').get_attribute('aria-label') == 'Girar': break
                p.wait_for_timeout(500)
            for _k in range(30):
                a = p.evaluate('[raios,copias]'); p.wait_for_timeout(1500); b = p.evaluate('[raios,copias]')
                if a[0] == b[0]: break
            assert a[0] == b[0], 'a placa não descansa'; assert (b[1] - a[1] > 10) == move, f'{b[1] - a[1]} quadros em 1,5 s'; ctx.close()

    @caso('conferir os blocos novos que chegam do relay não para a página')
    def _():
        import base64, json
        novos = [dict(id=f'{k:064x}', pubkey='0' * 64, sig='', kind=4747, created_at=2000000000 + k, tags=[['t', 'blokun-1'], ['d', str(k)]], content=base64.b64encode(bytes([1, k + 1]) + bytes(67) + bytes([0x1f, 0, 0xff, 0xff]) + bytes(200)).decode()) for k in range(24)]
        ctx = nav.new_context(viewport={'width': 1280, 'height': 800}, reduced_motion='reduce'); ctx.add_init_script(f"localStorage.setItem('__relay',{json.dumps(json.dumps(novos))})"); ctx.add_init_script(FAKE); ctx.add_init_script(PLACA)
        ctx.add_init_script("globalThis.pior=0;addEventListener('load',()=>{let l=performance.now();const f=()=>{const a=performance.now();if(document.getElementById('nome').textContent)pior=Math.max(pior,a-l);l=a;setTimeout(f,5)};f()})")
        p = ctx.new_page(); p.on('pageerror', lambda e: erros.append(str(e))); p.goto(BASE + 'galeria/pt/'); expect(p.locator('#nome')).not_to_be_empty(timeout=30000); p.wait_for_timeout(6000)
        pior = p.evaluate('pior'); print(f'      maior parada: {pior:.0f} ms'); assert pior < 350, f'a página parou {pior:.0f} ms'; ctx.close()

    @caso('as doze formas têm equação, e nenhuma trava a página')
    def _():
        p = pagina('pt-BR', 'galeria/pt/', 1440, 900); expect(p.locator('#nome')).not_to_be_empty(timeout=30000)
        for f in p.evaluate("Object.values(MELHOR)"):
            p.evaluate("h=>{document.querySelector('#linha').dispatchEvent(new CustomEvent('ir',{detail:h}))}", f)
            expect(p.locator('#linha')).to_have_attribute('aria-valuenow', str(f), timeout=20000)
            if p.locator('#contas').is_hidden(): p.click('#numeros')
            expect(p.locator('#contas dd').last).not_to_be_empty(timeout=10000); t = p.locator('#contas dd').last.inner_text(); assert 'NaN' not in t and 'undefined' not in t, t
            print('     ', p.locator('#contas dd').nth(2).inner_text(), '|', t.replace('\n', ' ; '))
        p.context.close()
    nav.close()

if erros: falhas.append('erros'); print('  ✗ erros na página:', *erros[:5], sep='\n    ')
print(f'\n{len(oks)} ok, {len(falhas)} falha(s)'); sys.exit(1 if falhas else 0)
