#!/usr/bin/env python3
"""Confere docs/vetores/endereco-raiz.json sem usar nenhum código da Blokun: só SHA-256 e docs/ENDERECO-RAIZ.md.

Refaz o endereço da raiz a partir da semente, lê cada transação byte a byte e confere txid, assinaturas, caminhos,
multiprova, taxas e devolução. Uso: python3 tools/conferir-vetores.py [arquivo]
"""
import hashlib, json, pathlib, sys

H = lambda *p: hashlib.sha256(b"".join(p)).digest()
u8 = lambda n: bytes([n])
u32 = lambda n: n.to_bytes(4, "big")
NIVEIS = {3: 10, 4: 12, 5: 16}


def cadeia(x, de, ate, semente_publica, c):
    for passo in range(de, ate):
        x = H(b"\x01", semente_publica, u8(c), u8(passo), x)
    return x


def digitos(msg):
    soma = sum(255 - b for b in msg)
    return list(msg) + [soma >> 8, soma & 255]


def endereco_wots(mestra, i):
    ps = H(b"blokun/pubseed", mestra, u32(i))
    return H(b"blokun/addr", ps, *[cadeia(H(b"blokun/sk", mestra, u32(i), u8(c)), 0, 255, ps, c) for c in range(34)])


def dono(sig, msg):
    assert len(sig) == 1120
    ps = sig[:32]
    return H(b"blokun/addr", ps, *[cadeia(sig[32 + 32 * c:64 + 32 * c], d, 255, ps, c) for c, d in enumerate(digitos(msg))])


folha = lambda i, a: H(b"blokun/raiz/folha", u32(i), a)
no = lambda nivel, pos, e, d: H(b"blokun/raiz/no", u8(nivel), u32(pos), e, d)
topo = lambda tipo, n: H(b"blokun/raiz/v1", u8(tipo), u8(NIVEIS[tipo]), n)


def pelo_caminho(tipo, i, wots, nos):
    assert len(nos) == NIVEIS[tipo]
    x = folha(i, wots)
    for nivel, irmao in enumerate(nos):
        x = no(nivel, i >> 1, irmao, x) if i & 1 else no(nivel, i >> 1, x, irmao)
        i >>= 1
    return topo(tipo, x)


def pela_multiprova(tipo, pares, nos):
    atual, nos = dict(pares), list(nos)
    for nivel in range(NIVEIS[tipo]):
        acima = {}
        for i in sorted(atual):
            if i >> 1 in acima:
                continue
            irmao = atual[i ^ 1] if i ^ 1 in atual else nos.pop(0)
            acima[i >> 1] = no(nivel, i >> 1, irmao, atual[i]) if i & 1 else no(nivel, i >> 1, atual[i], irmao)
        atual = acima
    assert not nos, "nó sobrando"
    return topo(tipo, atual[0])


class Leitor:
    def __init__(self, b): self.b, self.p = b, 0
    def ler(self, n):
        assert self.p + n <= len(self.b), "truncada"
        self.p += n
        return self.b[self.p - n:self.p]
    def n(self, k): return int.from_bytes(self.ler(k), "big")


def saidas(r): return [(r.n(8), r.n(1), r.ler(32)) for _ in range(r.n(1))]


def sem_provas(ents, sai, dev):
    b = u8(2) + u8(len(ents))
    for e in ents:
        b += u8(3 if e["t"] >= 3 else e["t"]) + e["txid"] + u8(e["i"]) + (u32(e["chave"]) if e["t"] >= 3 else b"")
    return b + escreve_saidas(sai) + dev


def escreve_saidas(s): return u8(len(s)) + b"".join(v.to_bytes(8, "big") + u8(t) + a for v, t, a in s)


