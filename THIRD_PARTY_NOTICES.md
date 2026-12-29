# Avisos de terceiros

O Blokun embute (vendoriza) três bibliotecas, sem buscá-las na internet:

| Arquivo | Projeto | Licença | Uso |
|---|---|---|---|
| `src/vendor/qrcode.js` | [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 — © 2009 Kazuhiko Arase | MIT (cabeçalho no arquivo) | gerar QR Codes |
| `src/vendor/jsQR.js` | [jsQR](https://github.com/cozmo/jsQR) 1.4.0 — © Cosmo Wolfe | Apache-2.0 (`src/vendor/LICENSE-jsQR.txt`) | ler QR Codes quando o navegador não tem `BarcodeDetector` |
| `src/vendor/noble-schnorr.js` | [noble-curves](https://github.com/paulmillr/noble-curves) 2.4.0, com SHA-256 de [noble-hashes](https://github.com/paulmillr/noble-hashes) — © Paul Miller | MIT (`src/vendor/LICENSE-noble.txt`) | assinar eventos de transporte Nostr e verificar assinaturas públicas W-OTS+ |

"QR Code" é marca registrada da DENSO WAVE INCORPORATED.

## GGWave (experimental test-only dependency)
Georgi Gerganov, MIT License. Upstream: https://github.com/ggerganov/ggwave ; upstream JavaScript binding blob `b9ca22672b85ebe916ec7baa344bde983421751c`. Unmodified copy under `tests/vendor/ggwave.cjs` with full license in `tests/vendor/ggwave.LICENSE`. Not included in the LUMEN application build.

## BlunMiner (motor de placa de vídeo do Blokun Official Miner)
© 2026 gacanga. Apache License 2.0 (`miner/gpu/LICENSE-Apache-2.0.txt`). Upstream: https://github.com/gacanga/BlunMiner, commit `bf3950509366aa47fc13c69efe93d3ebb3f3b8a3` (versão 1.0.2). Arquivos em `miner/gpu/` (`blun_core.h`, `blun_host.cpp`, `blun_kernels.cu`, `build_kernels.py`), com as mudanças descritas em `miner/gpu/NOTICE`. O executável `blokun-gpu` é montado a partir desse código pelo CI do Blokun.

## Fontes da exposição Monolitos (src/site/fontes)

- Chakra Petch: Copyright 2018 The Chakra Petch Project Authors (https://github.com/m4rc1e/Chakra-Petch.git)
- IBM Plex Mono: Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"
- Inter: Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
