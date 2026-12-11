// Programação (EPG) dos canais para a aba "TV" do app da Fire TV: "Agora: ... · A seguir: ...".
// Fontes públicas em XMLTV: epgshare01 (Brasil), epg.pw (Brasil) e i.mjh.nz (Pluto TV Brasil, pelo id do canal).
// Só a grade (nome do programa, horário, resumo); nenhum link de vídeo sai daqui.
// O app compara os nomes no próprio aparelho, então a programação vale também para os canais das listas pessoais.
// Saída: <dist>/canais/epg.json
import { mkdir, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';

const OUT = process.argv[2] || '../dist';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
const FONTES = [
  { url: 'https://epgshare01.online/epgshare01/epg_ripper_BR1.xml.gz' },
  { url: 'https://epg.pw/xmltv/epg_BR.xml.gz' },
];
const PLUTO = 'https://i.mjh.nz/PlutoTV/br.xml.gz';

// Janela guardada: 1 h para trás até 30 h para frente (o Actions roda a cada 3 h; o app aguenta um dia sem atualizar).
const AGORA = Date.now();
const DE = AGORA - 60 * 60_000;
const ATE = AGORA + 30 * 60 * 60_000;
// Resumo só dos programas das próximas 8 h (deixa o arquivo leve para a Fire Stick).
const RESUMO_ATE = AGORA + 8 * 60 * 60_000;

const ADULTO = /\b(sex|sexy|sextreme|adult|xxx|playboy|venus|private|penthouse|brazzers|erotic|erotico|hot tv|hustler|redlight|dorcel)\b/i;

async function baixar(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  return (url.endsWith('.gz') || (buf[0] === 0x1f && buf[1] === 0x8b) ? gunzipSync(buf) : buf).toString('utf8');
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function texto(s) {
  return (s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#'
      ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      : ENT[e] ?? m)
    .replace(/\s+/g, ' ').trim();
}

// "20261210203000 -0300" -> epoch em ms.
function hora(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(s || '');
  if (!m) return NaN;
  const [, y, mo, d, h, mi, se = '00', tz = '+0000'] = m;
  const off = (tz[0] === '-' ? -1 : 1) * (parseInt(tz.slice(1, 3)) * 60 + parseInt(tz.slice(3)));
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +se) - off * 60_000;
}

function lerXmltv(xml) {
  const canais = new Map(); // id -> { nomes: [], progs: [] }
  for (const m of xml.matchAll(/<channel\s+id="([^"]*)"[^>]*>([\s\S]*?)<\/channel>/g)) {
    const nomes = [...m[2].matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)].map((x) => texto(x[1])).filter(Boolean);
    canais.set(texto(m[1]), { nomes, progs: [] });
  }
  for (const m of xml.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g)) {
    const at = m[1];
    const id = texto(/channel="([^"]*)"/.exec(at)?.[1]);
    const ini = hora(/start="([^"]*)"/.exec(at)?.[1]);
    const fim = hora(/stop="([^"]*)"/.exec(at)?.[1]);
    if (!canais.has(id) || !(fim > ini)) continue;
    const titulo = texto(/<title[^>]*>([\s\S]*?)<\/title>/.exec(m[2])?.[1]);
    if (!titulo) continue;
    const desc = texto(/<desc[^>]*>([\s\S]*?)<\/desc>/.exec(m[2])?.[1]);
    canais.get(id).progs.push({ ini, fim, titulo, desc });
  }
  for (const c of canais.values()) c.progs.sort((a, b) => a.ini - b.ini);
  return canais;
}

// Corta na janela e passa para o formato compacto [início em min, duração em min, título, resumo].
function compactar(progs, desvio = 0) {
  return progs.map((p) => ({ ...p, ini: p.ini - desvio, fim: p.fim - desvio }))
    .filter((p) => p.fim > DE && p.ini < ATE)
    .map((p) => {
      let desc = p.ini < RESUMO_ATE ? p.desc : '';
      if (desc.length > 160) desc = desc.slice(0, 157).replace(/\s+\S*$/, '') + '…';
      return [Math.round(p.ini / 60_000), Math.round((p.fim - p.ini) / 60_000), p.titulo, desc];
    });
}

/**
 * Fonte com o relógio errado: o epg.pw marca tudo 8 h adiantado como se fosse UTC. Mede a diferença contra a fonte de
 * referência nos canais que as duas têm (mesmo programa, horário mais próximo) e devolve o desvio mais comum.
 */
