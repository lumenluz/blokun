import { t } from './i18n.js';
// "Apoie o Blokun": endereço de doação do projeto, copiado num clique.
// Os endereços do Blokun são de uso único (assinatura pós-quântica W-OTS+): depois que um recebe,
// o site passa a mostrar o próximo da lista, para nenhuma doação ficar presa num endereço já usado.
import { h, svgIcon, copyText, toast } from './dom.js';
import { addressFromText } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { DOACAO_CARTEIRA_001 } from './doacao-carteira-001.js';

export const DOACAO_LISTA = [
  'blk1ae3swd3lb6g3fobxuq64gxi7jk5qk2rq5z5zu5v6pxexfkhfvumvp6zpyn2q',
  'blk1afjqk25wrbdj63st5fuetlpkxt6hfja5lwywaowjasiyxxhki232yy6phc4q',
  'blk1aegdc5lm54buanepr3f6gu2o7exrbehdk3pnp65hlax4mezksktizleym5ca',
  'blk1ae275crhipnb5zk3vo4lldj3pvbazun5a7co3bmpuppmvspt4mn4mxzjceia',
  'blk1afh3zqjjmzkl6pf3cjipzvo67n4aqi4s3hzkx6yjgu3ixfsjlqtikwyn5whq',
  'blk1ae6sbn3xaaunj2g346v2vdp5ftgm3766qbi3zhf6flvjzhu4x5aujc2qhtiq',
  'blk1af73bqspzhcuh57ga4lzgm7bl6a7upja73kllgvght4jzaymfkvjvr6k4zuq',
  'blk1afyowl55jidsevqignrbvz2l433k7oc3bishci2njs7zwn7l23oglpefsmtq',
  'blk1ahifke7w4ulgrp2vlfdut74m4epbexwz6rh7diwebxphz4kogycmkginklfa',
  'blk1ahsmaxtg6f2dcmiz4eqpddwjysqszmgrsau6fjgucidhtuhtwglehkoll4ra',
  'blk1ah5ixha5ckmz74ejfie6vszgrbvhkocsy4spug6qu64byhy33es7nqiedx6q',
  'blk1ae4rekevc2uauee6lgyse3i2ph23l2dajr7224dvrqpoikjvdtm5tynzy5ja',
  'blk1ahxld72lqqizfz4pklocyg7qkgne3sxew7snaceq2bbbil4qqmuo7oljbhka',
  'blk1afux7bfyyblxu5zggcxw3cbbqbvwrqmvr4zfng3ientkhs6hnzzczssb5nlq',
  'blk1afu5soidp77kbpz2k6gu5nln3a5pzqenof6p2oiblwpx6jzetgejal57336a',
  'blk1ag4eyqq3hprclzx2qpvj2v3in6rboz2gl4hjdqdjqzonulfvwoqhkon75nlq',
  'blk1agrxwezd3tpkvsajmxsctl6oeovkwr6yzb4c37ms3lkhnbmdnnf6kb77p5dq',
  'blk1afx5p5h7iusnzqejpq54mv5kmhabcslf3i53h5tgfcu4nkphoiiayknnxefq',
  'blk1agbghvf5rjt3c33wjzkojywtjlbiiw6wosmimlirt6s5lutirhha7k3bxpaq',
  'blk1af5gwdi4dzlob3rtbctmjktvpmsbsasl6dvo4xkk2shndq3eixvx5swazcpq',
  'blk1ahfuyitzys274eilc4razlm7vkr5u3d2t7gl2rnqoubu2dmv7kr3gysx6zsq',
  'blk1af4v7b6yxi74jonuaamm24oxwdffisf34x7mk2pduhrngunn3klhe2g7mm5q',
  'blk1agr22bc5wxwvjevynt7fgjj5s54ol5xulqgs3jh2lqmvhfugyto3k6oks2xq',
  'blk1afc3t3lurqehjpge4npxagvuabdnsq2murehgluwrgoelc7upmcwdij6hx7q',
  'blk1aenjgh2pi4r56v6bjorwi3jseu2vsk5oym6jpri7hghk5mysfxxqdioondpa',
  'blk1ae5f7d6hyqhossufk4bjebi7mqmpsmuto3edzcbu7cv53b2fofd7lkpdclyq',
  'blk1agsdyvotetpu4fjhldtpeg4m4czslzdhsvred7iorv4k6d2eznnxkzbggnca',
  'blk1aetnvhkxn6csuj6v75nym7ozp3pn7blfx2i27g4tutc4uvbt3lzfs44tqjva',
  'blk1afqm4i3sitf5a7zexm5nahryswjewnw7b2qs3hbppi4njsvmugk4tok6cd3q',
  'blk1affdn2adb5knfr5sqgext5rn3lb62cfhaud6sakeka62u5r5fptxu7t3vuda',
  'blk1ahuybdficqzlyy225uwaesyttqpfayab622kmviuwo5ppuyqtmfzudpr2dwa',
  'blk1aft37p6b5egyykzyfqtohzl6vevcamj45cu7ta4ezt3bic6h32vkfsd2oggq',
  'blk1ahuyh6owsealmtqk3gczu5wy6briz5u6zrdv5ddj5gqtdj2hdhq77dbgk4ha',
  'blk1aezrg7ico5jvxv4thuprfkmkehdeddwjnlrfdngcid3nijudtpqd2ylk2u3q',
  'blk1aeiozs5aulxz6buf5wtqfflmlk37x5se2z7v3bleyi7gpe2xdooz7q2ynyiq',
  'blk1ahnnl7wpqsl2oq4b2p27m5g3euig42xkxyexbw4xtg3a5wmv7cecvs4ykrpq',
  'blk1af6apqmhugdm6xeqwwsbekj3te5ye2c2mkvtqyelpgdze3kwpiomhjgpkl7q',
  'blk1ahklksfhsu5jogd4xbjat43wuifyl3ix6dom6f7en4bqrcp3pe2d52hrrysa',
  'blk1agadfskcbdnhysfgaa63ba4tcrnfpc2pri3fhuwcidobcagp4j2ogrxg7znq',
  'blk1agafr67jfszaqz4g4im7ypitrr3e2vzmacdmu4jfrkurhgycc3h3unue6smq',
  'blk1aghwi7vqgthhhgotf2jc3rkdbjblmujsm2wmtfnigjv5adfi472mw65zsica',
  'blk1aei4requdx75yqk6hrkltxeaqcaf7ykabc6kd7bimcunhiv3sow7ggmn4h4q',
  'blk1agpoatqcujqvpzlw5ojuibw6nbzrmlpp2r4kwkxuqlbumixeo4zzk7k5tdbq',
  'blk1ae4o7ebtfpcz337d46qj47w3ptqpqn3bg7dps2ooyjyoscrqvz33uhcj6pxa',
  'blk1aejvoqqrp6yyk75nwd3sptstnptu3kju7iebpl7odp6tlypbzcrvbz5ujlya',
  'blk1agyp644x7h6qwrv2wv5n2cpzljnjnpewaeibjfn7op3llvpicjuesk4fiutq',
  'blk1ahzjsxgzmv5iodxutls24526m5533tdhxjc5zaxo5ob36c5cbrs27b5ocqvq',
  'blk1agjvbao7yl3iekvmwwnbte6ljjvufyyriuum3kohpm32fpuadayaneon3y5q',
  'blk1agamakorjx7axjv33qg34ow5auzbwudmk7a3yhlke5hmz7gjoa6ikojyww2q',
  'blk1agiqjlpmkskqfva3dk6zrpxax5bdgcatoao7fiaptl74u2snmaon2sswzxja',
  'blk1ag6o5lu2ic7cirql6xlrfshde2wu25i5rsdv4wgbrbq4x5xezgvcp33t2i5a',
  'blk1ae6u3jqqa6kf5rjisr4s3ki4be44n3bgoq7lpdybnkl4gscbtsvzt6vq5x6q',
  'blk1ah2c7dbt2qj2y7ovy6gl5nwhi52u2ipz4ddxkfh65mxjjtzxu5qyqty4h26q',
  'blk1aeguhtwymyxw4iccbjzlol3r5al2vouyv6namf2vwrpb3ygbuj3sqy36ad3a',
  'blk1agmripdwwryhcrhtdepccbr33rvc2mywotpr6amvjvbvyr74fj5emrbjdiuq',
  'blk1ahg5oclwwxndbzf2ejcd3iewchi6husrjmmati6dxmiwwzfag3dl2lqgp4ea',
  'blk1ahdf2xu3espqqvhxpsjfnhyxv7vcadoqvwtllcm5byqb7cbsdzab2a44gn2q',
  'blk1aetwqks5lxhdp4xuayzdpno5lwtrli2yvln672plzfpog4q745myvpc5m44q',
  'blk1aegekzhsuf6fg4vf6ioir4nrtpticdbigwereyfvqbowlf2jhga7zx7vzdda',
  'blk1agwsqztqlqdm2sa7vkytasmhnwjda3u5hbp6gotwslexf6moh4ha6xovrjfa',
  'blk1ae6fntonwhi46dy3tkp3yspyrzkouz6ekqdi75teoxwjzh5x7y2e7mqjaxfa',
  'blk1aeko2tutrg6hlstbixq7wfcoxy3nmufeyveghlaetpbhwgxc2u7gkbcgc23q',
  'blk1agasotuia45d5dnkjnzmevx7d6tgeybqttcdclhouwmq34i2binrl4ko3qda',
  'blk1ahz6btum3j2jv4cibmg54rdpr6cniulyrrgj46tfrzbig5uhavj7clum7vva',
  'blk1ahvvtwaefjt3grnwkewszridh25zhfgqlwqngeidnnkvckhbqisyati5qtkq',
  'blk1agxt3utmedhz4erk4c2kk26v2anhra22ins4codt4vhyepfdlq25cfrhghaa',
  'blk1afy734erm5pqi6ihgavxomjt3x7h3vxqn3hjtuzpfhtahzlcbr4jehgekphq',
  'blk1ae3cav5qne75ileleh6rjsvhoz3c4b6xbpiwsldflriad3qb7fekz5tlcwhq',
  'blk1aep7q73zymfqe2q4mcact4oacrmxl5bccv4x3zb2wwkcajinye35axhegkfa',
  'blk1afgpkucor26koj47pugu6nadtegeyplr5ngty5wanca3pbp64kea7fpdrkja',
  'blk1ahmquzaupmir7xdbd7le6z3rtbh6j7j2iwosvrefzufm6yuxwdhua5lgaz4q',
  'blk1ahrracjndcknca7d7jaqbpv4jqo7eucjkb5oux2zx3mhtd2mseguhefr7n7a',
  'blk1afc6rpipo2n4jinxf7zvzop2n233ub4q4zojwfq7zqqxnww3thnw6by2efxq',
  'blk1aebjirxglg352byqori3sb6me4tdsfykhjlea43p5vggl2ghztmrb44r37ha',
  'blk1aglc6knxmfhg4fwlw3xfnhoxc4euatsa5fimjrxfnbgpeukd4oezamr2wevq',
  'blk1agl5b3ndflrpy3mtejbaakihbqolowkb7shj4yevcppz45jk7em2ekr7fpyq',
  'blk1afd3q4f4xxvu5g7bzfpfeo27hsqy7zuls5murxgsi2ojffisczjc73f67c7q',
  'blk1agotdvquug3n3temhko5udswbo5rkjzudcuxwyskjihwfolathbrvf7e2dua',
  'blk1afkhzpjxvbdgbqnbkuywb6gvsrgtusrwky6oilfp2e32d2aoofptznlqvcba',
  'blk1aga5luk5ej6f53xj2p7tfrum2qj7pkdnkoscu34s2v6a5ynx2ulpbmewyxra',
  'blk1afhm3hv45nsdeygmm4qcsloweq3364r67r24bogfhaxlwc5cavzi7l6jom7q',
  'blk1ae4cysdd3n4g7t2g3wktagkj36duzl5gn7a3t4lw5wmze6c6j6sknwba22ga',
  'blk1afycun75nsmcys2zgx3qpngzwgsfkk2s2gkc435w5yiucq7tesnshyjeregq',
  'blk1aejkhzv6eax3yob45khedel4cw3e5fui4bk6f2qtwwjnv7y7xixqflk7v7aq',
  'blk1agy6go6kzhhcgdw24w3fodx5kb3ibzdyvf6wz2fvdcsrar3atdzgqhwkcqla',
  'blk1ag44dybsqntjz4py5s5pqo2gt73kgis2wnhitnfhcgciabpiiimwdyd5g26a',
  'blk1agzevwoiturjlaadigwkvvzlmlentzoask6gexjppssubdjd2zsp5xa2jy6a',
  'blk1aeqrpvyo7i5uftclhtpbexzupsw6jaeybdhy6lfd6hfme633ak7yyo4e5ffa',
  'blk1afn7ssxwfhsr2thtqwymuep3am3yb2xcmd2dtdxirpjqegklbjpwbwrjhzwq',
  'blk1agpm7yczxwuaxczoghimb6w3x3cg4waygakdwqiahdtia3hblxrpbpspkk4q',
  'blk1aglxcum5bqqxce5q7edy3zsdcuurvzrooqgdoec4c4iwlt6gpmo22dhnfhtq',
  'blk1aeue4la4xk3v4grm2vwnjjpdvmw5ry3a4pwaop2tnpmqthj4g2zan7atgbea',
  'blk1agejttgcgihpp25xkxs4hl2hashobzugggsrl6blylgkirbg7t7isnbkmcaa',
  'blk1afnnozfubf5jxz6x5g777b4jqtxi5d6mvpr4dgvhw7atffshfbyvsqar4g6q',
  'blk1ahh7ft6qzaz5v4zeyp43b3kqachiwgupb7a3c57pwablhfyolx3sfe2c3xma',
  'blk1ah7nqsbzorpf2junyqml37tf27ixi35h5fcnuh2r6ofpovjcs3jwo3ew6jja',
  'blk1aextxqkpsmz457tna4pvrz4qts6vv5asofi7lmbotphtcxp63b2mgfsrbpdq',
  'blk1agiprru4a4i6widckgenominx2dgaezzzn75fdcda2qj3dwlygzfw6ilkdaa',
  'blk1af2wuhpvvlg4plicq657evycidmndijs4r26ypwhzyf3n7pvmju7g2n4kbtq',
  'blk1ah6icbqzcjj6c5jgtirdiiqcdxzp43cfjkgbh6iw5alqtsqywm5o3p5ghvzq',
  'blk1agenw7jjrx3czkfuegstgvklg5vehezihjonksywx7dzr4ggpvjlvwh7wcjq',
  ...DOACAO_CARTEIRA_001.trim().split('\n'),
];

