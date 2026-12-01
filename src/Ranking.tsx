import { useEffect, useState } from 'react';
import type { Conta } from './nuvem';

interface Linha {
  usuario: string;
  eu: boolean;
  nome: string;
  total: number;
  acertos: number;
  hoje: number;
  acertosHoje: number;
  provas: number;
  provasHoje: number;
  avulsas?: number;
  acertosAvulsas?: number;
  provasEstilo?: number;
  melhorNota?: number;
  semana?: number;
  notaSemana?: number;
  ultimaNota?: number;
  concurso?: string;
  uf?: string;
  semanaQ?: number;
  semanaA?: number;
}

interface Criterio {
  id: string;
  rotulo: string;
  explica: string;
  unidade: string;
  /** Valor que ordena o ranking; negativo = fica fora. */
  valor: (l: Linha) => number;
  /** Número grande mostrado na linha. */
  destaque: (l: Linha) => string;
  detalhe: (l: Linha) => string;
}

const taxa = (a: number, t: number) => (t ? Math.round((a / t) * 100) : 0);

const CRITERIOS: Criterio[] = [
  {
    id: 'semana7',
    rotulo: 'Últimos 7 dias',
    explica: 'Acertos nos últimos 7 dias. Zera aos poucos: quem estuda toda semana fica no topo.',
    unidade: 'acertos',
    valor: (l) => (l.semanaQ ? l.semanaA ?? 0 : -1),
    destaque: (l) => String(l.semanaA ?? 0),
    detalhe: (l) => `${l.semanaQ ?? 0} respondidas na semana · ${taxa(l.semanaA ?? 0, l.semanaQ ?? 0)}%`,
  },
  {
    id: 'geral',
    rotulo: 'Geral',
    explica: 'Total de acertos desde o começo, somando questões avulsas e provas.',
    unidade: 'acertos',
    valor: (l) => l.acertos,
    destaque: (l) => String(l.acertos),
    detalhe: (l) => `${l.total} respondidas · ${taxa(l.acertos, l.total)}% de acerto`,
  },
  {
    id: 'prova',
    rotulo: 'Prova EDUCA PB',
    explica: 'Maior nota na prova no estilo da banca: 40 questões, nota de 0 a 100.',
    unidade: 'pontos',
    valor: (l) => (l.melhorNota ? l.melhorNota : -1),
    destaque: (l) => String(l.melhorNota ?? 0),
    detalhe: (l) => `${l.provasEstilo ?? 0} ${l.provasEstilo === 1 ? 'prova feita' : 'provas feitas'} · última ${l.ultimaNota ?? 0}`,
  },
  {
    id: 'semana',
    rotulo: 'Simulado da semana',
    explica: 'Melhor nota no simulado da semana: as mesmas 40 questões para todos. Zera no domingo.',
    unidade: 'pontos',
    valor: (l) => (l.notaSemana && l.semana === Math.floor((Date.now() - 3 * 3600_000 + 3 * 86400_000) / (7 * 86400_000)) ? l.notaSemana : -1),
    destaque: (l) => String(l.notaSemana ?? 0),
    detalhe: () => 'mesma prova para todos',
  },
  {
    id: 'hoje',
    rotulo: 'Hoje',
    explica: 'Quem mais respondeu questões hoje. Zera à meia-noite.',
    unidade: 'questões',
    valor: (l) => (l.hoje ? l.hoje : -1),
    destaque: (l) => String(l.hoje),
    detalhe: (l) => `${l.acertosHoje} certas · ${taxa(l.acertosHoje, l.hoje)}%`,
  },
  {
    id: 'avulsas',
    rotulo: 'Questões avulsas',
    explica: 'Questões respondidas no treino, fora dos simulados.',
    unidade: 'questões',
    valor: (l) => l.avulsas ?? l.total,
    destaque: (l) => String(l.avulsas ?? l.total),
    detalhe: (l) => `${l.acertosAvulsas ?? l.acertos} certas · ${taxa(l.acertosAvulsas ?? l.acertos, l.avulsas ?? l.total)}%`,
  },
  {
    id: 'taxa',
    rotulo: '% de acerto',
    explica: 'Aproveitamento geral. Entra quem já respondeu pelo menos 20 questões.',
    unidade: 'de acerto',
    valor: (l) => (l.total >= 20 ? l.acertos / l.total : -1),
    destaque: (l) => `${taxa(l.acertos, l.total)}%`,
    detalhe: (l) => `${l.acertos} de ${l.total}`,
  },
  {
    id: 'provas',
    rotulo: 'Simulados',
    explica: 'Quantos simulados e provas cada um entregou.',
    unidade: 'entregues',
    valor: (l) => (l.provas ? l.provas : -1),
    destaque: (l) => String(l.provas),
    detalhe: (l) => `${l.provasHoje} hoje`,
  },
];

