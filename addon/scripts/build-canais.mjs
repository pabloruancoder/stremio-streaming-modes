// Canais de TV ao vivo do Brasil para a aba "TV" do app da Fire TV (Streaming Modes TV).
// Fontes: Free-TV (github.com/Free-TV/IPTV, só canais abertos) + iptvcat.net/brazil (só os que estão no ar) +
// iptv-org (lista do Brasil, com categorias e afiliadas regionais).
// Junta o mesmo canal de regiões diferentes (ex.: RecordTV + RecordTV Interior SP) em um item com várias regiões.
// Saída: <dist>/canais/brasil.json
//
// Canais pagos (Telecine, ESPN, HBO...) ficam de fora: nas listas públicas eles são retransmissões sem licença.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const OUT = process.argv[2] || '../dist';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
const FREE_TV = 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_brazil.m3u8';
const IPTV_ORG = 'https://iptv-org.github.io/iptv/countries/br.m3u';
const IPTVCAT = process.env.IPTVCAT_URL || 'https://iptvcat.net/brazil__1'; // IPTVCAT_URL: só para testar com páginas salvas

// Marcas de TV paga: ficam de fora.
const PAGOS = [
  'telecine', 'espn', 'hbo', 'globonews', 'globoplay', 'sportv', 'premiere', 'combate', 'a&e', 'a e latin', 'cartoon',
  'discovery', 'tlc', 'studio universal', 'universal tv', 'tooncast', 'warner', 'tnt', 'space', 'fox', 'disney',
  'nickelodeon', 'nick jr', 'paramount', 'megapix', 'axn', 'sony', 'history', 'lifetime', 'multishow', 'gnt',
  'viva', 'canal brasil', 'gloob', 'off', 'bis', 'national geographic', 'nat geo', 'amc', 'film&arts', 'film arts',
  'cinemax', 'star channel', 'star+', 'tcm', 'syfy', 'e! ', 'comedy central', 'mtv', 'vh1', 'discovery kids',
  'animal planet', 'arte 1', 'ra tim bum', 'tv series', 'curta', 'woohoo', 'bandsports', 'band sports', 'sbt kids',
];

// Emissoras com várias regiões: o nome do grupo e como o nome pode começar.
const REDES = [
  ['Record News', ['record news']],
  ['Record TV', ['recordtv', 'record tv', 'rede record', 'record']],
  ['SBT', ['sbt']],
  ['TV Globo', ['tv globo', 'rede globo', 'globo']],
  ['Band', ['tv bandeirantes', 'rede bandeirantes', 'bandeirantes', 'band']],
  ['RedeTV!', ['redetv!', 'redetv', 'rede tv!', 'rede tv']],
  ['TV Cultura', ['tv cultura']],
  ['TV Gazeta', ['tv gazeta']],
  ['TV Brasil', ['tv brasil']],
  ['CNT', ['rede cnt', 'cnt']],
  ['Futura', ['canal futura', 'futura']],
  ['Rede Vida', ['rede vida']],
  ['TV Canção Nova', ['tv cancao nova', 'tv canção nova', 'cancao nova', 'canção nova']],
  ['Rede Gospel', ['rede gospel']],
  ['Rede Minas', ['rede minas']],
  ['TV Aparecida', ['tv aparecida']],
  ['Novo Tempo', ['novo tempo']],
];

// Rede (campo "network" do iptv-org) -> grupo. Afiliadas com outro nome (ex.: "TV Paraense") viram região da rede.
const REDE_POR_NETWORK = {
  'tv globo': 'TV Globo', globo: 'TV Globo', 'rede globo': 'TV Globo', sbt: 'SBT', 'canais sbt': 'SBT',
  'sistema brasileiro de televisao': 'SBT', band: 'Band', 'redetv!': 'RedeTV!', 'rede cnt': 'CNT', 'rede futura': 'Futura',
  record: 'Record TV', recordtv: 'Record TV', 'record tv': 'Record TV',
};
// Grandes redes de TV aberta: categoria "TV aberta".
const TV_ABERTA = new Set(['TV Globo', 'Record TV', 'SBT', 'Band', 'RedeTV!', 'TV Cultura', 'TV Gazeta', 'TV Brasil', 'CNT',
  'Rede Vida', 'TV Canção Nova', 'Rede Minas', 'TV Aparecida', 'Futura', 'Novo Tempo', 'Rede Gospel', 'Record News']);