def ler_v2(b, com_provas):
    r = Leitor(b)
    assert r.n(1) == 2
    ents = []
    for _ in range(r.n(1)):
        e = {"t": r.n(1), "txid": r.ler(32), "i": r.n(1)}
        if e["t"] >= 3: e["chave"] = r.n(4)
        if com_provas and e["t"] == 3: e["nos"] = [r.ler(32) for _ in range(r.n(1))]
        if com_provas: e["sigs"] = [r.ler(1120) for _ in range(2 if e["t"] == 2 else 1)]
        ents.append(e)
    sai = saidas(r)
    t = r.n(1)
    dev = (t, r.ler(32)) if t else None
    grupos = [(r.n(1), r.ler(32), [r.ler(32) for _ in range(r.n(2))]) for _ in range(r.n(1))] if com_provas else []
    assert r.p == len(b), "sobra"
    return ents, sai, dev, grupos, (u8(t) + dev[1] if dev else u8(0))


msg_simples = lambda txid, i: H(b"blokun/sighash/v1", txid, u8(i))
msg_raiz = lambda txid, i, gt, gi, tipo, addr, k: H(b"blokun/sighash/raiz/v2", txid, u8(i), gt, u8(gi), u8(tipo), addr, u32(k))


def conferir(caso):
    b, forma, txid = (bytes.fromhex(caso[k]) for k in ("bytes", "forma_do_txid", "txid"))
    moedas = {(m["txid"], m["indice"]): m for m in caso["moedas_gastas"]}
    pega = lambda e: moedas[(e["txid"].hex(), e["i"])]
    addr = lambda m: bytes.fromhex(m["endereco"])
    assert H(forma) == txid, "txid"
    total, v = sum(m["valor"] for m in moedas.values()), b[0]
    taxa_certa = total // 10_000
    if v == 1:
        r = Leitor(b); r.n(1); sem, n = u8(1), r.n(1); sem += u8(n); ents = []
        for _ in range(n):
            e = {"txid": r.ler(32), "i": r.n(1)}; k = r.n(1); e["sigs"] = [r.ler(1120) for _ in range(k)]
            sem += e["txid"] + u8(e["i"]) + u8(k); ents.append(e)
        sai = saidas(r); assert r.p == len(b) and sem + escreve_saidas(sai) == forma
        for i, e in enumerate(ents): assert dono(e["sigs"][0], msg_simples(txid, i)) == addr(pega(e)), "assinatura"
    elif v == 2:
        ents, sai, dev, grupos, dev_b = ler_v2(b, True)
        assert sem_provas(ents, sai, dev_b) == forma, "forma do txid"
        juntas = {}
        for i, e in enumerate(ents):
            m = pega(e)
            if e["t"] == 1:
                assert dono(e["sigs"][0], msg_simples(txid, i)) == addr(m), "assinatura"
                continue
            assert m["chave"] == e["chave"], "chave"
            w = dono(e["sigs"][0], msg_raiz(txid, i, e["txid"], e["i"], m["tipo"], addr(m), e["chave"]))
            if e["t"] == 3: assert pelo_caminho(m["tipo"], e["chave"], w, e["nos"]) == addr(m), "caminho"
            else: juntas.setdefault((m["tipo"], addr(m)), {})[e["chave"]] = folha(e["chave"], w)
        assert {(t, a) for t, a, _ in grupos} == set(juntas), "grupos"
        for t, a, nos in grupos: assert pela_multiprova(t, juntas[(t, a)], nos) == a, "multiprova"
    elif v == 3:
        r = Leitor(b); r.n(1); e = {"txid": r.ler(32), "i": r.n(1), "chave": r.n(4)}; m = pega(e)
        ptx, pi, gt, gi, sig = r.ler(32), r.n(1), r.ler(32), r.n(1), r.ler(1120)
        nos = [r.ler(32) for _ in range(r.n(1))]; corpo = r.ler(r.n(2)); sai = saidas(r)
        assert r.p == len(b) and m["chave"] == e["chave"]
        w = dono(sig, msg_raiz(ptx, pi, gt, gi, m["tipo"], addr(m), e["chave"]))
        assert pelo_caminho(m["tipo"], e["chave"], w, nos) == addr(m), "prova"
        propria = (gt, gi) == (e["txid"], e["i"])
        assert propria == bool(corpo), "corpo só quando é a própria moeda"
        if corpo:
            assert H(corpo) == ptx
            velha = ler_v2(corpo, False)[0][pi]
            assert (velha["txid"], velha["i"], velha["chave"]) == (e["txid"], e["i"], e["chave"])
        assert sai == [(total - taxa_certa, m["tipo"], addr(m))], "saída"
    else:
        r = Leitor(b); r.n(1); n = r.n(1)
        refs = [r.n(1) for _ in range(n)] if v == 4 else [(r.ler(32), r.n(1)) for _ in range(n)]
        pos = refs if v == 4 else [r.n(1)]
        corpo = r.ler(r.n(2)); ents, _, dev, _, _ = ler_v2(corpo, False)
        sigs = [[r.ler(1120) for _ in range(ents[p]["t"])] for p in pos]; sai = saidas(r)
        assert r.p == len(b) and dev, "devolução"
        donos = {addr(m) for m in moedas.values()}
        for p, s in zip(pos, sigs): assert dono(s[0], msg_simples(H(corpo), p)) in donos, "assinatura"
        gastas = [(ents[p]["txid"], ents[p]["i"]) for p in refs] if v == 4 else refs
        assert gastas == sorted(gastas) and {(t.hex(), i) for t, i in gastas} == set(moedas), "moedas"
        if v == 5: assert not set(gastas) & {(e["txid"], e["i"]) for e in ents}, "moeda do próprio pagamento"
        assert sai == [(total - taxa_certa, dev[0], dev[1])], "saída"
    assert H(tirar(b, forma, v)) == txid
    return len(b)


