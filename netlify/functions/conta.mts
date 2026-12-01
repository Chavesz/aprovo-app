// /api/conta: criar conta, entrar e sair.
import { getStore } from '@netlify/blobs';
import { criarConta, entrar, json, sair } from '../lib/contas';
import { registrarEmail } from '../lib/cakto';
import { registrarConvite } from '../lib/convites';
import { boasVindas, emails, emailValido, enviarEmail } from '../lib/email';

/** Limite de contas novas por IP por hora (contra contas falsas no ranking e nos convites). */
const CONTAS_POR_HORA = 5;
async function podeCriar(req: Request) {
  const ip = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  if (!ip) return true;
  const st = getStore({ name: 'limite-contas', consistency: 'strong' });
  const chave = `${ip.replace(/[^\w.:-]/g, '_')}-${Math.floor(Date.now() / 3600_000)}`;
  const n = Number(await st.get(chave)) || 0;
  if (n >= CONTAS_POR_HORA) return false;
  await st.set(chave, String(n + 1));
  return true;
}

export default async (req: Request) => {
  if (req.method !== 'POST') return json({ erro: 'Use POST.' }, 405);
  let corpo: { acao?: string; usuario?: string; nome?: string; senha?: string; token?: string; email?: string; convite?: string };
  try {
    corpo = await req.json();
  } catch {
    return json({ erro: 'Pedido inválido.' }, 400);
  }
  try {
    if (corpo.acao === 'criar') {
      if (!(await podeCriar(req))) return json({ erro: 'Muitas contas criadas daqui. Tente de novo em uma hora.' }, 429);
      const c = await criarConta(corpo.usuario ?? '', corpo.nome ?? '', corpo.senha ?? '');
      // E-mail é opcional; serve para boas-vindas e lembrete de revisão (enviados só quando o e-mail estiver ligado).
      const email = (corpo.email ?? '').trim().toLowerCase();
      if (email && emailValido(email)) {
        await emails().setJSON(c.usuario, { email, optin: true, criadoEm: Date.now() });
        await registrarEmail(c.usuario, email);
        await enviarEmail(email, 'Bem-vindo ao Aprovô: seu plano começa hoje', boasVindas(c.usuario, c.nome)).catch(() => false);
      }
      if (corpo.convite) await registrarConvite(corpo.convite, c.usuario).catch(() => undefined);
      return json(c);
    }
    if (corpo.acao === 'entrar') return json(await entrar(corpo.usuario ?? '', corpo.senha ?? ''));
    if (corpo.acao === 'sair' && corpo.token) {
      await sair(corpo.token);
      return json({ ok: true });
    }
    return json({ erro: 'Ação desconhecida.' }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }
};

export const config = { path: '/api/conta' };