// Categoria do iptv-org (group-title / categories) -> nossa categoria. A primeira que bater vale.
const CATEGORIAS = [
  ['Infantil e desenhos', ['kids', 'animation', 'family']],
  ['Notícias', ['news', 'business', 'weather']],
  ['Esportes', ['sports', 'auto']],
  ['Religiosos', ['religious']],
  ['Música', ['music']],
  ['Filmes e séries', ['movies', 'series', 'classic', 'comedy']],
  ['Documentários e cultura', ['documentary', 'education', 'culture', 'science', 'travel', 'cooking', 'lifestyle']],
  ['Governo e legislativo', ['legislative']],
  ['Campo e agro', ['outdoor']],
  ['Compras', ['shop']],
];
const ORDEM_CATEGORIAS = ['TV aberta', 'Notícias', 'Infantil e desenhos', 'Esportes', 'Filmes e séries', 'Variedades',
  'Documentários e cultura', 'Religiosos', 'Música', 'Campo e agro', 'Governo e legislativo', 'Compras'];
function categoria(cats) {
  const cs = (cats || []).map((c) => norm(c));
  for (const [nome, chaves] of CATEGORIAS) if (cs.some((c) => chaves.includes(c))) return nome;
  return 'Variedades';
}

const ESTADOS = {
  ac: 'Acre', al: 'Alagoas', ap: 'Amapá', am: 'Amazonas', ba: 'Bahia', ce: 'Ceará', df: 'Distrito Federal',
  es: 'Espírito Santo', go: 'Goiás', ma: 'Maranhão', mt: 'Mato Grosso', ms: 'Mato Grosso do Sul', mg: 'Minas Gerais',
  pa: 'Pará', pb: 'Paraíba', pr: 'Paraná', pe: 'Pernambuco', pi: 'Piauí', rj: 'Rio de Janeiro',
  rn: 'Rio Grande do Norte', rs: 'Rio Grande do Sul', ro: 'Rondônia', rr: 'Roraima', sc: 'Santa Catarina',
  sp: 'São Paulo', se: 'Sergipe', to: 'Tocantins',
};
const NOMES_ESTADOS = Object.fromEntries(Object.values(ESTADOS).map((n) => [norm(n), n]));
// Cidades e apelidos que aparecem nos nomes (ex.: "Record TV Belem", "Record TV Itapoan").
const APELIDOS = {
  belem: 'Pará (Belém)', brasilia: 'Distrito Federal (Brasília)', goias: 'Goiás', goiania: 'Goiás (Goiânia)',
  itapoan: 'Bahia (Itapoan)', salvador: 'Bahia (Salvador)', minas: 'Minas Gerais', bh: 'Minas Gerais (BH)',
  'belo horizonte': 'Minas Gerais (BH)', rio: 'Rio de Janeiro', recife: 'Pernambuco (Recife)', manaus: 'Amazonas (Manaus)',
  'porto alegre': 'Rio Grande do Sul (Porto Alegre)', curitiba: 'Paraná (Curitiba)', fortaleza: 'Ceará (Fortaleza)',
  parana: 'Paraná', cuiaba: 'Mato Grosso (Cuiabá)', maceio: 'Alagoas (Maceió)', natal: 'Rio Grande do Norte (Natal)',
};