function medirDesvio(ref, outra) {
  const votos = new Map();
  for (const [k, c] of outra) {
    const r = ref.get(k);
    if (!r) continue;
    for (const p of c.progs) {
      let melhor = null;
      for (const q of r.progs) {
        if (q.titulo !== p.titulo) continue;
        const d = p.ini - q.ini;
        if (Math.abs(d) <= 14 * 3600_000 && (melhor === null || Math.abs(d) < Math.abs(melhor))) melhor = d;
      }
      if (melhor === null) continue;
      const passo = Math.round(melhor / 1800_000) * 1800_000; // de meia em meia hora
      votos.set(passo, (votos.get(passo) || 0) + 1);
    }
  }
  const [[desvio, n] = [0, 0], [, segundo] = [0, 0]] = [...votos].sort((a, b) => b[1] - a[1]);
  // Vale só com folga: o desvio mais votado precisa ter o dobro de votos do segundo (programas repetidos atrapalham).
  return n >= 10 && n >= 2 * segundo ? desvio : 0;
}

// "São Paulo/SP  Record News" -> "Record News"; tira marcas soltas como ³ e ◊.
function limparNome(n) {
  return n.replace(/^[^/]{2,40}\/[A-Z]{2}\s+/, '').replace(/[³²¹◊•▪■]/g, ' ').replace(/\s+/g, ' ').trim();
}
function chave(n) {
  return limparNome(n).normalize('NFD').replace(/\p{Mn}+/gu, '').toLowerCase()
    .replace(/\b(hd|fhd|sd|4k|uhd|h265|hevc)\b/g, ' ').replace(/[^a-z0-9+&]+/g, ' ').trim();
}

// Canais de cada fonte, já pela chave do nome (sem adultos e sem canal vazio).
function porNome(canais) {
  const out = new Map();
  for (const c of canais.values()) {
    const nomes = [...new Set(c.nomes.map(limparNome).filter(Boolean))];
    if (!c.progs.length || !nomes.length || nomes.some((n) => ADULTO.test(n))) continue;
    const k = chave(nomes[0]);
    if (!k) continue;
    const atual = out.get(k);
    if (!atual || c.progs.length > atual.progs.length) out.set(k, { nomes: [...new Set([...(atual?.nomes || []), ...nomes])], progs: c.progs });
    else atual.nomes.push(...nomes.filter((n) => !atual.nomes.includes(n)));
  }
  return out;
}

const fontes = [];
for (const f of FONTES) {
  try {
    fontes.push({ url: f.url, canais: porNome(lerXmltv(await baixar(f.url))) });
  } catch (e) {
    console.warn(`EPG falhou: ${f.url}: ${e.message}`);
  }
}

const porChave = new Map(); // chave do nome -> { n: Set, p: [] } (fica a fonte com mais programas na janela)
for (const f of fontes) {
  const desvio = f === fontes[0] ? 0 : medirDesvio(fontes[0].canais, f.canais);
  let usados = 0;
  for (const [k, c] of f.canais) {
    const p = compactar(c.progs, desvio);
    if (!p.length) continue;
    const atual = porChave.get(k);
    if (!atual || p.length > atual.p.length) {
      porChave.set(k, { n: new Set([...(atual?.n || []), ...c.nomes]), p });
      usados++;
    } else c.nomes.forEach((n) => atual.n.add(n));
  }
  console.log(`EPG ${f.url}: ${f.canais.size} canais, ${usados} usados, relógio ${desvio ? `corrigido em ${-desvio / 3600_000} h` : 'certo'}`);
}

const pluto = {};
try {
  const canais = lerXmltv(await baixar(PLUTO));
  for (const [id, c] of canais) {
    const p = compactar(c.progs);
    if (p.length) pluto[id] = p;
  }
  console.log(`EPG Pluto: ${Object.keys(pluto).length} canais`);
} catch (e) {
  console.warn(`EPG Pluto falhou: ${e.message}`);
}

const canais = [...porChave.values()].map((c) => ({ n: [...c.n], p: c.p }));
await mkdir(path.join(OUT, 'canais'), { recursive: true });
if (!canais.length && !Object.keys(pluto).length) {
  // O Pages é montado do zero a cada execução: sem fonte nenhuma, publica de novo a cópia anterior.
  const antigo = await baixar('https://pabloruancoder.github.io/stremio-streaming-modes/canais/epg.json').catch(() => null);
  if (antigo) await writeFile(path.join(OUT, 'canais', 'epg.json'), antigo);
  console.warn(`EPG: nenhuma fonte respondeu; ${antigo ? 'mantida a cópia anterior' : 'sem arquivo'}.`);
  process.exit(0);
}
// p = [início em minutos desde 1970 (UTC), duração em minutos, título, resumo]
const json = JSON.stringify({ atualizado: new Date(AGORA).toISOString(), canais, pluto });
await writeFile(path.join(OUT, 'canais', 'epg.json'), json);
console.log(`EPG: ${canais.length} canais + ${Object.keys(pluto).length} da Pluto, ${(json.length / 1024).toFixed(0)} KB`);