const MEDALHA = ['🥇', '🥈', '🥉'];
const inicial = (nome: string) => nome.trim().charAt(0).toUpperCase() || '?';

export default function Ranking({ conta }: { conta: Conta }) {
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [erro, setErro] = useState(false);
  const [criterio, setCriterio] = useState('semana7');
  // Recorte do ranking geral: todo mundo, quem estuda para o mesmo cargo ou quem é do mesmo estado.
  const perfil = (() => { try { return JSON.parse(localStorage.getItem('cq:mentor') ?? 'null') as { cargo?: string; concurso?: string; uf?: string } | null; } catch { return null; } })();
  const meuConcurso = (perfil?.cargo || perfil?.concurso || '').trim();
  // 'brasil', 'uf', 'concurso' (o meu) ou 'c:<nome>' para ver o ranking de outro concurso.
  const [recorte, setRecorte] = useState<string>('brasil');

  useEffect(() => {
    // Espera o envio do progresso mais recente antes de buscar.
    const t = setTimeout(() => {
      fetch('/api/ranking', { headers: { authorization: `Bearer ${conta.token}` } })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then(setLinhas)
        .catch(() => setErro(true));
    }, 1800);
    return () => clearTimeout(t);
  }, [conta]);

  const c = CRITERIOS.find((x) => x.id === criterio)!;
  const norm = (x = '') => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const todos = (linhas ?? []).filter((l) =>
    recorte === 'concurso' ? l.eu || (!!meuConcurso && norm(l.concurso) === norm(meuConcurso)) : recorte === 'uf' ? l.eu || (!!perfil?.uf && l.uf === perfil.uf) : recorte.startsWith('c:') ? norm(l.concurso) === norm(recorte.slice(2)) : true
  );
  // Concursos com pelo menos 2 alunos, para o ranking por curso/concurso.
  const concursos = (() => {
    const m = new Map<string, { nome: string; n: number }>();
    (linhas ?? []).forEach((l) => { const k = norm(l.concurso); if (!k) return; const x = m.get(k) ?? { nome: l.concurso!.trim(), n: 0 }; x.n++; m.set(k, x); });
    return [...m.values()].filter((x) => x.n >= 2 && norm(x.nome) !== norm(meuConcurso)).sort((a, b) => b.n - a.n).slice(0, 30);
  })();
  const ordenadas = todos.filter((l) => c.valor(l) >= 0).sort((a, b) => c.valor(b) - c.valor(a));
  const fora = todos.filter((l) => c.valor(l) < 0);
  const minhaPos = ordenadas.findIndex((l) => l.eu);

  const [convite, setConvite] = useState<{ amigos: number; premios: number; faltam: number } | null>(null);
  useEffect(() => { fetch('/api/convites', { headers: { authorization: `Bearer ${conta.token}` } }).then((r) => (r.ok ? r.json() : null)).then(setConvite).catch(() => undefined); }, [conta]);
  const compartilhar = () => {
    const texto = 'Bora estudar pro concurso comigo no Aprovô? O mentor com IA monta seu plano e tem ranking e batalha entre a galera:';
    const url = `${location.origin}/?convite=${encodeURIComponent(conta.usuario)}`;
    if (navigator.share) navigator.share({ title: 'Aprovô', text: texto, url }).catch(() => undefined);
    else window.open(`https://wa.me/?text=${encodeURIComponent(`${texto} ${url}`)}`, '_blank');
  };

  const sozinho = ordenadas.length === 1 && !!ordenadas[0].eu;

  return (
    <section className="coluna estreita ranking">
      <p className="sobretitulo">Ranking da galera</p>
      <h1 className="titulo">
        {sozinho ? (
          'Só você por aqui, por enquanto'
        ) : minhaPos >= 0 ? (
          <>
            Você está em {minhaPos + 1}º <span className="titulo-sub">de {ordenadas.length} · {c.rotulo}{ordenadas.length >= 5 ? ` · top ${Math.max(1, Math.ceil(((minhaPos + 1) / ordenadas.length) * 100))}%` : ''}</span>
          </>
        ) : (
          'Quem está na frente?'
        )}
      </h1>

      {(() => {
        // Melhor do dia: quem mais acertou hoje (no recorte escolhido).
        const top = [...todos].filter((l) => l.acertosHoje > 0).sort((a, b) => b.acertosHoje - a.acertosHoje)[0];
        if (!top) return <p className="melhor-dia vazio">🏅 Ninguém pontuou hoje ainda. O primeiro acerto do dia já te coloca em destaque.</p>;
        return (
          <p className="melhor-dia">
            <span className="melhor-dia-medalha" aria-hidden>🏅</span>
            <span><small>Melhor do dia</small><strong>{top.eu ? 'Você!' : top.nome}</strong> {top.acertosHoje} acertos em {top.hoje} questões hoje</span>
          </p>
        );
      })()}
      {(() => {
        // Liga semanal: divisão pelos acertos dos últimos 7 dias; posição dentro da divisão.
        const DIV = [{ n: 'Diamante', min: 300, e: '💎' }, { n: 'Ouro', min: 150, e: '🥇' }, { n: 'Prata', min: 50, e: '🥈' }, { n: 'Bronze', min: 0, e: '🥉' }];
        const div = (a = 0) => DIV.find((d) => a >= d.min)!;
        const eu = todos.find((l) => l.eu);
        if (!eu) return null;
        const minha = div(eu.semanaA);
        const mesma = todos.filter((l) => div(l.semanaA).n === minha.n).sort((a, b) => (b.semanaA ?? 0) - (a.semanaA ?? 0));
        const acima = DIV[DIV.indexOf(minha) - 1];
        return (
          <p className="liga">
            <span className="liga-emblema" aria-hidden>{minha.e}</span>
            <span><small>Liga da semana</small><strong>{minha.n} · {mesma.findIndex((l) => l.eu) + 1}º de {mesma.length}</strong>
              {acima ? ` Faltam ${acima.min - (eu.semanaA ?? 0)} acertos para subir para ${acima.n}.` : ' Topo da liga. Segura a posição!'}</span>
          </p>
        );
      })()}
      <Conquistas />
      <div className="ranking-abas ranking-recorte" role="group" aria-label="Quem entra no ranking">
        <button className="ranking-aba" aria-pressed={recorte === 'brasil'} onClick={() => setRecorte('brasil')}>Brasil</button>
        {meuConcurso && <button className="ranking-aba" aria-pressed={recorte === 'concurso'} onClick={() => setRecorte('concurso')}>{meuConcurso.length > 22 ? meuConcurso.slice(0, 21) + '…' : meuConcurso}</button>}
        {perfil?.uf && <button className="ranking-aba" aria-pressed={recorte === 'uf'} onClick={() => setRecorte('uf')}>{perfil.uf}</button>}
        {concursos.length > 0 && (
          <select className="ranking-outro" aria-label="Ver ranking de outro concurso" value={recorte.startsWith('c:') ? recorte : ''} onChange={(e) => setRecorte(e.target.value || 'brasil')}>
            <option value="">Outro concurso…</option>
            {concursos.map((x) => <option key={x.nome} value={`c:${x.nome}`}>{x.nome} ({x.n})</option>)}
          </select>
        )}
      </div>
      <div className="ranking-abas" role="tablist" aria-label="Tipo de ranking">
        {CRITERIOS.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={criterio === x.id}
            className="ranking-aba"
            onClick={() => setCriterio(x.id)}
          >
            {x.rotulo}
          </button>
        ))}
      </div>
      <p className="nota ranking-explica">{c.explica}</p>
      {(() => {
        const eu = todos.find((l) => l.eu), outros = todos.filter((l) => !l.eu && l.total >= 10);
        if (!eu || eu.total < 1 || outros.length < 1) return null;
        const meu = Math.round((eu.acertos / eu.total) * 100);
        const media = Math.round(outros.reduce((s, l) => s + l.acertos / l.total, 0) / outros.length * 100);
        return (
          <p className="ranking-media">
            Seu acerto <strong className="mono">{meu}%</strong> · média dos alunos <strong className="mono">{media}%</strong>{' '}
            {meu >= media ? '— acima da média 👏' : `— faltam ${media - meu} pontos`}
          </p>
        );
      })()}

      {erro && <p className="nota">Não foi possível carregar o ranking agora.</p>}
      {!linhas && !erro && <p className="nota">Carregando ranking…</p>}

      {linhas && ordenadas.length === 0 && <p className="ranking-vazio">Ninguém pontuou aqui ainda. Seja o primeiro!</p>}

      {sozinho && (
        <p className="ranking-solo">
          <span className="avatar pequeno">{inicial(ordenadas[0].nome)}</span>
          <span>
            <strong className="mono">{c.destaque(ordenadas[0])}</strong> {c.unidade}
            <span className="nota ranking-detalhe">{c.detalhe(ordenadas[0])}</span>
          </span>
        </p>
      )}

      {ordenadas.length > 0 && !sozinho && (
        <ol className="podio">
          {ordenadas.slice(0, 3).map((l, i) => (
            <li key={l.usuario} className={`podio-${i + 1} ${l.eu ? 'eu' : ''}`}>
              <span className="podio-medalha" aria-label={`${i + 1}º lugar`}>
                {MEDALHA[i]}
              </span>
              <span className="avatar">{inicial(l.nome)}</span>
              <span className="podio-nome">{l.eu ? 'Você' : l.nome}</span>
              <span className="podio-valor mono">{c.destaque(l)}</span>
              <span className="nota podio-unidade">{c.unidade}</span>
              <span className="nota podio-detalhe">{c.detalhe(l)}</span>
            </li>
          ))}
        </ol>
      )}

      {ordenadas.length > 3 && (
        <ol className="ranking-lista">
          {ordenadas.slice(3).map((l, i) => (
            <li key={l.usuario} className={l.eu ? 'eu' : ''}>
              <span className="ranking-pos mono">{i + 4}º</span>
              <span className="avatar pequeno">{inicial(l.nome)}</span>
              <span className="ranking-nome">
                {l.nome}
                {l.eu && <span className="nota"> (você)</span>}
                <span className="nota ranking-detalhe">{c.detalhe(l)}</span>
              </span>
              <span className="ranking-valor mono">{c.destaque(l)}</span>
            </li>
          ))}
        </ol>
      )}

      {fora.length > 0 && (
        <p className="nota">Ainda sem pontuar aqui: {fora.map((l) => (l.eu ? 'você' : l.nome)).join(', ')}.</p>
      )}

      <div className="convite-card">
        <p><strong>Convide 3 amigos e ganhe 7 dias de Pro.</strong> {convite ? `${convite.amigos} ${convite.amigos === 1 ? 'amigo entrou' : 'amigos entraram'} pelo seu link · faltam ${convite.faltam} para o próximo prêmio.` : 'A cada 3 amigos que criarem conta pelo seu link.'}</p>
        <div className="convite-barra" aria-hidden><span style={{ width: `${convite ? ((3 - convite.faltam) / 3) * 100 : 0}%` }} /></div>
        <button className="btn" onClick={compartilhar}>Convidar pelo WhatsApp</button>
      </div>
    </section>
  );
}

