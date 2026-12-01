// /api/ranking: lista o resumo de todas as contas para o ranking (só para quem está logado).
import { createHash } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { json, usuarioDaRequisicao } from '../lib/contas';

/** Usuário ou nome que é e-mail não vai para os outros alunos. */
const mascarar = (s: string) => (s.includes('@') ? `${s.split('@')[0].slice(0, 3)}***${createHash('sha256').update(s).digest('hex').slice(0, 4)}` : s);

const diaBR = (t: number) => new Date(t - 3 * 3600_000).toISOString().slice(0, 10);

export default async (req: Request) => {
  const eu = await usuarioDaRequisicao(req);
  if (!eu) return json({ erro: 'Sessão expirada. Entre de novo.' }, 401);
  const store = getStore({ name: 'ranking', consistency: 'strong' });
  const { blobs } = await store.list();
  const hoje = diaBR(Date.now());
  const linhas = await Promise.all(
    blobs.map(async ({ key }) => {
      const r = (await store.get(key, { type: 'json' })) as Record<string, number | string> | null;
      if (!r) return null;
      // Quem não estudou hoje aparece com zero no ranking do dia.
      const outroDia = r.dia !== hoje;
      return {
        usuario: mascarar(key),
        eu: key === eu,
        nome: mascarar(String(r.nome)),
        total: Number(r.total),
        acertos: Number(r.acertos),
        hoje: outroDia ? 0 : Number(r.hoje),
        acertosHoje: outroDia ? 0 : Number(r.acertosHoje),
        provas: Number(r.provas),
        provasHoje: outroDia ? 0 : Number(r.provasHoje),
        avulsas: Number(r.avulsas ?? r.total),
        acertosAvulsas: Number(r.acertosAvulsas ?? r.acertos),
        provasEstilo: Number(r.provasEstilo ?? 0),
        melhorNota: Number(r.melhorNota ?? 0),
        semana: Number(r.semana ?? 0),
        notaSemana: Number(r.notaSemana ?? 0),
        ultimaNota: Number(r.ultimaNota ?? 0),
        concurso: String(r.concurso ?? ''),
        uf: String(r.uf ?? ''),
        semanaQ: Number(r.semanaQ ?? 0),
        semanaA: Number(r.semanaA ?? 0),
      };
    })
  );
  return json(linhas.filter(Boolean));
};

export const config = { path: '/api/ranking' };