def tirar(b, forma, v):
    """Forma do txid refeita dos bytes completos: tudo, menos assinaturas e nós."""
    if v in (1, 2): return forma  # já comparada acima
    r = Leitor(b)
    if v == 3:
        ini = r.ler(1 + 32 + 1 + 4 + 32 + 1 + 32 + 1); r.ler(1120); [r.ler(32) for _ in range(r.n(1))]; r.ler(r.n(2))
        return ini + r.b[r.p:]
    n = b[1]; ini = r.ler(2 + n) if v == 4 else r.ler(2 + 33 * n + 1)
    tam = r.ler(2); corpo = r.ler(int.from_bytes(tam, "big")); ents = ler_v2(corpo, False)[0]
    for p in (b[2:2 + n] if v == 4 else ini[-1:]): r.ler(1120 * ents[p]["t"])
    return ini + tam + corpo + r.b[r.p:]


def main(arquivo):
    d = json.loads(pathlib.Path(arquivo).read_text())
    z = d["raiz"]; semente = bytes.fromhex(d["semente"])
    mestra = H(b"blokun/raiz/v1/mestre", semente, u8(z["tipo"]), u8(NIVEIS[z["tipo"]]), u32(z["conta"]))
    assert mestra.hex() == z["mestra"], "mestra"
    nivel = [folha(i, endereco_wots(mestra, i)) for i in range(2 ** NIVEIS[z["tipo"]])]
    for k in z["chaves"]: assert nivel[k["i"]].hex() == k["folha"], "folha"
    n = 0
    while len(nivel) > 1:
        nivel = [no(n, i, nivel[2 * i], nivel[2 * i + 1]) for i in range(len(nivel) // 2)]; n += 1
    assert topo(z["tipo"], nivel[0]).hex() == z["endereco"], "endereço"
    for k in z["chaves"]:
        assert pelo_caminho(z["tipo"], k["i"], bytes.fromhex(k["endereco_wots"]), [bytes.fromhex(x) for x in k["caminho"]]).hex() == z["endereco"]
    print("  ✓ raiz refeita da semente: 1.024 chaves, mesmo endereço")
    for c in d["transacoes"]: print(f"  ✓ {c['nome']} · {conferir(c)} bytes")
    l = d["lista_da_pool"]; b = bytes.fromhex(l["bytes"])
    assert b == bytes([2, 2, 5]) + bytes.fromhex(l["principal"]) + b"\x05" + bytes.fromhex(l["reserva"]) and H(b).hex() == l["sha256"]
    print("  ✓ lista da pool · 68 bytes" if len(b) == 68 else f"  lista {len(b)}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).parent.parent / "docs/vetores/endereco-raiz.json")
