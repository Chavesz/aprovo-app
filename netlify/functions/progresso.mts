// /api/progresso: guarda e devolve o progresso (histórico, marcadas, editais...) de cada conta.
import { getStore } from '@netlify/blobs';
import { json, usuarioDaRequisicao } from '../lib/contas';
import { espelharProgresso } from '../lib/supa';

const LIMITE = 4_000_000; // ~4 MB por conta
const LIMITE_DIA = 600; // respostas por dia que contam no ranking

interface Resp {
  id: string;
  certa: boolean;
  em: number;
  simulado?: boolean;
}

interface Prova {
  em: number;
  semana?: number;
  estilo: boolean;
  nota: number;
}

/** Data (AAAA-MM-DD) no horário de Brasília. */
const diaBR = (t: number) => new Date(t - 3 * 3600_000).toISOString().slice(0, 10);

const semanaAtual = () => Math.floor((Date.now() - 3 * 3600_000 + 3 * 86400_000) / (7 * 86400_000));

/** Guarda o resumo usado no ranking: totais, o dia de hoje e as provas completas (simulados com 30+ questões). */
async function atualizarRanking(usuario: string, historico: Resp[], feitas: Prova[], perfil?: { cargo?: string; concurso?: string; uf?: string } | null) {
  if (!Array.isArray(historico)) return;
  // Anti-fraude: o histórico vem do aparelho; descarta datas no futuro e repetições, e limita respostas por dia.
  const agora = Date.now() + 5 * 60_000;
  const vistos = new Set<string>();
  const porDia = new Map<string, number>();
  historico = historico.filter((h) => {
    if (!h || typeof h.id !== 'string' || typeof h.em !== 'number' || h.em > agora || h.em < 1_600_000_000_000) return false;
    const k = `${h.id}|${h.em}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    const d = diaBR(h.em), n = (porDia.get(d) ?? 0) + 1;
    porDia.set(d, n);
    return n <= LIMITE_DIA;
  });
  if (!Array.isArray(feitas)) feitas = [];
  const conta = (await getStore({ name: 'usuarios', consistency: 'strong' }).get(usuario, { type: 'json' })) as {
    nome?: string;
  } | null;
  const hoje = diaBR(Date.now());
  const deHoje = historico.filter((h) => diaBR(h.em) === hoje);
  const sessoes = new Map<number, Resp[]>();
  historico.filter((h) => h.simulado).forEach((h) => sessoes.set(h.em, [...(sessoes.get(h.em) ?? []), h]));
  const antigas = Array.from(sessoes.values()).filter((s) => s.length >= 30);
  // Provas entregues desde que o app passou a guardar o resultado; antes disso, conta pelos simulados de 30+ questões.
  const provas = feitas.length ? feitas.map((p) => [{ em: p.em }]) : antigas;
  const estilo = feitas.filter((p) => p.estilo);
  await getStore({ name: 'ranking', consistency: 'strong' }).setJSON(usuario, {
    nome: conta?.nome ?? usuario,
    total: historico.length,
    acertos: historico.filter((h) => h.certa).length,
    dia: hoje,
    hoje: deHoje.length,
    acertosHoje: deHoje.filter((h) => h.certa).length,
    provas: provas.length,
    provasHoje: provas.filter((s) => diaBR(s[0].em) === hoje).length,
    avulsas: historico.filter((h) => !h.simulado).length,
    acertosAvulsas: historico.filter((h) => !h.simulado && h.certa).length,
    provasEstilo: estilo.length,
    melhorNota: Math.max(0, ...estilo.map((p) => p.nota)),
    ultimaNota: estilo.length ? estilo[estilo.length - 1].nota : 0,
    // Simulado da semana: melhor nota na semana atual (mesma prova para todos).
    semana: semanaAtual(),
    notaSemana: Math.max(0, ...feitas.filter((p) => p.semana === semanaAtual()).map((p) => p.nota)),
    // Ranking geral por recorte: concurso (cargo do perfil) e estado; e questões dos últimos 7 dias.
    concurso: String(perfil?.cargo || perfil?.concurso || '').slice(0, 80),
    uf: String(perfil?.uf ?? '').slice(0, 2),
    semanaQ: historico.filter((h) => h.em > Date.now() - 7 * 86400_000).length,
    semanaA: historico.filter((h) => h.em > Date.now() - 7 * 86400_000 && h.certa).length,
    atualizadoEm: Date.now(),
  });
}

export default async (req: Request, context: { waitUntil?: (p: Promise<unknown>) => void }) => {
  const usuario = await usuarioDaRequisicao(req);
  if (!usuario) return json({ erro: 'Sessão expirada. Entre de novo.' }, 401);
  const store = getStore({ name: 'progresso', consistency: 'strong' });

  if (req.method === 'GET') {
    return json((await store.get(usuario, { type: 'json' })) ?? {});
  }
  if (req.method === 'PUT') {
    const texto = await req.text();
    if (texto.length > LIMITE) return json({ erro: 'Progresso grande demais.' }, 413);
    try {
      JSON.parse(texto);
    } catch {
      return json({ erro: 'Pedido inválido.' }, 400);
    }
    await store.set(usuario, texto);
    const dados = JSON.parse(texto);
    await atualizarRanking(usuario, dados['cq:historico'] ?? [], dados['cq:provas'] ?? [], dados['cq:mentor']);
    // Espelha no Supabase depois de responder (o Blobs já guardou; se o Supabase falhar, nada se perde).
    const conta = (await getStore({ name: 'usuarios', consistency: 'strong' }).get(usuario, { type: 'json' })) as { nome?: string } | null;
    const espelho = espelharProgresso(usuario, conta?.nome ?? '', dados);
    if (context?.waitUntil) context.waitUntil(espelho);
    else await espelho;
    return json({ ok: true, salvoEm: Date.now() });
  }
  return json({ erro: 'Método não permitido.' }, 405);
};

export const config = { path: '/api/progresso' };