// Selos calculados do histórico local (cq:historico): volume, sequência de dias, acerto e batalhas.
function Conquistas() {
  const h = (() => { try { return JSON.parse(localStorage.getItem('cq:historico') ?? '[]') as { certa: boolean; em: number }[]; } catch { return []; } })();
  const dias = [...new Set(h.map((r) => new Date(r.em).toDateString()))].map((d) => Date.parse(d)).sort((a, b) => a - b);
  let seq = 0, melhor = 0;
  dias.forEach((d, i) => { seq = i && d - dias[i - 1] <= 90000000 ? seq + 1 : 1; melhor = Math.max(melhor, seq); });
  const hoje = h.filter((r) => new Date(r.em).toDateString() === new Date().toDateString());
  const sel = [
    { e: '✏️', n: 'Primeira questão', ok: h.length >= 1 },
    { e: '💯', n: '100 questões', ok: h.length >= 100 },
    { e: '🏔️', n: '1.000 questões', ok: h.length >= 1000 },
    { e: '🔥', n: '7 dias seguidos', ok: melhor >= 7 },
    { e: '🌋', n: '30 dias seguidos', ok: melhor >= 30 },
    { e: '🎯', n: '10 acertos num dia', ok: hoje.filter((r) => r.certa).length >= 10 },
    { e: '🧠', n: '80% em 50+ questões', ok: h.length >= 50 && h.filter((r) => r.certa).length / h.length >= 0.8 },
  ];
  const n = sel.filter((x) => x.ok).length;
  return (
    <details className="conquistas">
      <summary><strong>Conquistas</strong> <span className="nota">{n} de {sel.length}</span></summary>
      <ul>{sel.map((x) => <li key={x.n} className={x.ok ? '' : 'bloqueada'}><b aria-hidden>{x.e}</b>{x.n}</li>)}</ul>
    </details>
  );
}