export async function proximoLivre(chain) {
  const usados = new Set();
  for (const outs of chain.allOutputs.values()) for (const o of outs) usados.add(toHex(o.addr));
  for (const texto of DOACAO_LISTA) {
    try { if (!usados.has(toHex(await addressFromText(texto)))) return texto; } catch {}
  }
  return null;
}

export function donationBox(chain, cleanup) {
  const addr = h('code', { class: 'donate-addr' }, '…');
  const btn = h('button', { type: 'button', class: 'donate-copy', disabled: true }, svgIcon('copy', 16), h('span', {}, t('Copiar endereço')));
  let atual = null;
  btn.addEventListener('click', async () => {
    if (!atual) return;
    await copyText(atual);
    btn.classList.add('ok'); btn.lastChild.textContent = t('Copiado');
    setTimeout(() => { btn.classList.remove('ok'); btn.lastChild.textContent = t('Copiar endereço'); }, 1800);
  });
  const box = h('section', { class: 'donate', 'aria-label': t('Apoie o Blokun') },
    h('div', { class: 'donate-text' },
      h('h2', {}, t('Apoie o Blokun')),
      h('p', {}, t('Sem pré-mineração e sem reserva do fundador: o Blokun nasceu do zero, aberto para todos. O projeto se mantém com a taxa de 2% da pool e com o apoio de quem acredita nele.'))),
    h('div', { class: 'donate-pay' }, addr, btn,
      h('small', {}, t('Cada endereço vale para uma doação (segurança pós-quântica). Para doar de novo, copie sempre daqui: o endereço muda depois de usado.'))));
  async function pintar() {
    atual = await proximoLivre(chain);
    addr.textContent = atual ? `${atual.slice(0, 14)}…${atual.slice(-10)}` : t('Endereço novo em breve');
    addr.title = atual || '';
    btn.disabled = !atual;
  }
  cleanup.add(chain.onChange(() => void pintar()));
  void pintar();
  return box;
}