function norm(s) {
  return (s || '').normalize('NFD').replace(/\p{Mn}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** "SBT Nacional, SBT Nacional (1080p) [Not 24/7]" -> { nome: "SBT Nacional", qualidade: "1080p", parcial } */
function limparNome(raw) {
  const parcial = /not 24\/7/i.test(raw);
  const qualidade = (raw.match(/\((\d{3,4}[pi])\)/i) || [])[1] || '';
  let nome = raw.split(',').map((s) => s.trim()).filter(Boolean).pop() || raw;
  nome = nome.replace(/\[[^\]]*\]/g, '').replace(/\(\d{3,4}[pi]\)/gi, '').replace(/️/g, '')
    .replace(/[ⓎⒼ]/g, '').replace(/\s+HD$/i, '').replace(/\s+/g, ' ').trim();
  return { nome, qualidade, parcial };
}

function pago(nome) {
  const n = ` ${norm(nome)} `;
  return PAGOS.some((p) => n.includes(` ${p}`) || n.startsWith(` ${p}`));
}

/** Região escrita por extenso: "Interior SP" -> "Interior de São Paulo", "Parana" -> "Paraná". */
function regiao(resto) {
  const r = resto.replace(/^[-–:|]\s*/, '').trim();
  if (!r) return '';
  const n = norm(r);
  if (NOMES_ESTADOS[n]) return NOMES_ESTADOS[n];
  if (APELIDOS[n]) return APELIDOS[n];
  const m = n.match(/^interior (?:de |do )?(\w\w)$/);
  if (m && ESTADOS[m[1]]) return `Interior de ${ESTADOS[m[1]]}`;
  if (ESTADOS[n]) return ESTADOS[n];
  return r.split(' ').map((w) => (ESTADOS[norm(w)] && w.length === 2 ? ESTADOS[norm(w)] : w)).join(' ');
}

/** Nome do grupo + região. [network] = rede do iptv-org (afiliada com outro nome vira região da rede). */
function agrupar(nome, network) {
  const n = norm(nome);
  for (const [rede, prefixos] of REDES) {
    for (const p of prefixos) {
      if (n === p || n.startsWith(`${p} `) || (p.endsWith('!') && n.startsWith(p))) {
        const resto = nome.slice(p.length).trim();
        return { grupo: rede, regiao: regiao(resto) };
      }
    }
  }
  const rede = REDE_POR_NETWORK[norm(network)];
  if (rede) return { grupo: rede, regiao: nome };
  return { grupo: nome, regiao: '' };
}

async function get(url, ms = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA }, signal: ctrl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

async function iptvcat() {
  const rows = [];
  for (let page = 1; page <= 15; page++) {
    const url = page === 1 ? IPTVCAT : `${IPTVCAT}/${page}`;
    let html;
    try {
      html = await get(url);
    } catch (e) {
      console.warn('iptvcat:', e.message);
      break;
    }
    const re = /<tr class="border-solid belongs_to_(\d+)">([\s\S]*?)<\/tr>\s*<tr class="belongs_to_\1">([\s\S]*?)<\/table>/g;
    let m;
    let found = 0;
    while ((m = re.exec(html))) {
      found++;
      const nome = (m[2].match(/class="channel_name"[\s\S]*?title="([^"]*)">/) || [])[1];
      const estado = (m[2].match(/<div class="state (\w+)"/) || [])[1];
      const link = (m[3].match(/data-clipboard-text="([^"]+)"/) || [])[1];
      if (nome && link) rows.push({ raw: decode(nome), estado, link });
    }
    if (!found || !/rel="next"/.test(html)) break;
  }
  // "geo" = Geo-blocked: bloqueado FORA do Brasil (o checador do iptvcat não é daqui). Para quem está no Brasil
  // funciona — é onde estão as Records regionais e a Band. Só "offline" fica de fora.
  const online = rows.filter((r) => r.estado === 'online' || r.estado === 'geo');
  console.log(`iptvcat: ${rows.length} canais, ${online.length} no ar`);
  return online;
}

/**
 * Logos pela base pública do iptv-org (canais do Brasil). O iptvcat bloqueia o IP depois de ~30 pedidos seguidos,
 * então os links dele (mini-listas .m3u8) não são abertos aqui: o app abre só o do canal escolhido.
 */
async function logosIptvOrg() {
  try {
    const [channels, logos] = await Promise.all([
      get('https://iptv-org.github.io/api/channels.json', 60000).then(JSON.parse),
      get('https://iptv-org.github.io/api/logos.json', 60000).then(JSON.parse),
    ]);
    const logoById = new Map();
    for (const l of logos) if (l.in_use !== false && !l.feed && !logoById.has(l.channel)) logoById.set(l.channel, l.url);
    const byName = new Map();
    const infoPorNome = new Map();
    const infoPorId = new Map();
    for (const c of channels) {
      infoPorId.set(c.id, { categorias: c.categories || [], network: c.network || '' });
      if (c.country !== 'BR') continue;
      for (const n of [c.name, ...(c.alt_names || [])]) {
        const k = norm(n).replace(/[^a-z0-9]+/g, '');
        if (!k) continue;
        if (logoById.has(c.id) && !byName.has(k)) byName.set(k, logoById.get(c.id));
        if (!infoPorNome.has(k)) infoPorNome.set(k, infoPorId.get(c.id));
      }
    }
    console.log(`iptv-org: ${byName.size} nomes com logo`);
    return { byName, infoPorNome, infoPorId };
  } catch (e) {
    console.warn('iptv-org:', e.message);
    return { byName: new Map(), infoPorNome: new Map(), infoPorId: new Map() };
  }
}

/** Lista do Brasil do iptv-org. Sinais que exigem cabeçalhos (referer/user-agent) ficam de fora: o player não os manda. */
async function iptvOrg() {
  try {
    const txt = await get(IPTV_ORG, 60000);
    const out = [];
    const lines = txt.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXTINF')) continue;
      let j = i + 1;
      let precisaCabecalho = false;
      while (j < lines.length && lines[j].startsWith('#')) { if (/^#EXTVLCOPT|^#KODIPROP/.test(lines[j])) precisaCabecalho = true; j++; }
      const url = (lines[j] || '').trim();
      if (!/^https?:/.test(url) || precisaCabecalho || /youtube\.com|youtu\.be/.test(url)) continue;
      const raw = lines[i].slice(lines[i].lastIndexOf(',') + 1).trim();
      const logo = (lines[i].match(/tvg-logo="([^"]*)"/) || [])[1] || '';
      const id = ((lines[i].match(/tvg-id="([^"]*)"/) || [])[1] || '').split('@')[0];
      const grupos = ((lines[i].match(/group-title="([^"]*)"/) || [])[1] || '').split(';');
      out.push({ raw, url, logo, id, categorias: grupos, fonte: 'iptv-org' });
    }
    console.log(`iptv-org: ${out.length} sinais`);
    return out;
  } catch (e) {
    console.warn('iptv-org lista:', e.message);
    return [];
  }
}

async function freeTv() {
  try {
    const txt = await get(FREE_TV);
    const out = [];
    const lines = txt.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXTINF')) continue;
      const url = (lines[i + 1] || '').trim();
      if (!/^https?:/.test(url) || /youtube\.com|youtu\.be/.test(url)) continue; // YouTube não toca no player
      const raw = lines[i].slice(lines[i].lastIndexOf(',') + 1).trim();
      const logo = (lines[i].match(/tvg-logo="([^"]*)"/) || [])[1] || '';
      out.push({ raw, url, logo, fonte: 'Free-TV' });
    }
    console.log(`Free-TV: ${out.length} canais`);
    return out;
  } catch (e) {
    console.warn('Free-TV:', e.message);
    return [];
  }
}

const free = await freeTv();
// Links do iptvcat (mini-listas) abertos devagar, com memória entre execuções (addon/data fica no cache do Actions).
// O iptvcat bloqueia o IP com muitos pedidos seguidos: 1 pedido a cada 2,5 s, no máximo 70 por execução, e para ao
// primeiro sinal de bloqueio (3 falhas seguidas). O que não deu para abrir vai como mini-lista e o app abre na hora.
const CACHE = 'data/canais-iptvcat.json';
const memoria = JSON.parse(await readFile(CACHE, 'utf8').catch(() => '{}'));
const listaCat = await iptvcat();
const DIA = 24 * 3600 * 1000;
const fila = listaCat.filter((r) => !memoria[r.link] || Date.now() - memoria[r.link].em > DIA)
  .sort((a, b) => (memoria[a.link]?.em || 0) - (memoria[b.link]?.em || 0)).slice(0, process.env.IPTVCAT_SEM_ABRIR ? 0 : 70);
let falhas = 0;
let abertos = 0;
for (const r of fila) {
  if (falhas >= 3) { console.warn('iptvcat: parece bloqueado, para por aqui'); break; }
  try {
    const txt = await get(r.link, 12000);
    const url = txt.split(/\r?\n/).map((l) => l.trim()).find((l) => /^https?:/.test(l));
    if (url) {
      memoria[r.link] = { url: url.replace(/[?&]checkedby:iptvcat\.net$/, ''), logo: (txt.match(/tvg-logo="([^"]*)"/) || [])[1] || '', em: Date.now() };
      abertos++;
    }
    falhas = 0;
  } catch {
    falhas++;
  }
  await new Promise((ok) => setTimeout(ok, 2500));
}
console.log(`iptvcat: ${abertos} links abertos agora, ${listaCat.filter((r) => memoria[r.link]).length}/${listaCat.length} com endereço direto`);
await mkdir('data', { recursive: true });
await writeFile(CACHE, JSON.stringify(memoria));
const cat = listaCat.map((r) => memoria[r.link]
  ? { ...r, url: memoria[r.link].url, logo: memoria[r.link].logo, fonte: 'iptvcat', lista: false }
  : { ...r, url: r.link, logo: '', fonte: 'iptvcat', lista: true });
const org = await iptvOrg();
const base = await logosIptvOrg();
const chave = (nome) => norm(nome).replace(/[^a-z0-9]+/g, '');
const logoDe = (nome) => base.byName.get(chave(nome)) || '';
const infoDe = (c, nome) => (c.id && base.infoPorId.get(c.id)) || base.infoPorNome.get(chave(nome)) || null;

/** SVG do Wikimedia não abre na TV: usa a miniatura PNG que o próprio Wikimedia gera. */
function pngWiki(u) {
  const m = (u || '').match(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/([^/]+)\/(\w)\/(\w\w)\/([^/]+\.svg)$/i);
  return m ? `https://upload.wikimedia.org/wikipedia/${m[1]}/thumb/${m[2]}/${m[3]}/${m[4]}/330px-${m[4]}.png` : (u || '');
}

const grupos = new Map();
for (const c of [...free, ...cat, ...org]) {
  const { nome, qualidade, parcial } = limparNome(c.raw);
  if (!nome || pago(nome)) continue;
  const info = infoDe(c, nome);
  const { grupo, regiao: reg } = agrupar(nome, info?.network);
  const key = norm(grupo);
  if (!grupos.has(key)) grupos.set(key, { nome: grupo, logo: '', categoria: '', variantes: [] });
  const g = grupos.get(key);
  if (!g.categoria || g.categoria === 'Variedades') {
    g.categoria = TV_ABERTA.has(grupo) ? 'TV aberta' : categoria(c.categorias?.length ? c.categorias : info?.categorias);
  }
  const logo = pngWiki(c.logo || logoDe(nome) || logoDe(grupo));
  if (!g.logo && logo) g.logo = logo;
  if (g.variantes.some((v) => v.url === c.url || v.url.split('?')[0] === c.url.split('?')[0])) continue;
  // lista: true = o endereço é uma mini-lista do iptvcat; o app abre e toca o link que estiver dentro.
  g.variantes.push({ regiao: reg, url: c.url, qualidade, parcial, fonte: c.fonte, lista: !!c.lista });
}

// Mesma região repetida = "Opção 2", "Opção 3"; sem região = "Nacional" (quando há outras regiões) ou vazio.
const qNum = (q) => parseInt(q, 10) || 0;
for (const g of grupos.values()) {
  g.variantes.sort((a, b) => (a.regiao ? 1 : 0) - (b.regiao ? 1 : 0) || a.regiao.localeCompare(b.regiao, 'pt') ||
    (a.fonte === 'Free-TV' ? -1 : 0) - (b.fonte === 'Free-TV' ? -1 : 0) || qNum(b.qualidade) - qNum(a.qualidade));
  const temRegioes = g.variantes.some((v) => v.regiao);
  const vistos = {};
  for (const v of g.variantes) {
    const base = v.regiao || (temRegioes ? 'Nacional' : 'Sinal principal');
    vistos[base] = (vistos[base] || 0) + 1;
    v.nome = vistos[base] > 1 ? `${base} · opção ${vistos[base]}` : base;
  }
}

// Canal fora de uma rede conhecida e sem categoria do iptv-org também cai em "Variedades".
for (const g of grupos.values()) if (!g.categoria) g.categoria = 'Variedades';
const ordemRedes = REDES.map(([n]) => norm(n));
const canais = [...grupos.values()].sort((a, b) => {
  const ia = ordemRedes.indexOf(norm(a.nome));
  const ib = ordemRedes.indexOf(norm(b.nome));
  if (ia !== ib) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  return a.nome.localeCompare(b.nome, 'pt');
});

await mkdir(path.join(OUT, 'canais'), { recursive: true });
await writeFile(path.join(OUT, 'canais', 'brasil.json'), JSON.stringify({ atualizado: new Date().toISOString(),
  categorias: ORDEM_CATEGORIAS.filter((c) => canais.some((g) => g.categoria === c)), canais }));
console.log(`canais/brasil.json: ${canais.length} canais, ${canais.reduce((s, c) => s + c.variantes.length, 0)} sinais`);
