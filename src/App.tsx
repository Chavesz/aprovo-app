import Mentor, { PlanoDeHoje, resolverDisciplina, type PerfilMentor } from './Mentor';
import Comecar from './Comecar';
import Autorais from './Autorais';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
// Abas fora do Praticar só baixam quando o aluno abre (o app abre mais rápido no celular).
const Batalha = lazy(() => import('./Batalha'));
const Descobrir = lazy(() => import('./Descobrir'));
const Edital = lazy(() => import('./Edital'));
const Ranking = lazy(() => import('./Ranking'));
import type { Filtros, ProvaFeita, Questao, Resposta } from './types';
import { usePersist } from './store';
import { comandoExibido, md } from './md';
import Login from './Login';
import { baixar, contaSalva, enviar, sairDaConta, type Conta } from './nuvem';

type Aba = 'mentor' | 'concursos' | 'praticar' | 'simulado' | 'edital' | 'desempenho' | 'revisar';

const FILTROS_VAZIOS: Filtros = { banca: '', orgao: '', disciplina: '', assunto: '', ano: '', status: 'todas' };

/** Prova oficial de banca x questão autoral/no estilo da banca (nunca apresentada como oficial). */
export const eOficial = (q: Questao) => !q.ia && !/aprov|autoral|estilo|elaborad/i.test(q.banca);

const unicos = (qs: Questao[], k: keyof Questao) =>
  Array.from(new Set(qs.map((q) => String(q[k])))).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

const pct = (a: number, t: number) => (t ? Math.round((a / t) * 100) : 0);

function embaralhar<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export default function App() {
  const [conta, setConta] = useState<Conta | null>(() => contaSalva());
  const [pronto, setPronto] = useState(false);

  // Antes de abrir o app, traz o progresso salvo na conta (se a rede falhar, segue com o que há no aparelho).
  useEffect(() => {
    if (!conta) return;
    setPronto(false);
    baixar(conta)
      .catch((e: Error & { status?: number }) => {
        if (e.status === 401) {
          localStorage.removeItem('cq:conta');
          setConta(null);
        }
      })
      .finally(() => setPronto(true));
  }, [conta]);

  // Visitante sem conta abrindo a raiz vê a landing; o "Entrar" da landing usa /?entrar=1.
  if (!conta && location.pathname === '/' && !location.search) { location.replace('/aprovo'); return null; }
  if (!conta) return <Login onEntrar={setConta} />;
  if (!pronto) return <Carregando />;
  return (
    <Painel
      conta={conta}
      onSair={async () => {
        await sairDaConta(conta);
        setConta(null);
      }}
    />
  );
}

function Painel({ conta, onSair }: { conta: Conta; onSair: () => void }) {
  const [oficiais, setOficiais] = useState<Questao[] | null>(null);
  const [carregandoMais, setCarregandoMais] = useState(true);
  const [geradas, setGeradas] = usePersist<Questao[]>('cq:geradas', []);
  const [erro, setErro] = useState(false);
  const [aba, setAba] = usePersist<Aba>('cq:aba', 'praticar');
  // ?assinar=1 (botão da landing) abre os Planos; ?pro=ok é a volta do pagamento.
  const [aviso, setAvisoPro] = useState(() => (new URLSearchParams(location.search).get('pro') === 'ok' ? 'Pagamento recebido! Seu Pro é liberado em instantes: se o contador do Mentor ainda mostrar /15, recarregue em 1 minuto.' : ''));
  useEffect(() => {
    if (!conta) return;
    const q = new URLSearchParams(location.search);
    if (!q.has('assinar') && !q.has('pro')) return;
    if (q.has('assinar')) {
      setAba('mentor');
      setTimeout(() => document.getElementById('planos')?.scrollIntoView({ block: 'start' }), 600);
    }
    history.replaceState(null, '', location.pathname);
  }, [conta, setAba]);
  useEffect(() => {
    const ir = (e: Event) => { setAba((e as CustomEvent<Aba>).detail); scrollTo(0, 0); };
    window.addEventListener('aprovo:aba', ir);
    return () => window.removeEventListener('aprovo:aba', ir);
  }, [setAba]);
  const [tema, setTema] = usePersist<'claro' | 'escuro' | ''>('cq:tema-pref', '');
  const [historico, setHistorico] = usePersist<Resposta[]>('cq:historico', []);
  const [revisar, setRevisar] = usePersist<string[]>('cq:revisar', []);
  const [bloco, setBloco] = usePersist<string[]>('cq:bloco', []);
  // "Praticar este caderno": outro componente manda os ids e o app abre o bloco no Praticar.
  useEffect(() => {
    const praticar = (e: Event) => { const ids = (e as CustomEvent<string[]>).detail; if (!ids?.length) return; setBloco(ids); setFiltros({ ...FILTROS_VAZIOS, status: 'bloco' }); setAba('praticar'); };
    window.addEventListener('aprovo:bloco', praticar);
    return () => window.removeEventListener('aprovo:bloco', praticar);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [filtros, setFiltros] = usePersist<Filtros>('cq:filtros', FILTROS_VAZIOS);
  /** Leva a matéria do plano/edital para o filtro, mesmo quando o nome não é idêntico ao do banco. */
  const praticarMateria = (materia: string, assunto: string) => {
    const lista = questoes ?? [];
    const disciplina = resolverDisciplina(materia, lista);
    const temAssunto = lista.some((q) => q.disciplina === disciplina && q.assunto === assunto);
    setFiltros({ ...FILTROS_VAZIOS, disciplina, assunto: temAssunto ? assunto : '', status: 'inteligente' });
  };
  const [provas, setProvas] = usePersist<ProvaFeita[]>('cq:provas', []);
  // Provas apagadas (pelo horário de entrega): não voltam pela nuvem nem pela reconstrução a partir do histórico.
  const [excluidas, setExcluidas] = usePersist<number[]>('cq:provas-excluidas', []);
  const excluirProva = (em: number) => {
    setExcluidas((l) => [...l, em]);
    setProvas((l) => l.filter((p) => p.em !== em));
    setHistorico((l) => l.filter((h) => !(h.simulado && h.em === em)));
  };
  const [meta, setMeta] = usePersist<{ data: string; porDia: number }>('cq:meta', { data: '', porDia: 40 });
  const [anotacoes, setAnotacoes] = usePersist<Record<string, string>>('cq:anotacoes', {});
  // Questões que a própria pessoa anulou por enunciado incompleto (somam com a lista fixa ANULADAS).
  const [minhasAnuladas, setMinhasAnuladas] = usePersist<string[]>('cq:anuladas', []);
  const anuladas = useMemo(() => new Set([...ANULADAS, ...minhasAnuladas]), [minhasAnuladas]);
  const anular = (id: string) =>
    confirm('Anular esta questão? Ela sai do banco e, se você errou, o ponto volta para a sua nota.') &&
    setMinhasAnuladas((l) => (l.includes(id) ? l : [...l, id]));
  // Cargo da prova: muda só os conhecimentos específicos (Português, Informática e Gerais valem para os dois).
  const [cargo, setCargo] = usePersist<Cargo | ''>('cq:cargo', /^kaua/.test(conta.usuario) ? 'ACE' : 'OUTRO');
  // O seletor antigo de cargo (ACE/ACS de Cuité) atrasava o onboarding: agora o concurso vem do Mentor e o padrão é "Outro".
  useEffect(() => { if (!cargo) setCargo('OUTRO'); }, [cargo]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    carregarDificeis();
    // Os arquivos de privado/ só existem na máquina de quem importou as provas (ficam fora do Git).
    const opcional = (u: string) =>
      fetch(u)
        .then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? (r.json() as Promise<Questao[]>) : []))
        .catch(() => [] as Questao[]);
    Promise.all([
      opcional('/data/educa-ace.json'),
      opcional('/data/educa-site.json'),
      opcional('/data/privado/educa.json'),
      ...['/data/ace-cuite.json', '/data/comuns.json', '/data/fgv.json', '/data/consulplan.json', '/data/estilo.json'].map((u) => fetch(u).then((r) => r.json() as Promise<Questao[]>)),
    ])
      .then((partes) => {
        setOficiais(partes.flat());
        // Os bancos grandes (Cebraspe, OAB e ENEM, ~1,8 MB comprimidos) entram depois que o app já abriu.
        return new Promise((ok) => setTimeout(ok, 1500)).then(() => Promise.all(['/data/cebraspe.json', '/data/oab.json', '/data/questoes.json'].map(opcional)).then((ps) => ps.flat()).then((c) => c.length && setOficiais((v) => { const ja = new Set((v ?? []).map((q) => q.id)); return [...(v ?? []), ...c.filter((q) => !ja.has(q.id))]; })).finally(() => setCarregandoMais(false)));
      })
      .catch(() => setErro(true));
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    if (tema) el.dataset.theme = tema === 'escuro' ? 'dark' : 'light';
    else delete el.dataset.theme;
    try {
      if (tema) localStorage.setItem('cq:tema', el.dataset.theme!);
      else localStorage.removeItem('cq:tema');
    } catch {
      /* ignore */
    }
  }, [tema]);

  const escuroAgora = () =>
    tema ? tema === 'escuro' : window.matchMedia('(prefers-color-scheme: dark)').matches;

  // Perfil do aluno (boas-vindas ou Mentor): concurso, banca, cidade, data, nível e horas.
  const lerPerfil = () => { try { return JSON.parse(localStorage.getItem('cq:mentor') ?? 'null') as PerfilMentor | null; } catch { return null; } };
  const [perfil, setPerfilApp] = useState<PerfilMentor | null>(lerPerfil);
  useEffect(() => {
    const ler = () => setPerfilApp(lerPerfil());
    window.addEventListener('aprovo:perfil', ler);
    return () => window.removeEventListener('aprovo:perfil', ler);
  }, []);
  const [pulouComecar, setPulouComecar] = usePersist('cq:comecar-pulado', false);
  // A conversa de boas-vindas segue na tela até o aluno sair dela (o perfil é salvo antes do diagnóstico).
  const [emConversa, setEmConversa] = useState(() => !lerPerfil() && !pulouComecar);
  const [diagnostico, setDiagnostico] = useState(false);
  // Link de batalha (?batalha=CODIGO): abre a aba Ranking com o duelo.
  const [codigoBatalha] = useState(() => new URLSearchParams(location.search).get('batalha') ?? '');
  useEffect(() => { if (codigoBatalha) { setAba('desempenho'); history.replaceState(null, '', location.pathname); } }, [codigoBatalha]); // eslint-disable-line react-hooks/exhaustive-deps
  const comecar = emConversa || diagnostico || (!perfil && !pulouComecar);
  const salvarPerfil = (p: PerfilMentor) => {
    try { localStorage.setItem('cq:mentor', JSON.stringify(p)); } catch { /* sem armazenamento */ }
    setPerfilApp(p);
    if (!cargo) setCargo(/ACS|Comunit/i.test(p.cargo + p.concurso) ? 'ACS' : /ACE|Endemia/i.test(p.cargo + p.concurso) ? 'ACE' : 'OUTRO');
    setFiltros({ ...FILTROS_VAZIOS, meuConcurso: true });
  };

  const questoes = useMemo(() => {
    if (!oficiais) return null;
    const deOutroCargo = cargo === 'ACS' ? 'Específicos ACE' : cargo === 'ACE' ? 'Específicos ACS' : '';
    return [...geradas, ...oficiais].filter((q) => q.disciplina !== deOutroCargo && !anuladas.has(q.id));
  }, [oficiais, geradas, cargo, anuladas]);
  const questoesPerfil = useMemo(() => (perfil && questoes ? doConcurso(questoes, perfil) : null), [perfil, questoes]);
  const meuConcurso = !!(filtros.meuConcurso && questoesPerfil && questoesPerfil !== questoes);

  // Envia o progresso para a conta pouco depois de cada mudança e quando o app vai para segundo plano.
  const [sync, setSync] = useState<'ok' | 'salvando' | 'offline'>('ok');
  useEffect(() => {
    setSync('salvando');
    const t = setTimeout(() => {
      enviar(conta)
        .then(() => setSync('ok'))
        .catch(() => setSync('offline'));
    }, 1500);
    return () => clearTimeout(t);
  }, [conta, historico, revisar, bloco, geradas, provas, anotacoes, meta, aba, perfil]);
  useEffect(() => {
    const aoSair = () => document.visibilityState === 'hidden' && enviar(conta).catch(() => undefined);
    document.addEventListener('visibilitychange', aoSair);
    return () => document.removeEventListener('visibilitychange', aoSair);
  }, [conta]);

  // Anuladas: quem errou ganha o ponto, no histórico e na nota da prova (uma vez só por prova).
  useEffect(() => {
    if (!oficiais) return;
    const porId = new Map(oficiais.map((q) => [q.id, q]));
    const erradas = historico.filter((h) => anuladas.has(h.id) && !h.certa);
    // Em branco numa prova que guardou as questões: entra como resposta "anulada" daquela prova.
    provas.forEach((p) =>
      p.ids?.forEach((id) => {
        if (anuladas.has(id) && !p.anuladas?.includes(id) && !historico.some((h) => h.em === p.em && h.id === id))
          erradas.push({ id, marcada: '', certa: false, em: p.em, simulado: true });
      })
    );
    if (!erradas.length) return;
    setProvas((l) =>
      l.map((p) => {
        const novas = erradas.filter((h) => h.simulado && h.em === p.em && !p.anuladas?.includes(h.id));
        if (!novas.length) return p;
        const r = { ...p, anuladas: [...(p.anuladas ?? []), ...novas.map((h) => h.id)], materias: p.materias?.map((m) => ({ ...m })) };
        novas.forEach((h) => {
          const b = porId.get(h.id) && blocoDe(porId.get(h.id)!);
          r.acertos += 1;
          if (!p.estilo) r.nota += 1;
          else if (b) {
            r.nota += b.peso;
            const m = r.materias?.find((x) => x.nome === b.nome);
            if (m) {
              m.a += 1;
              m.pontos += b.peso;
            }
          }
        });
        return r;
      })
    );
    setHistorico((l) => l.map((h) => (anuladas.has(h.id) && !h.certa ? { ...h, certa: true } : h)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oficiais, historico, anuladas]);

  // Provas entregues antes de o app guardar o resultado: refaz a nota a partir das respostas do histórico.
  useEffect(() => {
    if (!questoes) return;
    const porId = new Map(questoes.map((q) => [q.id, q]));
    const sessoes = new Map<number, Resposta[]>();
    historico.filter((h) => h.simulado).forEach((h) => sessoes.set(h.em, [...(sessoes.get(h.em) ?? []), h]));
    const novas: ProvaFeita[] = [];
    sessoes.forEach((rs, em) => {
      if (provas.some((p) => p.em === em) || excluidas.includes(em)) return;
      const qs = rs.map((r) => porId.get(r.id)).filter((q): q is Questao => !!q);
      const respostas = Object.fromEntries(rs.map((r) => [r.id, r.marcada]));
      const estilo = rs.length >= 30 && qs.every((q) => blocoDe(q));
      const r = resultado(qs, respostas);
      novas.push({
        em,
        estilo,
        acertos: r.acertos,
        total: estilo ? 40 : rs.length,
        respondidas: rs.length,
        nota: estilo ? r.nota : r.acertos,
        max: estilo ? 100 : rs.length,
        materias: estilo ? r.notas.map(({ nome, a, n, pontos, peso }) => ({ nome, a, total: n, pontos, max: n * peso })) : undefined,
      });
    });
    if (novas.length) setProvas((l) => [...l, ...novas].sort((x, y) => x.em - y.em));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questoes, historico]);

  const registrar = (r: Resposta) => {
    setHistorico((h) => [...h, r]);
    // Conta a resposta no % de acerto da comunidade (sem esperar).
    fetch('/api/estatisticas', { method: 'POST', headers: { authorization: `Bearer ${conta.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ id: r.id, certa: r.certa }) }).catch(() => {});
  };
  const alternarRevisar = (id: string) =>
    setRevisar((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));

  const [menu, setMenu] = useState(false);
  const abas: { id: Aba; rotulo: string; icone: JSX.Element }[] = [
    { id: 'praticar', rotulo: 'Praticar', icone: <IconPen /> },
    { id: 'simulado', rotulo: 'Simulado', icone: <IconClock /> },
    { id: 'revisar', rotulo: 'Revisar', icone: <IconFlag /> },
    { id: 'mentor', rotulo: 'Mentor', icone: <IconSpark /> },
    { id: 'edital', rotulo: 'Edital', icone: <IconDoc /> },
    { id: 'concursos', rotulo: 'Concursos', icone: <IconBook /> },
    { id: 'desempenho', rotulo: 'Ranking', icone: <IconChart /> },
  ];

  return (
    <div className={`app ${menu ? 'menu-aberto' : ''}`}>
      <header className="topo">
        <button className="icone-btn menu-btn" onClick={() => setMenu(true)} aria-label="Abrir menu" aria-expanded={menu}>☰</button>
        <div className="marca">
          <span className="marca-selo" aria-hidden>A</span>
          <span className="marca-nome">Aprovô</span>
        </div>
        {menu && <div className="menu-fundo" onClick={() => setMenu(false)} aria-hidden />}
        <nav className={`abas ${menu ? 'aberto' : ''}`} aria-label="Seções">
          <div className="menu-cab"><span className="marca-selo" aria-hidden>A</span><span className="marca-nome">Aprovô</span><button className="icone-btn menu-fechar" onClick={() => setMenu(false)} aria-label="Fechar menu">✕</button></div>
          {abas.map((a) => (
            <button
              key={a.id}
              className="aba"
              aria-current={aba === a.id ? 'page' : undefined}
              onClick={() => { setAba(a.id); setMenu(false); }}
            >
              {a.icone}
              <span>{a.rotulo}</span>
              {a.id === 'revisar' && revisar.length > 0 && <span className="contador">{revisar.length}</span>}
            </button>
          ))}
        </nav>
        {(() => {
          // Sequência de dias estudando (a chama apaga se passar um dia sem responder nada).
          const dias = new Set(historico.map((h) => diaChave(h.em)));
          let seq = 0;
          for (let d = dias.has(diaChave(Date.now())) ? 0 : 1; dias.has(diaChave(Date.now() - d * 86400000)); d++) seq++;
          const hoje = dias.has(diaChave(Date.now()));
          return (
            <span className={`chama ${hoje ? 'acesa' : ''}`} title={hoje ? `${seq} dias seguidos estudando` : seq ? `Responda 1 questão hoje para manter os ${seq} dias` : 'Comece sua sequência hoje'}>
              🔥 <b className="mono">{seq}</b>
            </span>
          );
        })()}
        {cargo && (
          <button
            className="conta-btn"
            onClick={() => confirm('Trocar o cargo? Você vai escolher de novo.') && setCargo('')}
            title={CARGOS[cargo]}
          >
            {cargo === 'OUTRO' ? 'Geral' : cargo}
          </button>
        )}
        <button
          className="conta-btn"
          onClick={() => confirm(`Sair da conta ${conta.usuario}? Seu progresso fica salvo.`) && onSair()}
          title={sync === 'offline' ? 'Sem conexão: o progresso será enviado quando voltar a internet' : 'Progresso salvo na conta'}
        >
          {conta.nome.split(' ')[0]} <span className={`sync ${sync}`}>{sync === 'ok' ? '✓' : sync === 'salvando' ? '…' : '!'}</span>
        </button>
        <a className="icone-btn" href="/resumao.html" target="_blank" rel="noopener" aria-label="Abrir o resumão" title="Resumão">
          <IconBook />
        </a>
        <button
          className="icone-btn"
          onClick={() => setTema(escuroAgora() ? 'claro' : 'escuro')}
          aria-label="Alternar modo escuro"
          title="Alternar modo escuro"
        >
          <IconTheme />
        </button>
      </header>

      <main className="conteudo">
        <Suspense fallback={<p className="nota coluna">Carregando…</p>}>
        {aviso && (
          <p className="aviso-nota ok aviso-pro" role="status">
            {aviso} <button className="link" onClick={() => setAvisoPro('')}>Fechar</button>
          </p>
        )}
        {questoes && comecar && <Comecar key={diagnostico ? 'diag' : 'ini'} inicial={diagnostico ? perfil : null} questoes={questoes} selecionar={(p) => doConcurso(questoes, p)} onResponder={registrar} onPronto={salvarPerfil} onPular={() => { setPulouComecar(true); setEmConversa(false); setDiagnostico(false); }} onIr={(a) => { setEmConversa(false); setDiagnostico(false); setAba(a); scrollTo(0, 0); }} />}
        {erro && <p className="aviso">Não foi possível carregar o banco de questões. Recarregue a página.</p>}
        {!questoes && !erro && <Carregando />}
        {questoes && !comecar && aba === 'praticar' && (
          <><Instalar historico={historico.length} />
          <PlanoDeHoje
            questoes={questoes}
            historico={historico}
            onMentor={() => setAba('mentor')}
            onPraticar={(disciplina, assunto) => {
              praticarMateria(disciplina, assunto);
            }}
          /></>
        )}
        {questoes && !comecar && aba === 'praticar' && <Meta meta={meta} onMeta={setMeta} historico={historico} />}
        {questoes && !comecar && aba === 'praticar' && perfil && (
          <Autorais perfil={perfil} questoes={questoes} onNovas={(qs) => { setGeradas((g) => [...qs, ...g]); setBloco(qs.map((q) => q.id)); setFiltros({ ...FILTROS_VAZIOS, status: 'bloco' }); }} />
        )}
        {questoes && !comecar && aba === 'simulado' && perfil && (
          <div className="coluna diag-card">
            <span><strong>Simulado para conhecer você</strong><small>10 questões do seu concurso. O Mentor vê onde você está e ajusta o plano. Opcional.</small></span>
            <button className="btn btn-sec" onClick={() => { setDiagnostico(true); scrollTo(0, 0); }}>Fazer</button>
          </div>
        )}
        {questoes && !comecar && aba === 'praticar' && carregandoMais && (
          <p className="nota coluna carregando-mais" role="status">Carregando as provas da Cebraspe, OAB e ENEM… você já pode começar.</p>
        )}
        {questoes && !comecar && aba === 'praticar' && filtros.status !== 'hoje' && revisaoDoDia(historico).size > 0 && (
          <div className="aviso revisao-dia">
            <span>🔁 {revisaoDoDia(historico).size} questões que você errou estão no dia de revisar (1, 3, 7, 15 e 30 dias).</span>
            <button className="btn" onClick={() => setFiltros({ ...FILTROS_VAZIOS, status: 'hoje' })}>Revisar agora</button>
          </div>
        )}
        {questoes && !comecar && aba === 'praticar' && revisaoDoDia(historico).size === 0 && revisaoDoDia(historico, Date.now() + 86400_000).size > 0 && (
          <p className="nota coluna revisao-amanha">🔁 Revisão em dia. Amanhã voltam {revisaoDoDia(historico, Date.now() + 86400_000).size} questões que você errou.</p>
        )}
        {questoes && !comecar && aba === 'praticar' && (
          <Praticar
            questoes={questoes}
            filtros={filtros}
            setFiltros={setFiltros}
            perfilQs={questoesPerfil !== questoes ? questoesPerfil : null}
            perfilNome={perfil?.cargo || perfil?.concurso || ''}
            historico={historico}
            revisar={revisar}
            bloco={bloco}
            onResponder={registrar}
            onRevisar={alternarRevisar}
          />
        )}
        {questoes && !comecar && aba !== 'simulado' && <SimuladoEmAndamento onVoltar={() => setAba('simulado')} />}
        {questoes && !comecar && aba === 'simulado' && (
          <Simulado
            cargo={cargo || 'ACE'}
            questoes={questoes}
            pool={meuConcurso ? questoesPerfil : null}
            perfil={perfil}
            poolConcurso={questoesPerfil}
            onNovas={(qs) => qs.length && setGeradas((g) => [...qs, ...g])}
            historico={historico}
            onResponder={registrar}
            onProva={(p) => setProvas((l) => [...l, p])}
            onAnular={anular}
            revisar={revisar}
            onRevisar={alternarRevisar}
          />
        )}
        {questoes && !comecar && aba === 'mentor' && (
          <Mentor
            questoes={questoes}
            historico={historico}
            onPraticar={(disciplina, assunto) => {
              praticarMateria(disciplina, assunto);
              setAba('praticar');
            }}
          />
        )}
        {questoes && !comecar && aba === 'concursos' && (
          <Descobrir
            questoes={questoes}
            historico={historico}
            onPraticar={(disciplina, assunto) => {
              praticarMateria(disciplina, assunto);
              setAba('praticar');
            }}
          />
        )}
        {questoes && !comecar && aba === 'edital' && (
          <Edital
            questoes={questoes}
            geradas={geradas}
            onBloco={(ids, modo) => {
              setBloco(ids);
              setFiltros({ ...FILTROS_VAZIOS, status: modo });
              setAba('praticar');
            }}
            onNovas={(qs) => setGeradas((g) => [...qs, ...g])}
            onPraticar={(f) => {
              setFiltros({ ...FILTROS_VAZIOS, ...f });
              setAba('praticar');
            }}
          />
        )}
        {questoes && !comecar && aba === 'desempenho' && (
          <>
            <ResumoSemana historico={historico} questoes={questoes} />
            <Batalha questoes={questoesPerfil ?? questoes} codigoInicial={codigoBatalha} titulo={perfil?.cargo || perfil?.concurso || 'Geral'} onResponder={registrar} />
            <Ranking conta={conta} />
            <Desempenho questoes={oficiais ?? questoes} onAnular={anular} anuladas={anuladas} revisar={revisar} onRevisar={alternarRevisar} historico={historico} provas={provas} onExcluir={excluirProva} onLimpar={() => setHistorico([])} />
          </>
        )}
        {questoes && !comecar && aba === 'revisar' && (
          <Revisar
            questoes={questoes}
            historico={historico}
            anotacoes={anotacoes}
            onAnotar={(assunto, texto) => setAnotacoes((a) => ({ ...a, [assunto]: texto }))}
            onTreinar={(assunto) => {
              setFiltros({ ...FILTROS_VAZIOS, assunto });
              setAba('praticar');
            }}
            revisar={revisar}
            onRevisar={alternarRevisar}
            onPraticar={() => {
              setFiltros({ ...FILTROS_VAZIOS, status: 'revisar' });
              setAba('praticar');
            }}
          />
        )}
        <Paywall />
        </Suspense>
      </main>
    </div>
  );
}

/* ---------- Contagem e meta do dia ---------- */

function Meta({
  meta,
  onMeta,
  historico,
}: {
  meta: { data: string; porDia: number };
  onMeta: (m: { data: string; porDia: number }) => void;
  historico: Resposta[];
}) {
  // Começa recolhido: a questão precisa aparecer na primeira tela do celular.
  const [editando, setEditando] = useState(false);
  const hojeK = diaChave(Date.now());
  const doDia = historico.filter((h) => diaChave(h.em) === hojeK);
  const feitas = doDia.length;
  const certas = doDia.filter((h) => h.certa).length;
  const hoje0 = new Date();
  hoje0.setHours(0, 0, 0, 0);
  const dias = meta.data ? Math.round((new Date(`${meta.data}T00:00:00`).getTime() - hoje0.getTime()) / 86400000) : null;
  const batida = feitas >= meta.porDia;
  // Sequência: dias seguidos (até hoje ou ontem) com pelo menos uma questão respondida.
  const diasComEstudo = new Set(historico.map((h) => diaChave(h.em)));
  let sequencia = 0;
  for (let d = diasComEstudo.has(hojeK) ? 0 : 1; diasComEstudo.has(diaChave(Date.now() - d * 86400000)); d++) sequencia++;

  return (
    <section className="coluna meta-dia">
      <div className="meta-contagem">
        {dias === null ? (
          <button className="link nota" onClick={() => setEditando(true)}>
            Definir a data da prova
          </button>
        ) : dias > 0 ? (
          <>
            <span className="meta-numero">{dias}</span>
            <span className="nota">{dias === 1 ? 'dia para a prova' : 'dias para a prova'}</span>
          </>
        ) : dias === 0 ? (
          <span className="meta-numero meta-hoje">É hoje! Boa prova 🍀</span>
        ) : (
          <span className="nota">A prova já passou. Atualize a data.</span>
        )}
      </div>
      <div className="meta-progresso">
        <div className="assunto-linha">
          <span>
            {batida ? 'Meta de hoje batida! 🔥' : `Meta de hoje: ${meta.porDia} questões`}
            {sequencia > 0 && <strong className="sequencia"> · {sequencia} {sequencia === 1 ? 'dia' : 'dias'} seguidos</strong>}
          </span>
          <span className="mono">
            {feitas}/{meta.porDia}
            {feitas > 0 && ` · ${pct(certas, feitas)}%`}
          </span>
        </div>
        <div className="barra" aria-hidden>
          <span style={{ width: `${Math.min(100, pct(feitas, meta.porDia))}%` }} />
        </div>
      </div>
      {editando ? (
        <div className="meta-form">
          <label className="campo">
            <span className="rotulo">Data da prova</span>
            <input type="date" value={meta.data} onChange={(e) => onMeta({ ...meta, data: e.target.value })} />
          </label>
          <Segmentado rotulo="Questões por dia" valores={[20, 40, 60, 100]} valor={meta.porDia} onChange={(v) => onMeta({ ...meta, porDia: v })} />
          <button className="btn btn-sec" onClick={() => setEditando(false)}>
            Pronto
          </button>
        </div>
      ) : (
        meta.data && <button className="link meta-editar" onClick={() => setEditando(true)}>
          Mudar data ou meta
        </button>
      )}
    </section>
  );
}

/* ---------- Praticar ---------- */

/**
 * Treino inteligente: primeiro os assuntos com mais erros e as questões que a pessoa errou por último;
 * assuntos nunca vistos vêm logo depois, para cobrir todo o edital; as que acertou por último vão para o fim.
 */
function ordemInteligente(lista: Questao[], historico: Resposta[]) {
  const porId = new Map(lista.map((q) => [q.id, q]));
  const assunto = new Map<string, { t: number; e: number }>();
  const ultima = new Map<string, boolean>();
  historico.forEach((h) => {
    ultima.set(h.id, h.certa);
    const q = porId.get(h.id);
    if (!q) return;
    const g = assunto.get(q.assunto) ?? { t: 0, e: 0 };
    g.t++;
    if (!h.certa) g.e++;
    assunto.set(q.assunto, g);
  });
  const nota = (q: Questao) => {
    const g = assunto.get(q.assunto);
    const taxaErro = g ? g.e / g.t : 0.6;
    const u = ultima.get(q.id);
    // Questões comentadas (autorais) e da EDUCA vêm antes das de outras bancas.
    const fonte = q.comentario ? 0.8 : /educa/i.test(q.banca) ? 0.5 : 0;
    return taxaErro * 2 + (u === false ? 1.5 : u === undefined ? 0.5 : -2) + fonte;
  };
  // Desempate aleatório para não repetir sempre a mesma sequência.
  return lista
    .map((q) => ({ q, n: nota(q) + Math.random() * 0.3 }))
    .sort((a, b) => b.n - a.n)
    .map((x) => x.q);
}

/** Revisão espaçada: questão errada volta 1, 3, 7, 15 e 30 dias depois; cada acerto na revisão empurra para o próximo intervalo. */
const INTERVALOS = [1, 3, 7, 15, 30];
/** Questões que menos de 40% da comunidade acerta (carregado uma vez por sessão). */
const DIFICEIS = new Set<string>();
const carregarDificeis = () =>
  fetch('/api/estatisticas?dificeis=1', { headers: { authorization: `Bearer ${contaSalva()?.token ?? ''}` } })
    .then((r) => (r.ok ? r.json() : []))
    .then((ids: string[]) => ids.forEach((i) => DIFICEIS.add(i)))
    .catch(() => {});
export function revisaoDoDia(historico: Resposta[], agora = Date.now()) {
  const por = new Map<string, Resposta[]>();
  historico.forEach((h) => por.set(h.id, [...(por.get(h.id) ?? []), h]));
  const devidas = new Set<string>();
  por.forEach((rs, id) => {
    const iErro = rs.map((r) => r.certa).lastIndexOf(false);
    if (iErro < 0) return;
    const acertos = rs.length - 1 - iErro;
    if (acertos >= INTERVALOS.length) return;
    if (agora - rs[rs.length - 1].em >= INTERVALOS[acertos] * 86400_000 - 3600_000) devidas.add(id);
  });
  return devidas;
}

/** Questões do concurso do perfil: as matérias dele e, se houver bastante, só da banca dele. Poucas demais → banco inteiro. */
function doConcurso(qs: Questao[], perfil: PerfilMentor) {
  const norm = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const discs = new Set(perfil.disciplinas.map((d) => resolverDisciplina(d.nome, qs)));
  if (/ACE|Endemia/i.test(perfil.cargo + perfil.concurso)) discs.add('Específicos ACE');
  if (/ACS|Comunit/i.test(perfil.cargo + perfil.concurso)) discs.add('Específicos ACS');
  if (discs.has('Português')) discs.add('Língua Portuguesa');
  const porMateria = qs.filter((q) => discs.has(q.disciplina));
  const b = norm(perfil.banca ?? '').trim();
  const daBanca = b.length >= 3 ? porMateria.filter((q) => norm(q.banca).includes(b)) : [];
  if (daBanca.length >= 40) return daBanca;
  return porMateria.length >= 20 ? porMateria : qs;
}

/** Simulado do concurso do aluno: com questões reais de provas da banca dele (se houver no banco) ou autorais escritas pela IA. */
function SimuladoDoConcurso({ perfil, pool, total, onIniciar }: { perfil: PerfilMentor; pool: Questao[]; total: number; onIniciar: (l: Questao[]) => void }) {
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');
  const norm = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const reais = pool.filter((q) => eOficial(q));
  const daBanca = perfil.banca ? reais.filter((q) => norm(q.banca).includes(norm(perfil.banca))) : [];
  const fonteReal = daBanca.length >= total ? daBanca : reais;
  const temReais = fonteReal.length >= total;

  async function autoral() {
    setErro(''); setGerando(true);
    try {
      const discs = [...perfil.disciplinas].sort((a, b) => Number(perfil.dificeis.includes(b.nome)) - Number(perfil.dificeis.includes(a.nome)) || b.peso * b.questoes - a.peso * a.questoes).slice(0, Math.min(4, Math.ceil(total / 5)));
      const banca = perfil.banca || 'banca do concurso';
      const partes = await Promise.all(discs.map(async (d, k) => {
        const assuntos = pool.filter((q) => q.disciplina === resolverDisciplina(d.nome, pool)).map((q) => q.assunto);
        const assunto = d.assuntos[0] ?? assuntos[Math.floor(Math.random() * assuntos.length)] ?? d.nome;
        const r = await fetch('/api/ia', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${contaSalva()?.token ?? ''}` },
          body: JSON.stringify({ acao: 'questoes', concurso: { banca, orgao: perfil.concurso || perfil.cargo, cargo: perfil.cargo }, disciplina: d.nome, assunto, quantidade: Math.ceil(total / discs.length), dificuldade: perfil.nivel === 'avancado' ? 'dificil' : 'media', formato: /cebraspe|cespe/i.test(banca) ? 'certo-errado' : 'multipla' }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.erro ?? 'A IA não respondeu.');
        const agora = Date.now();
        return (j.questoes as Questao[]).map((q, i) => ({ ...q, id: `ia-${agora}-${k}-${i}`, banca: `Autoral · estilo ${banca}`, orgao: perfil.cargo, prova: `Simulado autoral · ${perfil.cargo || perfil.concurso}`, ano: new Date().getFullYear(), numero: i + 1, disciplina: d.nome, assunto, ia: true }));
      }));
      onIniciar(embaralhar(partes.flat()).slice(0, total));
    } catch (e) { setErro((e as Error).message); }
    setGerando(false);
  }

  return (
    <div className="prova-estilo">
      <p className="rotulo">Simulado do seu concurso · {perfil.cargo || perfil.concurso}</p>
      <p className="nota">{temReais ? `${fonteReal.length} questões reais ${daBanca.length >= total ? `da ${perfil.banca}` : 'de provas oficiais'} nas suas matérias.` : 'Ainda não há provas reais suficientes dessa banca no banco: use o autoral, escrito pela IA no estilo dela.'} {total} questões.</p>
      <div className="simulado-escolha">
        <button className="btn" disabled={!temReais} onClick={() => onIniciar(embaralhar(fonteReal).slice(0, total))}>Questões reais</button>
        <button className="btn btn-sec" disabled={gerando} onClick={autoral}>{gerando ? 'A IA está escrevendo…' : 'Autoral (IA)'}</button>
      </div>
      {erro && <p className="aviso" role="alert">{erro}</p>}
    </div>
  );
}

function aplicarFiltros(qs: Questao[], f: Filtros, historico: Resposta[], revisar: string[], bloco: string[]) {
  const respondidas = new Set(historico.map((h) => h.id));
  const ultimas = new Map<string, boolean>();
  historico.forEach((h) => ultimas.set(h.id, h.certa));
  const devidas = f.status === 'hoje' ? revisaoDoDia(historico) : null;
  const lista = qs.filter(
    (q) =>
      (!f.banca || q.banca === f.banca) &&
      (!f.orgao || q.orgao === f.orgao) &&
      (!f.disciplina || q.disciplina === f.disciplina) &&
      (!f.assunto || q.assunto === f.assunto) &&
      (!f.ano || String(q.ano) === f.ano) &&
      (!f.origem || (f.origem === 'Provas oficiais') === eOficial(q)) &&
      (!f.tipo || (f.tipo === 'Certo ou Errado') === (q.alternativas.length === 2 && q.alternativas[0].texto === 'Certo')) &&
      (f.status === 'todas' ||
        (f.status === 'ineditas' && !respondidas.has(q.id)) ||
        (f.status === 'erradas' && ultimas.get(q.id) === false) ||
        (f.status === 'revisar' && revisar.includes(q.id)) ||
        (f.status === 'bloco' && bloco.includes(q.id)) ||
        (f.status === 'hoje' && devidas!.has(q.id)) ||
        (f.status === 'dificeis' && DIFICEIS.has(q.id)) ||
        (f.status === 'inteligente' && (!bloco.length || bloco.includes(q.id))))
  );
  if (f.status === 'inteligente') return ordemInteligente(lista, historico);
  if (f.status !== 'bloco') return lista;
  const ordem = new Map(bloco.map((id, i) => [id, i]));
  return lista.sort((x, y) => (ordem.get(x.id) ?? 0) - (ordem.get(y.id) ?? 0));
}

function Praticar(props: {
  questoes: Questao[];
  filtros: Filtros;
  setFiltros: (f: Filtros) => void;
  historico: Resposta[];
  revisar: string[];
  bloco: string[];
  onResponder: (r: Resposta) => void;
  onRevisar: (id: string) => void;
  perfilQs?: Questao[] | null;
  perfilNome?: string;
}) {
  const { filtros, setFiltros, historico, revisar, bloco, perfilQs } = props;
  // "Meu concurso": as matérias e a banca do perfil; desmarcando, volta o banco inteiro.
  const questoes = filtros.meuConcurso && perfilQs ? perfilQs : props.questoes;
  // A lista é congelada ao mudar filtros, para a questão atual não sumir ao ser respondida.
  const [lista, setLista] = useState<Questao[]>([]);
  const [i, setI] = useState(0);
  const [marcada, setMarcada] = useState<string | null>(null);
  const [abrirFiltros, setAbrirFiltros] = useState(false);

  useEffect(() => {
    setLista(aplicarFiltros(questoes, filtros, historico, revisar, bloco));
    setI(0);
    setMarcada(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questoes, filtros]);

  const base = useMemo(
    () => questoes.filter((q) => !filtros.disciplina || q.disciplina === filtros.disciplina),
    [questoes, filtros.disciplina]
  );
  const q = lista[i];
  const set = (k: keyof Filtros, v: string) =>
    setFiltros({ ...filtros, [k]: v, ...(k === 'disciplina' ? { assunto: '' } : {}) } as Filtros);
  const ativos = (['banca', 'orgao', 'disciplina', 'assunto', 'ano'] as const).filter((k) => filtros[k]).length +
    (filtros.status !== 'todas' ? 1 : 0);

  const ir = (n: number) => {
    setI(Math.max(0, Math.min(lista.length - 1, n)));
    setMarcada(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="praticar">
      <aside className={`filtros ${abrirFiltros ? 'aberto' : ''}`}>
        <button className="filtros-toggle" onClick={() => setAbrirFiltros((v) => !v)} aria-expanded={abrirFiltros}>
          <IconFilter /> Filtros {ativos > 0 && <span className="contador">{ativos}</span>}
          <span className="filtros-total">{lista.length} questões</span>
        </button>
        <div className="filtros-corpo">
          {perfilQs && (
            <label className="meu-concurso">
              <input type="checkbox" checked={!!filtros.meuConcurso} onChange={(e) => setFiltros({ ...FILTROS_VAZIOS, status: filtros.status, meuConcurso: e.target.checked })} />
              <span>Só do meu concurso{props.perfilNome ? ` (${props.perfilNome})` : ''}<small>{perfilQs.length} questões · desmarque para ver o banco inteiro</small></span>
            </label>
          )}
          <Select rotulo="Banca" valor={filtros.banca} opcoes={unicos(questoes, 'banca')} onChange={(v) => set('banca', v)} />
          <Select rotulo="Órgão" valor={filtros.orgao} opcoes={unicos(questoes, 'orgao')} onChange={(v) => set('orgao', v)} />
          <Select rotulo="Disciplina" agrupar valor={filtros.disciplina} opcoes={unicos(questoes, 'disciplina')} onChange={(v) => set('disciplina', v)} />
          <Select rotulo="Assunto" valor={filtros.assunto} opcoes={unicos(base, 'assunto')} onChange={(v) => set('assunto', v)} />
          <Select rotulo="Ano" valor={filtros.ano} opcoes={unicos(questoes, 'ano').reverse()} onChange={(v) => set('ano', v)} />
          <Select rotulo="Tipo" valor={filtros.tipo ?? ''} opcoes={['Múltipla escolha', 'Certo ou Errado']} onChange={(v) => set('tipo', v)} />
          <Select rotulo="Origem" valor={filtros.origem ?? ''} opcoes={['Provas oficiais', 'Autorais e no estilo da banca']} onChange={(v) => set('origem', v)} />
          <fieldset className="status">
            <legend className="rotulo">Mostrar</legend>
            {(
              [
                ['todas', 'Todas'],
                ['ineditas', 'Não feitas'],
                ['erradas', 'Errei'],
                ['revisar', 'Marcadas'],
                ['bloco', 'Meu bloco'],
                ['inteligente', 'Treino inteligente'],
                ['hoje', 'Revisão do dia'],
                ['dificeis', 'Mais difíceis'],
              ] as const
            ).map(([v, r]) => (
              <label key={v} className="chip">
                <input type="radio" name="status" checked={filtros.status === v} onChange={() => set('status', v)} />
                {r}
              </label>
            ))}
          </fieldset>
          {ativos > 0 && (
            <button className="link" onClick={() => setFiltros(FILTROS_VAZIOS)}>
              Limpar filtros
            </button>
          )}
        </div>
      </aside>

      <section className="coluna">
        {!q ? (
          <Vazio
            titulo="Nenhuma questão com esses filtros"
            texto="Tente outro ano ou assunto, ou limpe os filtros para ver o banco inteiro."
            acao={<button className="btn" onClick={() => setFiltros(FILTROS_VAZIOS)}>Limpar filtros</button>}
          />
        ) : (
          <>
            <AtalhosPratica
              onTecla={(e) => {
                if (e.key === 'ArrowLeft' && i > 0) ir(i - 1);
                else if ((e.key === 'ArrowRight' || e.key === 'Enter') && i < lista.length - 1) ir(i + 1);
                else {
                  const l = letraDaTecla(q, e.key);
                  if (!l || marcada) return false;
                  setMarcada(l);
                  props.onResponder({ id: q.id, marcada: l, certa: l === q.gabarito, em: Date.now() });
                }
                return true;
              }}
            />
            <QuestaoCard
              q={q}
              posicao={`${i + 1} de ${lista.length}`}
              marcada={marcada}
              revelar={marcada !== null}
              onMarcar={(l) => {
                if (marcada) return;
                setMarcada(l);
                props.onResponder({ id: q.id, marcada: l, certa: l === q.gabarito, em: Date.now() });
              }}
              marcadaRevisar={revisar.includes(q.id)}
              onRevisar={() => props.onRevisar(q.id)}
            />
            <p className="nota atalhos">Atalhos: tecle a letra para responder, Enter ou → para a próxima, ← para voltar.</p>
            <div className="navegacao">
              <button className="btn btn-sec" onClick={() => ir(i - 1)} disabled={i === 0}>
                Anterior
              </button>
              <button className="btn" onClick={() => ir(i + 1)} disabled={i >= lista.length - 1}>
                {marcada ? 'Próxima questão' : 'Pular'}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/** Letra da alternativa pela tecla: A–E na múltipla escolha, C/E no Certo/Errado. */
function letraDaTecla(q: Questao, tecla: string) {
  const k = tecla.toUpperCase();
  const ce = q.alternativas.length === 2 && q.alternativas[0].texto === 'Certo';
  return (ce ? q.alternativas.find((a) => a.texto[0].toUpperCase() === k) : q.alternativas.find((a) => a.letra.toUpperCase() === k))?.letra;
}
const digitando = (e: KeyboardEvent) =>
  e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof Element && !!e.target.closest('input,textarea,select,[contenteditable]'));

/* ---------- Tamanho do texto da questão (só neste aparelho) ---------- */
const ESCALAS = [1, 1.15, 1.3];
const lerEscala = () => { try { const v = Number(localStorage.getItem('cq:fonte-q')); return ESCALAS.includes(v) ? v : 1; } catch { return 1; } };
const aplicarEscala = (v: number) => document.documentElement.style.setProperty('--escala-q', String(v));
aplicarEscala(lerEscala());

function BotaoTamanho() {
  const [v, setV] = useState(lerEscala);
  const proximo = ESCALAS[(ESCALAS.indexOf(v) + 1) % ESCALAS.length];
  return (
    <button
      className="icone-btn tamanho-texto"
      onClick={() => { setV(proximo); aplicarEscala(proximo); try { localStorage.setItem('cq:fonte-q', String(proximo)); } catch { /* sem armazenamento */ } }}
      title={`Tamanho do texto: ${Math.round(v * 100)}% (toque para ${Math.round(proximo * 100)}%)`}
      aria-label={`Tamanho do texto ${Math.round(v * 100)}%. Trocar para ${Math.round(proximo * 100)}%`}
    >
      <span aria-hidden>A<small>A</small></span>
    </button>
  );
}

/* ---------- Questão ---------- */

/** Escuta o teclado enquanto montado; onTecla devolve true quando usou a tecla. */
function AtalhosPratica({ onTecla }: { onTecla: (e: KeyboardEvent) => boolean }) {
  const ref = useRef(onTecla);
  ref.current = onTecla;
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (!digitando(e) && ref.current(e)) e.preventDefault(); };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);
  return null;
}

function QuestaoCard(props: {
  q: Questao;
  posicao: string;
  marcada: string | null;
  revelar: boolean;
  onMarcar: (letra: string) => void;
  marcadaRevisar: boolean;
  onRevisar: () => void;
  onAnular?: () => void;
}) {
  const { q, marcada, revelar } = props;
  const certa = marcada === q.gabarito;
  return (
    <article className="questao" aria-label={`Questão ${q.numero}, ${q.prova}`}>
      <header className="questao-meta">
        <span className="mono">{props.posicao}</span>
        <span className="sep" aria-hidden />
        <span>{q.prova} · Q{q.numero}</span>
        <BotaoTamanho />
        <BotaoCaderno id={q.id} />
        <button
          className={`icone-btn bandeira ${props.marcadaRevisar ? 'ativo' : ''}`}
          onClick={props.onRevisar}
          aria-pressed={props.marcadaRevisar}
          title={props.marcadaRevisar ? 'Remover da revisão' : 'Marcar para revisar'}
        >
          <IconFlag />
          <span className="sr">Marcar para revisar</span>
        </button>
      </header>
      <div className="tags">
        <span className="tag">{q.disciplina}</span>
        {q.assunto !== q.disciplina && <span className="tag">{q.assunto}</span>}
        {q.ia && <span className="tag tag-ia">Gerada por IA</span>}
        {q.idioma && <span className="tag">{q.idioma === 'ingles' ? 'Inglês' : 'Espanhol'}</span>}
        {eOficial(q) ? <span className="tag tag-oficial">✓ Prova oficial</span> : !q.ia && <span className="tag tag-autoral">Autoral</span>}
        <span className="tag tag-fraca">{q.banca} · {q.orgao}</span>
      </div>

      {props.onAnular && revelar && marcada !== q.gabarito && (
        <p className="nota">
          Faltou informação no enunciado (imagem, texto cortado, itens que não vieram)?{' '}
          <button className="link" onClick={props.onAnular}>
            Anular e recuperar o ponto
          </button>
        </p>
      )}
      {q.enunciado && <div className="enunciado" dangerouslySetInnerHTML={{ __html: md(q.enunciado) }} />}
      {q.comando && <div className="comando" dangerouslySetInnerHTML={{ __html: md(comandoExibido(q.comando)) }} />}

      <ol className="alternativas">
        {q.alternativas.map((a) => {
          const estado = !revelar
            ? marcada === a.letra
              ? 'marcada'
              : ''
            : a.letra === q.gabarito
            ? 'correta'
            : a.letra === marcada
            ? 'errada'
            : 'apagada';
          return (
            <li key={a.letra}>
              <button
                className={`alt ${estado}`}
                onClick={() => props.onMarcar(a.letra)}
                disabled={revelar}
                aria-label={`Alternativa ${a.letra}${estado === 'correta' ? ', correta' : estado === 'errada' ? ', sua resposta, errada' : ''}`}
              >
                <span className="alt-letra">{a.letra}</span>
                <span className="alt-texto">
                  {a.texto && <span dangerouslySetInnerHTML={{ __html: md(a.texto) }} />}
                  {a.imagem && <img src={a.imagem} alt={`Imagem da alternativa ${a.letra}`} loading="lazy" />}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {revelar && marcada && (
        <div className={`feedback ${certa ? 'ok' : 'nok'}`} role="status">
          <strong>{certa ? 'Resposta certa.' : `Não foi dessa vez. Gabarito: ${q.gabarito}.`}</strong>
          <p>
            {q.comentario ??
              `Gabarito oficial (${q.banca}). Esta prova não tem comentário publicado; releia o enunciado com a alternativa correta em mente.`}
          </p>
          {!certa && (
            <button
              className="btn btn-sec porque-errei"
              onClick={() => {
                const limpo = (t: string) => t.replace(/<[^>]+>|\*\*/g, '').replace(/\s+/g, ' ').trim();
                const alt = (l: string) => limpo(q.alternativas.find((a) => a.letra === l)?.texto ?? l);
                const pergunta = `Por que errei esta questão (${q.banca}, ${q.prova})? ${limpo(q.comando).slice(0, 600)} Marquei "${alt(marcada)}", mas o gabarito é "${alt(q.gabarito)}". Explique o raciocínio certo e como não cair nisso de novo.`;
                try { localStorage.setItem('cq:mentor-pergunta', pergunta); } catch { /* sem armazenamento */ }
                window.dispatchEvent(new CustomEvent('aprovo:aba', { detail: 'mentor' }));
              }}
            >
              Por que errei? Perguntar ao Mentor
            </button>
          )}
          {!q.comentario && <ComentarioIA q={q} />}
          <ReportarErro id={q.id} />
          {!certa && q.revisar && (
            <p className="feedback-extra">
              <span className="rotulo">O que revisar</span>
              {q.revisar}
            </p>
          )}
          {q.macete && (
            <p className="feedback-extra macete">
              <span className="rotulo">Macete</span>
              {q.macete}
            </p>
          )}
        </div>
      )}
      {revelar && marcada && <NotaQuestao id={q.id} />}
      {revelar && marcada && <Comunidade id={q.id} />}
      {revelar && marcada && <Comentarios id={q.id} />}
    </article>
  );
}

/* ---------- Simulado ---------- */

/** Formato da prova de ACE de Cuité de Mamanguape (EDUCA PB): 40 questões, 3 horas, nota de 0 a 100. */
// Questões cujo enunciado chegou incompleto (imagem, texto cortado, itens que não vieram): saem do banco
// e, nas provas já feitas, valem ponto para todos, como a banca faz com questão anulada.
const ANULADAS = new Set([
  'educa-ace-1-15',
  'educa-ace-1-16',
  'educa-ace-7-16',
  'educa-site-alhandra-2025-ps-16',
  'educa-ace-1-21',
  'educa-ace-7-21',
  'educa-site-alhandra-2025-ps-21',
  'educa-ace-3-37',
  'educa-ace-6-12',
  'educa-site-sao-bento-2024-12',
  'educa-ace-6-17',
  'educa-site-sao-bento-2024-17',
  'educa-site-juru-2024-19',
  'educa-site-piloes-2023-18',
  'educa-site-piloes-2023-28',
  'educa-site-piloes-2023-29',
  'educa-ace-4-10',
  'educa-ace-7-26',
  'educa-site-alhandra-2025-ps-26',
  'educa-site-juripiranga-2024-10',
]);

type Cargo = 'ACE' | 'ACS' | 'OUTRO';
const CARGOS: Record<Cargo, string> = { ACE: 'Agente de Combate às Endemias', ACS: 'Agente Comunitário de Saúde', OUTRO: 'Outro concurso (todas as matérias)' };

const FORMATO_ACE: { nome: string; n: number; peso: number; filtro: (q: Questao) => boolean }[] = [
  { nome: 'Português', n: 15, peso: 2, filtro: (q) => q.disciplina === 'Português' || q.disciplina === 'Língua Portuguesa' },
  { nome: 'Informática', n: 5, peso: 1, filtro: (q) => q.disciplina === 'Informática' },
  { nome: 'Conhecimentos Gerais', n: 5, peso: 1, filtro: (q) => q.disciplina === 'Conhecimentos Gerais' },
  { nome: 'Específicos', n: 15, peso: 4, filtro: (q) => /^Específicos AC[ES]$/.test(q.disciplina) || q.disciplina === 'Saúde Pública' },
];

/** Monta a prova no formato da banca: só questões no estilo da prova (autorais comentadas e EDUCA), priorizando os erros. */
type Origem = 'misturado' | 'feitas' | 'ineditas';

const eEduca = (q: Questao) => /educa/i.test(q.banca) && !/^Autoral/.test(q.banca);

function montarProvaEstilo(questoes: Questao[], historico: Resposta[], origem: Origem = 'misturado', soEduca = false) {
  const feitas = new Set(historico.map((h) => h.id));
  const vistos = new Set<string>();
  // Sem repetir: nem o mesmo id, nem o mesmo enunciado vindo de fontes diferentes.
  const unica = (q: Questao) => {
    // Questões de Português dividem o mesmo texto base: compara o fim do enunciado, o comando e as alternativas.
    const k = `${q.enunciado.slice(-160)}|${q.comando}|${q.alternativas.map((x) => x.texto).join('|')}`;
    if (vistos.has(q.id) || vistos.has(k)) return false;
    vistos.add(q.id);
    vistos.add(k);
    return true;
  };
  const estilo = questoes.filter((q) => q.comentario || /educa/i.test(q.banca));
  const preferida = (q: Questao) =>
    (!soEduca || eEduca(q)) && (origem === 'misturado' || (origem === 'feitas' ? feitas.has(q.id) : !feitas.has(q.id)));
  return FORMATO_ACE.flatMap((b) => {
    const doBloco = ordemInteligente(estilo.filter(b.filtro), historico);
    // Primeiro as da origem escolhida; se faltar questão, completa com as outras para fechar as 40.
    const ordem = [...doBloco.filter(preferida), ...doBloco.filter((q) => !preferida(q))];
    return ordem.filter(unica).slice(0, b.n);
  });
}


/** "62% dos alunos acertam esta questão", como nos grandes bancos de questões. */
/** Caderno: uma anotação sua por questão (fica na conta). Lê e grava direto, para vários cartões abertos não se sobrescreverem. */
export const lerNotas = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem('cq:notas-q') ?? '{}'); } catch { return {}; } };
function NotaQuestao({ id }: { id: string }) {
  const [texto, setTexto] = useState(() => lerNotas()[id] ?? '');
  const [aberta, setAberta] = useState(() => !!lerNotas()[id]);
  const salvar = (t: string) => {
    setTexto(t);
    const n = lerNotas();
    if (t.trim()) n[id] = t.slice(0, 2000); else delete n[id];
    try { localStorage.setItem('cq:notas-q', JSON.stringify(n)); } catch { /* sem armazenamento */ }
  };
  if (!aberta) return <button className="link nota-q-abrir" onClick={() => setAberta(true)}>✎ Anotar nesta questão</button>;
  return (
    <label className="nota-q">
      <span className="rotulo">Minha anotação</span>
      <textarea value={texto} onChange={(e) => salvar(e.target.value)} rows={3} maxLength={2000} placeholder="Ex.: a pegadinha é o prazo de 5 dias, não 10." />
    </label>
  );
}

function Comunidade({ id }: { id: string }) {
  const [s, setS] = useState<{ a: number; t: number } | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      fetch(`/api/estatisticas?id=${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${contaSalva()?.token ?? ''}` } })
        .then((r) => (r.ok ? r.json() : null))
        .then(setS)
        .catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [id]);
  if (!s || s.t < 3) return null;
  const p = pct(s.a, s.t);
  return (
    <p className="comunidade">
      <strong>{p}%</strong> dos alunos acertam esta questão ({s.t} respostas){p < 40 ? ' · questão difícil' : ''}
    </p>
  );
}

type ComentarioAluno = { usuario: string; texto: string; em: number };
/** Comentários dos alunos na questão: dúvidas, macetes e recursos. */
function Comentarios({ id }: { id: string }) {
  const [lista, setLista] = useState<ComentarioAluno[] | null>(null);
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const auth = () => ({ authorization: `Bearer ${contaSalva()?.token ?? ''}` });
  useEffect(() => {
    setLista(null);
    setAberto(false);
    fetch(`/api/comentarios?id=${encodeURIComponent(id)}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : []))
      .then(setLista)
      .catch(() => setLista([]));
  }, [id]);
  const publicar = async () => {
    setErro('');
    const r = await fetch('/api/comentarios', { method: 'POST', headers: { ...auth(), 'content-type': 'application/json' }, body: JSON.stringify({ id, texto }) });
    const d = await r.json().catch(() => ({ erro: 'Falha ao publicar.' }));
    if (!r.ok) return setErro(d.erro);
    setLista(d);
    setTexto('');
  };
  return (
    <details className="comentarios" open={aberto} onToggle={(e) => setAberto((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Comentários dos alunos ({lista?.length ?? '…'})</summary>
      {lista?.map((c, i) => (
        <p key={i} className="comentario-aluno">
          <strong>{c.usuario}</strong> <span className="nota">{new Date(c.em).toLocaleDateString('pt-BR')}</span>
          <br />
          {c.texto}
        </p>
      ))}
      <textarea value={texto} maxLength={600} onChange={(e) => setTexto(e.target.value)} placeholder="Dúvida, macete ou recurso sobre esta questão" />
      {erro && <p className="aviso">{erro}</p>}
      <button className="btn btn-sec" disabled={texto.trim().length < 3} onClick={publicar}>Comentar</button>
    </details>
  );
}

/** Semana do ano (fuso de Brasília): o simulado semanal é o mesmo para todo mundo na mesma semana. */
const semanaAtual = () => Math.floor((Date.now() - 3 * 3600_000 + 3 * 86400_000) / (7 * 86400_000));

function montarSimuladoSemana(questoes: Questao[]): Questao[] {
  let semente = semanaAtual() * 9301 + 49297;
  const rnd = () => ((semente = (semente * 9301 + 49297) % 233280) / 233280);
  const estilo = questoes.filter((q) => q.comentario || /educa/i.test(q.banca)).sort((a, b) => (a.id < b.id ? -1 : 1));
  return FORMATO_ACE.flatMap((b) =>
    estilo
      .filter(b.filtro)
      .map((q) => ({ q, r: rnd() }))
      .sort((x, y) => x.r - y.r)
      .slice(0, b.n)
      .map((x) => x.q),
  );
}

/** Nota de corte estimada: 70º percentil das melhores notas do ranking (quem passaria entre os 30% melhores). */
function useNotaCorte() {
  const [corte, setCorte] = useState<number | null>(null);
  useEffect(() => {
    const conta = contaSalva();
    if (!conta) return;
    fetch('/api/ranking', { headers: { authorization: `Bearer ${conta.token}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((linhas: { melhorNota?: number }[]) => {
        const notas = linhas.map((l) => l.melhorNota ?? 0).filter((n) => n > 0).sort((a, b) => a - b);
        setCorte(notas.length >= 3 ? notas[Math.floor(notas.length * 0.7)] : 60);
      })
      .catch(() => setCorte(60));
  }, []);
  return corte;
}

/** Provas aplicadas pela EDUCA já usadas no treino. Os links buscam o PDF original (site da banca ou da prefeitura). */
const PROVAS_EDUCA = [
  { nome: 'Ibiara (PB) 2025', cargo: 'Agente de Combate às Endemias' },
  { nome: 'Brejo do Cruz (PB) 2025', cargo: 'Agente de Combate às Endemias' },
  { nome: 'Juripiranga (PB) 2024', cargo: 'Agente de Combate às Endemias' },
  { nome: 'Alhandra (PB) 2024', cargo: 'nível médio' },
  { nome: 'Santa Cecília (PB) 2025', cargo: 'nível médio' },
  { nome: 'Umbuzeiro (PB) 2025', cargo: 'nível médio' },
];

function ProvasEduca() {
  return (
    <details className="provas-educa">
      <summary>
        <span className="rotulo">Provas EDUCA</span> <span className="nota">provas reais da banca para baixar</span>
      </summary>
      <p className="nota">
        Os PDFs oficiais ficam no site da EDUCA e no Diário Oficial de cada prefeitura. Cada link busca a prova e o gabarito:
        prefira o arquivo da banca ou da prefeitura.
      </p>
      <ul>
        {PROVAS_EDUCA.map((p) => (
          <li key={p.nome}>
            <span>
              {p.nome} <span className="nota">· {p.cargo}</span>
            </span>
            <a
              className="link"
              target="_blank"
              rel="noopener"
              href={`https://www.google.com/search?q=${encodeURIComponent(`EDUCA prova ${p.cargo} ${p.nome} pdf gabarito`)}`}
            >
              Buscar PDF
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

function blocoDe(q: Questao) {
  return FORMATO_ACE.find((b) => b.filtro(q));
}

function resultado(prova: Questao[], respostas: Record<string, string>) {
  const acertos = prova.filter((q) => respostas[q.id] === q.gabarito).length;
  const notas = FORMATO_ACE.map((b) => {
    const qs = prova.filter((q) => blocoDe(q) === b);
    const a = qs.filter((q) => respostas[q.id] === q.gabarito).length;
    return { ...b, total: qs.length, a, pontos: a * b.peso, max: qs.length * b.peso };
  });
  return {
    acertos,
    notas,
    nota: notas.reduce((s, b) => s + b.pontos, 0),
    max: notas.reduce((s, b) => s + b.max, 0),
  };
}

/** Aviso nas outras abas quando há um simulado aberto e com tempo correndo. */
function SimuladoEmAndamento({ onVoltar }: { onVoltar: () => void }) {
  const ler = <T,>(k: string, p: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : p; } catch { return p; } };
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setAgora(Date.now()), 15000); return () => clearInterval(t); }, []);
  const prova = ler<unknown[] | null>('cq:sim-prova', null);
  const fim = ler<number>('cq:sim-fim', 0);
  if (!prova?.length || ler('cq:sim-encerrado', false) || fim <= agora) return null;
  const feitas = Object.keys(ler<Record<string, string>>('cq:sim-respostas', {})).length;
  return (
    <p className="sim-andamento" role="status">
      <span>⏱ Simulado em andamento: <strong>{Math.ceil((fim - agora) / 60000)} min</strong> restantes · {feitas}/{prova.length} respondidas</span>
      <button className="btn btn-sec" onClick={onVoltar}>Voltar ao simulado</button>
    </p>
  );
}

function Simulado(props: {
  cargo: Cargo;
  /** Questões do concurso do perfil para o simulado livre (null = banco inteiro). */
  pool?: Questao[] | null;
  perfil?: PerfilMentor | null;
  poolConcurso?: Questao[] | null;
  onNovas?: (qs: Questao[]) => void;
  historico: Resposta[];
  questoes: Questao[];
  onResponder: (r: Resposta) => void;
  onProva: (p: ProvaFeita) => void;
  onAnular: (id: string) => void;
  revisar: string[];
  onRevisar: (id: string) => void;
}) {
  const [config, setConfig] = useState({ total: 10, minutos: 30, disciplina: '' });
  // A prova em andamento fica salva no aparelho: se o celular recarregar a página, nada se perde.
  const [prova, setProva] = usePersist<Questao[] | null>('cq:sim-prova', null);
  const [respostas, setRespostas] = usePersist<Record<string, string>>('cq:sim-respostas', {});
  const [i, setI] = usePersist('cq:sim-i', 0);
  const [fim, setFim] = usePersist<number>('cq:sim-fim', 0);
  const [agora, setAgora] = useState(Date.now());
  const [encerrado, setEncerrado] = usePersist('cq:sim-encerrado', false);
  const [estiloProva, setEstiloProva] = usePersist('cq:sim-estilo', false);
  const [origem, setOrigem] = usePersist<Origem>('cq:sim-origem', 'misturado');
  const [soEduca, setSoEduca] = usePersist('cq:sim-so-educa', false);
  const [semanal, setSemanal] = usePersist('cq:sim-semanal', false);
  const [duvidas, setDuvidas] = usePersist<string[]>('cq:sim-duvidas', []);
  const [filtroRes, setFiltroRes] = useState<'todas' | 'nok' | 'branco' | 'duvida'>('todas');
  const alternarDuvida = (id: string) => setDuvidas((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));

  const restante = Math.max(0, Math.round((fim - agora) / 1000));

  useEffect(() => {
    if (!prova || encerrado) return;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [prova, encerrado]);

  useEffect(() => {
    if (prova && !encerrado && restante === 0) encerrar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restante]);

  const iniciar = (lista?: Questao[]) => {
    const pool = (props.pool ?? props.questoes).filter((q) => !config.disciplina || q.disciplina === config.disciplina);
    setProva(lista ?? embaralhar(pool).slice(0, config.total));
    setRespostas({});
    setDuvidas([]);
    setFiltroRes('todas');
    setI(0);
    setEncerrado(false);
    setFim(Date.now() + config.minutos * 60000);
    setAgora(Date.now());
  };

  const corte = useNotaCorte();
  const iniciarProva = (semanal: boolean = false) => {
    setProva(semanal ? montarSimuladoSemana(props.questoes) : montarProvaEstilo(props.questoes, props.historico, origem, soEduca));
    setSemanal(semanal);
    setEstiloProva(true);
    setRespostas({});
    setDuvidas([]);
    setFiltroRes('todas');
    setI(0);
    setEncerrado(false);
    setFim(Date.now() + 180 * 60000);
    setAgora(Date.now());
  };

  function entregar() {
    if (!prova) return;
    const brancos = prova.filter((q) => !respostas[q.id]).length;
    const nd = prova.filter((q) => duvidas.includes(q.id)).length;
    const partes = [brancos && `${brancos} em branco`, nd && `${nd} com dúvida`].filter(Boolean);
    if (confirm(partes.length ? `Você tem ${partes.join(' e ')}. Entregar mesmo assim?` : 'Entregar o simulado agora?')) encerrar();
  }

  // Atalhos no computador: letra marca a alternativa (C/E no Certo/Errado), setas trocam de questão.
  useEffect(() => {
    if (!prova || encerrado) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]'))) return;
      const q = prova[i];
      if (!q) return;
      if (e.key.toUpperCase() === 'D' && !(q.alternativas.length > 3 && q.alternativas.some((a) => a.letra.toUpperCase() === 'D'))) alternarDuvida(q.id);
      else if (e.key === '?') alternarDuvida(q.id);
      else if (e.key === 'ArrowRight' && i < prova.length - 1) setI(i + 1);
      else if (e.key === 'ArrowLeft' && i > 0) setI(i - 1);
      else {
        const k = e.key.toUpperCase();
        const ce = q.alternativas.length === 2 && q.alternativas[0].texto === 'Certo';
        const alt = ce ? q.alternativas.find((a) => a.texto[0].toUpperCase() === k) : q.alternativas.find((a) => a.letra.toUpperCase() === k);
        if (!alt) return;
        setRespostas((r) => ({ ...r, [q.id]: alt.letra }));
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [prova, i, encerrado]);

  function encerrar() {
    if (!prova) return;
    const em = Date.now();
    prova.forEach((q) => {
      const m = respostas[q.id];
      if (m) props.onResponder({ id: q.id, marcada: m, certa: m === q.gabarito, em, simulado: true });
    });
    const r = resultado(prova, respostas);
    props.onProva({
      em,
      estilo: estiloProva,
      semana: estiloProva && semanal ? semanaAtual() : undefined,
      acertos: r.acertos,
      total: prova.length,
      respondidas: prova.filter((q) => respostas[q.id]).length,
      ids: prova.map((q) => q.id),
      nota: estiloProva ? r.nota : r.acertos,
      max: estiloProva ? r.max : prova.length,
      materias: estiloProva ? r.notas.map(({ nome, a, total, pontos, max }) => ({ nome, a, total, pontos, max })) : undefined,
    });
    setEncerrado(true);
  }

  if (!prova) {
    return (
      <section className="coluna estreita">
        <p className="sobretitulo">Simulado</p>
        <h1 className="titulo">Treine com o relógio correndo.</h1>
        <p className="lead">Questões sorteadas, sem gabarito até o fim. O resultado entra no seu desempenho.</p>
        <div className="prova-estilo simulado-semana">
          <p className="rotulo">Simulado da semana</p>
          <p className="prova-estilo-titulo">As mesmas 40 questões para todos os alunos até domingo</p>
          <p className="nota">
            Compare sua nota no ranking. Nota de corte estimada: <strong>{corte ?? '…'}</strong> pontos (70% das melhores notas do
            ranking ficam abaixo dela).
          </p>
          <button className="btn" onClick={() => iniciarProva(true)}>Fazer o simulado da semana</button>
        </div>
        {props.cargo !== 'OUTRO' && <div className="prova-estilo">
          <p className="rotulo">Prova no estilo da banca</p>
          <p className="prova-estilo-titulo">{props.cargo} Cuité de Mamanguape · EDUCA PB</p>
          <p className="nota">
            40 questões em 3 horas: 15 de Português (peso 2), 5 de Informática, 5 de Gerais e 15 de Específicos (peso 4).
            Nota de 0 a 100, começando pelos assuntos em que você mais erra.
          </p>
          <div className="segmentado origem" role="radiogroup" aria-label="Quais questões">
            {(
              [
                ['misturado', 'Misturado'],
                ['feitas', 'Só as que já fiz'],
                ['ineditas', 'Só inéditas'],
              ] as const
            ).map(([v, r]) => (
              <label key={v} className="chip">
                <input type="radio" name="origem" checked={origem === v} onChange={() => setOrigem(v)} />
                {r}
              </label>
            ))}
          </div>
          <label className="check-educa">
            <input type="checkbox" checked={soEduca} onChange={(e) => setSoEduca(e.target.checked)} />
            <span>
              <strong>Estilo EDUCA</strong>: priorizar as questões elaboradas (textos longos, V ou F, EXCETO) e as das provas reais
              da banca
            </span>
          </label>
          <button className="btn btn-grande" onClick={() => iniciarProva()}>
            Gerar prova no estilo da banca
          </button>
        </div>}
        {props.cargo !== 'OUTRO' && <ProvasEduca />}
        {props.perfil && <SimuladoDoConcurso perfil={props.perfil} pool={props.poolConcurso ?? props.questoes} total={Math.max(10, config.total)} onIniciar={(l) => { props.onNovas?.(l.filter((q) => q.ia)); iniciar(l); }} />}
        <p className="rotulo simulado-livre">Ou monte um simulado livre</p>
        <div className="form-simulado">
          <Select
            rotulo="Disciplina"
            valor={config.disciplina}
            opcoes={unicos(props.questoes, 'disciplina')}
            vazio="Todas as disciplinas"
            onChange={(v) => setConfig({ ...config, disciplina: v })}
          />
          <Segmentado rotulo="Questões" valores={[5, 10, 20, 45]} valor={config.total} onChange={(v) => setConfig({ ...config, total: v })} />
          <Segmentado rotulo="Tempo (min)" valores={[10, 30, 60, 90]} valor={config.minutos} onChange={(v) => setConfig({ ...config, minutos: v })} />
          {(() => {
            // Ritmo da Cebraspe: provas de 120 itens Certo/Errado em ~4h, perto de 2 minutos por item.
            const pool = props.questoes.filter((q) => !config.disciplina || q.disciplina === config.disciplina);
            const ce = pool.length > 0 && pool.filter((q) => q.alternativas.length === 2 && q.alternativas[0].texto === 'Certo').length / pool.length > 0.8;
            return ce ? (
              <button className="chip" onClick={() => setConfig({ ...config, minutos: Math.max(5, config.total * 2) })}>
                ⏱ Ritmo Cebraspe: {Math.max(5, config.total * 2)} min para {config.total} itens
              </button>
            ) : null;
          })()}
          <button className="btn btn-sec btn-grande" onClick={() => { setEstiloProva(false); iniciar(); }}>
            Começar simulado
          </button>
        </div>
      </section>
    );
  }

  if (encerrado) {
    const { acertos, notas, nota } = resultado(prova, respostas);
    const zerou = notas.filter((b) => b.total > 0 && b.a === 0);
    return (
      <section className="coluna estreita">
        <p className="sobretitulo">Resultado</p>
        {estiloProva ? (
          <>
            <h1 className="titulo">
              {nota} <span className="titulo-sub">de 100 pontos · {acertos}/{prova.length} acertos</span>
            </h1>
            <table className="tabela-nota">
              <thead>
                <tr><th>Matéria</th><th>Acertos</th><th>Pontos</th></tr>
              </thead>
              <tbody>
                {notas.map((b) => (
                  <tr key={b.nome} className={b.a === 0 ? 'zerou' : ''}>
                    <td>{b.nome} <span className="nota">×{b.peso}</span></td>
                    <td className="mono">{b.a}/{b.total}</td>
                    <td className="mono">{b.pontos}/{b.max}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <a
              className="btn btn-sec compartilhar"
              target="_blank"
              rel="noreferrer"
              href={`https://wa.me/?text=${encodeURIComponent(`Tirei ${nota} de 100 no simulado do Aprovô (${acertos}/${prova.length} acertos). Duvido você bater! Treine grátis: https://aprovoapp.netlify.app/aprovo`)}`}
            >
              Desafiar no WhatsApp
            </a>
            <p className={`aviso-nota ${nota >= 50 && !zerou.length ? 'ok' : 'nok'}`}>
              {zerou.length
                ? `Zerou ${zerou.map((b) => b.nome).join(', ')}: na prova real, nota zero em uma matéria elimina.`
                : nota >= 50
                ? 'Acima da nota mínima (50). Meta: 90+ para brigar pelas 3 vagas.'
                : 'Abaixo da nota mínima de 50 pontos.'}
            </p>
          </>
        ) : (
          <>
            <h1 className="titulo">
              {acertos} de {prova.length} <span className="titulo-sub">({pct(acertos, prova.length)}%)</span>
            </h1>
            {prova.every((q) => q.alternativas.length === 2 && q.alternativas[0].texto === 'Certo') && (() => {
              // Critério Cebraspe: cada item errado anula um certo; em branco vale zero.
              const respondidas = prova.filter((q) => respostas[q.id]);
              const erradas = respondidas.length - acertos;
              const liquida = acertos - erradas;
              return (
                <p className={`aviso-nota ${liquida > prova.length / 2 ? 'ok' : 'nok'}`}>
                  <strong>Nota no critério Cebraspe: {liquida} de {prova.length}</strong> ({acertos} certas − {erradas} erradas; {prova.length - respondidas.length} em branco).
                  {erradas > acertos / 2 ? ' Chutar está custando caro: na dúvida, deixe em branco.' : ' Bom controle de risco.'}
                </p>
              );
            })()}
          </>
        )}
        {!estiloProva && (
          <a
            className="btn btn-sec compartilhar"
            target="_blank"
            rel="noreferrer"
            href={`https://wa.me/?text=${encodeURIComponent(`Acertei ${acertos} de ${prova.length} no simulado do Aprovô. Duvido você bater! Treine grátis: https://aprovoapp.netlify.app/aprovo`)}`}
          >
            Desafiar no WhatsApp
          </a>
        )}
        <p className="lead">
          {Object.keys(respostas).length < prova.length
            ? `${prova.length - Object.keys(respostas).length} em branco. `
            : ''}
          Toque numa questão para conferir.
        </p>
        {(() => {
          const conta = {
            todas: prova.length,
            nok: prova.filter((q) => respostas[q.id] && respostas[q.id] !== q.gabarito).length,
            branco: prova.filter((q) => !respostas[q.id]).length,
            duvida: prova.filter((q) => duvidas.includes(q.id)).length,
          };
          const rotulos = { todas: 'Todas', nok: 'Erradas', branco: 'Em branco', duvida: 'Com dúvida' } as const;
          return (
            <div className="filtro-resultado" role="group" aria-label="Filtrar o resultado">
              {(Object.keys(rotulos) as (keyof typeof rotulos)[]).filter((k) => k === 'todas' || conta[k] > 0).map((k) => (
                <button key={k} className="chip" aria-pressed={filtroRes === k} onClick={() => setFiltroRes(k)}>
                  {rotulos[k]} <span className="mono">{conta[k]}</span>
                </button>
              ))}
            </div>
          );
        })()}
        <ol className="resultado">
          {prova.map((q, n) => {
            const m = respostas[q.id];
            const st = !m ? 'branco' : m === q.gabarito ? 'ok' : 'nok';
            if (filtroRes === 'duvida' ? !duvidas.includes(q.id) : filtroRes !== 'todas' && st !== filtroRes) return null;
            return (
              <li key={q.id}>
                <details>
                  <summary className={`resultado-linha ${st}`}>
                    <span className="mono">{String(n + 1).padStart(2, '0')}</span>
                    <span className="resultado-assunto">{q.assunto}</span>
                    <span className="mono">
                      {m ?? '—'} / {q.gabarito}
                    </span>
                  </summary>
                  <QuestaoCard
                    q={q}
                    posicao={q.disciplina}
                    marcada={m ?? null}
                    revelar
                    onMarcar={() => undefined}
                    marcadaRevisar={props.revisar.includes(q.id)}
                    onRevisar={() => props.onRevisar(q.id)}
                    onAnular={() => props.onAnular(q.id)}
                  />
                </details>
              </li>
            );
          })}
        </ol>
        {(() => {
          const erradas = prova.filter((q) => respostas[q.id] && respostas[q.id] !== q.gabarito);
          if (!erradas.length) return null;
          return (
            <button
              className="btn btn-sec"
              onClick={() => {
                setProva(embaralhar(erradas));
                setEstiloProva(false);
                setRespostas({});
                setDuvidas([]);
                setFiltroRes('todas');
                setI(0);
                setEncerrado(false);
                setFim(Date.now() + Math.max(5, erradas.length * 2) * 60000);
                setAgora(Date.now());
              }}
            >
              Refazer as {erradas.length} que errei
            </button>
          );
        })()}
        <button className="btn" onClick={() => setProva(null)}>
          Novo simulado
        </button>
      </section>
    );
  }

  const q = prova[i];
  const mm = String(Math.floor(restante / 60)).padStart(2, '0');
  const ss = String(restante % 60).padStart(2, '0');
  return (
    <section className="coluna">
      <div className="barra-simulado">
        {restante > 0 && restante <= 300 && (
          <span className="aviso-tempo" role="status">Faltam {Math.ceil(restante / 60)} min: confira as em branco e as com dúvida</span>
        )}
        <span className={`relogio mono ${restante < 300 ? 'urgente' : ''}`} role="timer" aria-label="Tempo restante">
          {mm}:{ss}
        </span>
        <div className="mapa" aria-label="Mapa de questões">
          {prova.map((p, n) => (
            <button
              key={p.id}
              className={`mapa-item ${respostas[p.id] ? 'feita' : ''} ${n === i ? 'atual' : ''} ${duvidas.includes(p.id) ? 'duvida' : ''}`}
              onClick={() => setI(n)}
              aria-label={`Ir para questão ${n + 1}${duvidas.includes(p.id) ? ' (com dúvida)' : ''}`}
            >
              {n + 1}
            </button>
          ))}
        </div>
        <span className="nota mapa-contagem" aria-live="polite">{Object.keys(respostas).length}/{prova.length} respondidas</span>
        <button className="btn btn-sec" onClick={entregar}>
          Entregar
        </button>
        <button
          className="link perigo"
          onClick={() => confirm('Descartar esta prova? Nada dela vai para o desempenho nem para o ranking.') && setProva(null)}
        >
          Descartar
        </button>
      </div>
      <QuestaoCard
        q={q}
        posicao={`${i + 1} de ${prova.length}`}
        marcada={respostas[q.id] ?? null}
        revelar={false}
        onMarcar={(l) => setRespostas((r) => ({ ...r, [q.id]: l }))}
        marcadaRevisar={props.revisar.includes(q.id)}
        onRevisar={() => props.onRevisar(q.id)}
      />
      <button className={`link marcar-duvida ${duvidas.includes(q.id) ? 'ativa' : ''}`} aria-pressed={duvidas.includes(q.id)} onClick={() => alternarDuvida(q.id)}>
        {duvidas.includes(q.id) ? '? Com dúvida (toque para tirar)' : '? Marcar dúvida para voltar depois'}
      </button>
      {respostas[q.id] && q.alternativas.length === 2 && q.alternativas[0].texto === 'Certo' && (
        <button className="link deixar-branco" onClick={() => setRespostas((r) => { const n = { ...r }; delete n[q.id]; return n; })}>
          Deixar em branco (na Cebraspe, errar tira um ponto; branco vale zero)
        </button>
      )}
      <p className="nota atalhos">Atalhos: tecle a letra para marcar (C ou E no Certo/Errado), ? marca dúvida e ← → trocam de questão.</p>
      <div className="navegacao">
        <button className="btn btn-sec" onClick={() => setI(i - 1)} disabled={i === 0}>
          Anterior
        </button>
        {i < prova.length - 1 ? (
          <button className="btn" onClick={() => setI(i + 1)}>
            Próxima
          </button>
        ) : (
          <button className="btn" onClick={entregar}>
            Entregar simulado
          </button>
        )}
      </div>
    </section>
  );
}

/* ---------- Desempenho ---------- */

function diaChave(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Dias seguidos com pelo menos uma resposta, contando até hoje (ou ontem, se hoje ainda não estudou). */
function sequencia(historico: Resposta[]) {
  const dias = new Set(historico.map((h) => diaChave(h.em)));
  const d = new Date();
  if (!dias.has(diaChave(d.getTime()))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (dias.has(diaChave(d.getTime()))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

function agrupar(historico: Resposta[], porId: Map<string, Questao>, chave: (q: Questao) => string) {
  const m = new Map<string, { nome: string; t: number; a: number }>();
  historico.forEach((h) => {
    const q = porId.get(h.id);
    if (!q) return;
    const k = chave(q);
    const g = m.get(k) ?? { nome: k, t: 0, a: 0 };
    g.t++;
    if (h.certa) g.a++;
    m.set(k, g);
  });
  return Array.from(m.values());
}

function Desempenho({
  questoes,
  historico,
  provas,
  onLimpar,
  onExcluir,
  onAnular,
  anuladas,
  revisar,
  onRevisar,
}: {
  questoes: Questao[];
  historico: Resposta[];
  provas: ProvaFeita[];
  onLimpar: () => void;
  onExcluir: (em: number) => void;
  onAnular: (id: string) => void;
  anuladas: Set<string>;
  revisar: string[];
  onRevisar: (id: string) => void;
}) {
  const porId = useMemo(() => new Map(questoes.map((q) => [q.id, q])), [questoes]);
  const [periodo, setPeriodo] = useState<7 | 30 | 0>(0);
  const [aberta, setAberta] = useState<number | null>(null);
  const provaAberta = provas.find((p) => p.em === aberta);
  // Questões da prova aberta: todas as que caíram (provas novas guardam a lista) ou, nas antigas, as respondidas.
  const questoesAbertas = provaAberta
    ? (provaAberta.ids ?? historico.filter((h) => h.simulado && h.em === provaAberta.em).map((h) => h.id))
        .map((id) => porId.get(id))
        .filter((q): q is Questao => !!q)
    : [];
  const hist = useMemo(() => {
    const desde = periodo ? Date.now() - periodo * 86400000 : 0;
    return historico.filter((h) => h.em >= desde);
  }, [historico, periodo]);
  const acertos = hist.filter((h) => h.certa).length;
  const unicas = new Set(hist.map((h) => h.id)).size;

  const disciplinas = useMemo(() => agrupar(hist, porId, (q) => q.disciplina).sort((x, y) => y.t - x.t), [hist, porId]);
  const bancas = useMemo(() => agrupar(hist, porId, (q) => q.banca).sort((x, y) => y.t - x.t), [hist, porId]);
  const assuntos = useMemo(
    () => agrupar(hist, porId, (q) => `${q.assunto}|${q.disciplina}`).sort((x, y) => pct(x.a, x.t) - pct(y.a, y.t) || y.t - x.t),
    [hist, porId]
  );

  const dias = useMemo(() => {
    const lista: { rotulo: string; t: number; a: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const k = diaChave(d.getTime());
      const doDia = historico.filter((h) => diaChave(h.em) === k);
      lista.push({ rotulo: String(d.getDate()), t: doDia.length, a: doDia.filter((h) => h.certa).length });
    }
    return lista;
  }, [historico]);
  const maxDia = Math.max(1, ...dias.map((d) => d.t));
  const hoje = dias[dias.length - 1];

  if (!historico.length) {
    return (
      <Vazio
        titulo="Seu desempenho aparece aqui"
        texto="Responda algumas questões e você verá a taxa de acerto por disciplina e por assunto, a evolução dos últimos dias e sua sequência de estudo."
      />
    );
  }

  return (
    <section className="coluna estreita">
      <div className="edital-topo">
        <p className="sobretitulo">Desempenho</p>
        <div className="segmentado periodo" role="radiogroup" aria-label="Período">
          {(
            [
              [7, '7 dias'],
              [30, '30 dias'],
              [0, 'Tudo'],
            ] as const
          ).map(([v, r]) => (
            <label key={v} className="chip">
              <input type="radio" name="periodo" checked={periodo === v} onChange={() => setPeriodo(v)} />
              {r}
            </label>
          ))}
        </div>
      </div>

      <div className="numeros numeros-4">
        <div>
          <span className="numero">{pct(acertos, hist.length)}%</span>
          <span className="rotulo">de acerto</span>
        </div>
        <div>
          <span className="numero">{hist.length}</span>
          <span className="rotulo">resolvidas</span>
        </div>
        <div>
          <span className="numero">{acertos}</span>
          <span className="rotulo">acertos</span>
        </div>
        <div>
          <span className="numero">{sequencia(historico)}</span>
          <span className="rotulo">dias seguidos</span>
        </div>
      </div>
      <p className="nota resumo">
        {unicas} questões diferentes · {hist.length - acertos} erros · hoje: {hoje.t} {hoje.t === 1 ? 'questão' : 'questões'}
        {hoje.t > 0 && `, ${pct(hoje.a, hoje.t)}% de acerto`}
      </p>

      <div className="pizzas">
        <Pizza
          titulo="Acertos x erros"
          fatias={[
            { nome: 'Certas', valor: acertos, cor: 'var(--ok)' },
            { nome: 'Erradas', valor: hist.length - acertos, cor: 'var(--nok)' },
          ]}
          centro={`${pct(acertos, hist.length)}%`}
          sub="de acerto"
        />
        <Pizza
          titulo="Onde você estudou"
          fatias={disciplinas.slice(0, 5).map((g, i) => ({ nome: g.nome, valor: g.t, cor: CORES_PIZZA[i] }))
            .concat(disciplinas.length > 5 ? [{ nome: 'Outras', valor: disciplinas.slice(5).reduce((s, g) => s + g.t, 0), cor: CORES_PIZZA[5] }] : [])}
          centro={String(hist.length)}
          sub="questões"
        />
      </div>

      <h2 className="subtitulo">
        Acerto por matéria <span className="nota">verde 70%+, amarelo 50–69%, vermelho abaixo de 50%</span>
      </h2>
      <div className="aneis">
        {disciplinas.map((g) => (
          <Anel key={g.nome} nome={g.nome} a={g.a} t={g.t} />
        ))}
      </div>

      {provas.length > 0 && (
        <>
          <h2 className="subtitulo">
            Provas e simulados <span className="nota">{provas.length} entregues</span>
          </h2>
          <ol className="historico">
            {provas
              .slice()
              .reverse()
              .map((p) => (
                <li key={p.em} className={p.nota * 2 >= p.max ? 'ok' : 'nok'}>
                  <span className="mono">{p.estilo ? `${p.nota} pts` : `${pct(p.acertos, p.total)}%`}</span>
                  <span className="historico-texto">
                    {p.estilo ? 'Prova no estilo da banca' : 'Simulado livre'} · {p.acertos}/{p.total} acertos
                    {p.respondidas < p.total && ` · ${p.total - p.respondidas} em branco`}
                    {p.anuladas?.length ? ` · ${p.anuladas.length} anulada${p.anuladas.length > 1 ? 's' : ''} (ponto devolvido)` : ''}
                    {p.materias && (
                      <span className="nota prova-materias">
                        {p.materias.map((m) => `${m.nome} ${m.a}/${m.total}`).join(' · ')}
                      </span>
                    )}
                  </span>
                  <time className="nota">{new Date(p.em).toLocaleDateString('pt-BR')}</time>
                  <span className="prova-acoes">
                    <button className="link" onClick={() => setAberta(aberta === p.em ? null : p.em)}>
                      {aberta === p.em ? 'Fechar' : 'Ver questões'}
                    </button>
                  <button
                    className="link perigo"
                    onClick={() =>
                      confirm('Excluir esta prova? A nota e as respostas dela saem do desempenho e do ranking.') && onExcluir(p.em)
                    }
                  >
                    Excluir
                  </button>
                  </span>
                </li>
              ))}
          </ol>
          {provaAberta && (
            <section className="prova-aberta" aria-label="Questões da prova">
              <div className="prova-aberta-topo">
                <h3 className="subtitulo">
                  Prova de {new Date(provaAberta.em).toLocaleDateString('pt-BR')}{' '}
                  <span className="nota">
                    {provaAberta.ids ? `${questoesAbertas.length} questões` : 'só as respondidas (as em branco não ficaram guardadas nesta prova)'}
                  </span>
                </h3>
                <button className="btn btn-sec" onClick={() => setAberta(null)}>
                  Fechar
                </button>
              </div>
              {questoesAbertas.map((q, n) => {
                const m = historico.find((h) => h.em === provaAberta.em && h.id === q.id)?.marcada || null;
                const anulada = anuladas.has(q.id);
                return (
                  <details key={q.id} className="prova-aberta-item">
                    <summary className={`resultado-linha ${anulada ? 'anulada' : !m ? 'branco' : m === q.gabarito ? 'ok' : 'nok'}`}>
                      <span className="mono">{String(n + 1).padStart(2, '0')}</span>
                      <span className="resultado-assunto">
                        {q.disciplina} · {q.assunto}
                        {anulada && <span className="tag tag-fraca">anulada</span>}
                      </span>
                      <span className="mono">
                        {m ?? '—'} / {q.gabarito}
                      </span>
                    </summary>
                    <QuestaoCard
                      q={q}
                      posicao={q.disciplina}
                      marcada={m}
                      revelar
                      onMarcar={() => undefined}
                      marcadaRevisar={revisar.includes(q.id)}
                      onRevisar={() => onRevisar(q.id)}
                      onAnular={anulada ? undefined : () => onAnular(q.id)}
                    />
                  </details>
                );
              })}
            </section>
          )}
        </>
      )}

      <h2 className="subtitulo">Últimos 14 dias</h2>
      <div className="grafico" role="img" aria-label={`Questões por dia: ${dias.map((d) => d.t).join(', ')}`}>
        {dias.map((d, i) => (
          <div key={i} className="grafico-col" title={`${d.t} questões, ${d.a} acertos`}>
            <div className="grafico-barra" style={{ height: `${(d.t / maxDia) * 100}%` }}>
              <span style={{ height: `${pct(d.a, d.t)}%` }} />
            </div>
            <span className="mono grafico-rotulo">{d.rotulo}</span>
          </div>
        ))}
      </div>
      <p className="nota legenda">
        <span className="legenda-cor certo" /> acertos <span className="legenda-cor total" /> total do dia
      </p>

      <MapaDias historico={historico} />

      <h2 className="subtitulo">Por disciplina</h2>
      <ul className="assuntos">
        {disciplinas.map((g) => (
          <LinhaBarra key={g.nome} titulo={g.nome} a={g.a} t={g.t} />
        ))}
      </ul>

      <h2 className="subtitulo">
        Por banca <span className="nota">cada banca cobra de um jeito</span>
      </h2>
      <ul className="assuntos">
        {bancas.map((g) => (
          <LinhaBarra key={g.nome} titulo={g.nome} a={g.a} t={g.t} />
        ))}
      </ul>

      <h2 className="subtitulo">
        Por assunto <span className="nota">do mais fraco ao mais forte</span>
      </h2>
      <ul className="assuntos">
        {assuntos.map((g) => {
          const [assunto, disciplina] = g.nome.split('|');
          return <LinhaBarra key={g.nome} titulo={assunto} sub={disciplina} a={g.a} t={g.t} />;
        })}
      </ul>

      <h2 className="subtitulo">Histórico recente</h2>
      <ol className="historico">
        {historico
          .slice(-15)
          .reverse()
          .map((h, n) => {
            const q = porId.get(h.id);
            return (
              <li key={h.em + h.id + n} className={h.certa ? 'ok' : 'nok'}>
                <span className="mono">{h.certa ? 'certa' : 'errada'}</span>
                <span className="historico-texto">
                  {q ? `${q.prova} · Q${q.numero} · ${q.assunto}` : h.id}
                  {h.simulado && <span className="tag tag-fraca">simulado</span>}
                </span>
                <time className="nota">{new Date(h.em).toLocaleDateString('pt-BR')}</time>
              </li>
            );
          })}
      </ol>
      <button className="link perigo" onClick={() => confirm('Apagar todo o histórico deste navegador?') && onLimpar()}>
        Apagar histórico
      </button>
    </section>
  );
}

const CORES_PIZZA = ['#2f7d5b', '#c9822b', '#3b6ea8', '#b04a4a', '#7a5ba8', '#8a8478'];

/** Gráfico de pizza (rosca) em SVG, com legenda. */
/** Mapa de calor das últimas 12 semanas: cada quadrado é um dia, mais escuro = mais questões. */
function MapaDias({ historico }: { historico: Resposta[] }) {
  const porDia = new Map<string, number>();
  historico.forEach((h) => { const k = diaChave(h.em); porDia.set(k, (porDia.get(k) ?? 0) + 1); });
  const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
  const inicio = new Date(hoje); inicio.setDate(inicio.getDate() - 83 - inicio.getDay());
  const dias: { k: string; n: number; d: Date }[] = [];
  for (const d = new Date(inicio); d <= hoje; d.setDate(d.getDate() + 1)) { const k = diaChave(d.getTime()); dias.push({ k, n: porDia.get(k) ?? 0, d: new Date(d) }); }
  const max = Math.max(1, ...dias.map((x) => x.n));
  const estudados = dias.filter((x) => x.n).length;
  const nivel = (n: number) => (!n ? 0 : n / max > 0.66 ? 4 : n / max > 0.33 ? 3 : n / max > 0.1 ? 2 : 1);
  return (
    <>
      <h2 className="subtitulo">Dias de estudo <span className="nota">{estudados} nas últimas 12 semanas</span></h2>
      <div className="mapa-dias" role="img" aria-label={`${estudados} dias com estudo nas últimas 12 semanas`}>
        {dias.map((x) => <i key={x.k} className={`n${nivel(x.n)}`} title={`${x.d.toLocaleDateString('pt-BR')}: ${x.n} questões`} />)}
      </div>
    </>
  );
}

function Pizza({
  titulo,
  fatias,
  centro,
  sub,
}: {
  titulo: string;
  fatias: { nome: string; valor: number; cor: string }[];
  centro: string;
  sub: string;
}) {
  const total = fatias.reduce((s, f) => s + f.valor, 0) || 1;
  const r = 15.9155; // circunferência 100
  let acumulado = 0;
  return (
    <figure className="pizza">
      <figcaption className="rotulo">{titulo}</figcaption>
      <svg viewBox="0 0 42 42" role="img" aria-label={fatias.map((f) => `${f.nome}: ${pct(f.valor, total)}%`).join(', ')}>
        <circle cx="21" cy="21" r={r} fill="none" stroke="var(--linha)" strokeWidth="7" />
        {fatias.map((f) => {
          const p = (f.valor / total) * 100;
          const el = (
            <circle
              key={f.nome}
              cx="21"
              cy="21"
              r={r}
              fill="none"
              stroke={f.cor}
              strokeWidth="7"
              strokeDasharray={`${Math.max(0, p - (fatias.filter((x) => x.valor).length > 1 ? 1 : 0))} ${100 - p + (fatias.filter((x) => x.valor).length > 1 ? 1 : 0)}`}
              strokeDashoffset={25 - acumulado}
            />
          );
          acumulado += p;
          return el;
        })}
        <text x="21" y="22" textAnchor="middle" className="pizza-centro">
          {centro}
        </text>
        <text x="21" y="27" textAnchor="middle" className="pizza-sub">
          {sub}
        </text>
      </svg>
      <ul className="pizza-legenda">
        {fatias.map((f) => (
          <li key={f.nome}>
            <span className="legenda-cor" style={{ background: f.cor }} />
            <span className="pizza-nome">{f.nome}</span>
            <span className="mono nota">{f.valor} · {pct(f.valor, total)}%</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

const corTaxa = (p: number) => (p >= 70 ? 'var(--ok)' : p >= 50 ? '#d19a2a' : 'var(--nok)');

/** Anel de porcentagem de acerto de uma matéria. */
function Anel({ nome, a, t }: { nome: string; a: number; t: number }) {
  const p = pct(a, t);
  return (
    <figure className="anel">
      <svg viewBox="0 0 42 42" role="img" aria-label={`${nome}: ${p}% de acerto`}>
        <circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--linha)" strokeWidth="4" />
        <circle
          cx="21"
          cy="21"
          r="15.9155"
          fill="none"
          stroke={corTaxa(p)}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${p} ${100 - p}`}
          strokeDashoffset="25"
          className="anel-arco"
        />
        <text x="21" y="23.6" textAnchor="middle" className="anel-pct">
          {p}%
        </text>
      </svg>
      <figcaption>
        <span className="anel-nome">{nome}</span>
        <span className="nota mono">
          {a}/{t} certas
        </span>
      </figcaption>
    </figure>
  );
}

function LinhaBarra({ titulo, sub, a, t }: { titulo: string; sub?: string; a: number; t: number }) {
  const p = pct(a, t);
  return (
    <li>
      <div className="assunto-linha">
        <span>
          {titulo} {sub && <span className="nota">{sub}</span>}
        </span>
        <span className="mono">
          {a}/{t} · {p}%
        </span>
      </div>
      <div className="barra" aria-hidden>
        <span style={{ width: `${p}%` }} className={p < 50 ? 'fraca' : ''} />
      </div>
    </li>
  );
}

/* ---------- Revisar ---------- */

/** Só a conta do Kauã (dono das anotações no Trello) vê essas dúvidas. */
const duvidasDaConta = () => (/^kaua/.test(contaSalva()?.usuario ?? '') ? DUVIDAS_TRELLO : []);

/** Pontos marcados como dúvida no Trello "Aulas: Planejamento ace" (lista REVISÃO DIÁRIA), lidos em 30/10/2026. */
const DUVIDAS_TRELLO = [
  { assunto: 'Focal, perifocal e UBV', disciplina: 'Específicos ACE', nota: 'errou 4x. UBV fica no ar, sem efeito residual.' },
  { assunto: 'Indicadores', disciplina: 'Saúde Pública', nota: 'letalidade × mortalidade, coorte × caso-controle (errou 3x).' },
  { assunto: 'LIRAa, IIP e Breteau', disciplina: 'Específicos ACE', nota: 'faixas do IIP: <1 satisfatório, 1–3,9 alerta, ≥4 risco.' },
  { assunto: 'Subordinação', disciplina: 'Português', nota: 'pendente: deixou as subordinadas em branco no Bloco 3.' },
  { assunto: 'Concordância nominal', disciplina: 'Português', nota: 'ANEXO / MEIO / MEIA / MESMO (errou 4x).' },
  { assunto: 'Concordância verbal', disciplina: 'Português', nota: 'núcleo do sujeito: "A equipe de agentes REALIZOU" (errou 3x).' },
  { assunto: 'Colocação pronominal', disciplina: 'Português', nota: 'palavra atrativa puxa o pronome (errou 3x).' },
  { assunto: 'Regência', disciplina: 'Português', nota: 'assistir, preferir, aspirar, chegar, obedecer (errou 3x).' },
  { assunto: 'Interpretação de texto', disciplina: 'Português', nota: 'LER O COMANDO: correta × falsa × EXCETO (custou 6 questões).' },
  { assunto: 'Topologias de rede', disciplina: 'Informática', nota: 'estrela = switch no centro (errou 3x).' },
  { assunto: 'Autores paraibanos', disciplina: 'Conhecimentos Gerais', nota: 'Lins, Américo, Augusto, Ariano (errou 3x).' },
  { assunto: 'Dados de Cuité', disciplina: 'Conhecimentos Gerais', nota: 'cerca de 3 das 5 questões de Gerais caem sobre o município (IBGE).' },
];

/** Abre uma página para imprimir/salvar em PDF com as questões que a pessoa errou por último, com gabarito e comentário. */
function cadernoDeErros(questoes: Questao[], historico: Resposta[]) {
  const ultima = new Map<string, Resposta>();
  historico.forEach((h) => ultima.set(h.id, h));
  const porId = new Map(questoes.map((q) => [q.id, q]));
  const erradas = [...ultima.values()].filter((r) => !r.certa && porId.has(r.id)).map((r) => ({ q: porId.get(r.id)!, marcada: r.marcada }));
  erradas.sort((a, b) => a.q.disciplina.localeCompare(b.q.disciplina) || a.q.assunto.localeCompare(b.q.assunto));
  const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
  const corpo = erradas
    .map(({ q, marcada }, i) => `<section><p class="m">${i + 1}. ${esc(q.disciplina)} · ${esc(q.assunto)} · ${esc(q.banca)} ${q.ano}</p>
${q.enunciado ? `<div>${md(q.enunciado)}</div>` : ''}<p><b>${md(q.comando)}</b></p>
<ol type="A">${q.alternativas.map((a) => `<li class="${a.letra === q.gabarito ? 'ok' : a.letra === marcada ? 'nok' : ''}">${md(a.texto)}</li>`).join('')}</ol>
<p>Você marcou <b>${marcada}</b> · Gabarito <b>${q.gabarito}</b></p>${q.comentario ? `<p class="c">${md(q.comentario)}</p>` : ''}${q.macete ? `<p class="c">💡 ${esc(q.macete)}</p>` : ''}</section>`)
    .join('');
  const w = window.open('', '_blank');
  if (!w) return alert('Libere as janelas pop-up para baixar o caderno.');
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Caderno de erros · Aprovô</title><style>
body{font:14px/1.5 system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;color:#1d1a16}section{border-top:1px solid #ccc;padding:10px 0;break-inside:avoid}
.m{font-size:12px;color:#666}.ok{color:#1b5e20;font-weight:600}.nok{color:#b71c1c;text-decoration:line-through}.c{background:#f0eff4;padding:8px;border-radius:6px}img{max-width:100%}
</style></head><body><h1>Caderno de erros</h1><p>${erradas.length} questões que você errou da última vez. Gerado pelo Aprovô em ${new Date().toLocaleDateString('pt-BR')}.</p>${corpo}
<script>setTimeout(()=>print(),400)</script></body></html>`);
  w.document.close();
}

/** Todas as anotações feitas nas questões, com busca. */
function MeuCaderno({ porId }: { porId: Map<string, Questao> }) {
  const [busca, setBusca] = useState('');
  const [aberto, setAberto] = useState(false);
  const notas = useMemo(() => Object.entries(lerNotas()).filter(([id]) => porId.has(id)), [porId, aberto]);
  if (!notas.length) return null;
  const sa = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const filtradas = notas.filter(([id, n]) => { const q = porId.get(id)!; return !busca || sa(`${n} ${q.disciplina} ${q.assunto} ${q.comando}`).includes(sa(busca)); });
  return (
    <details className="caderno" open={aberto} onToggle={(e) => setAberto((e.target as HTMLDetailsElement).open)}>
      <summary><strong>📒 Meu caderno</strong> <span className="nota">{notas.length} {notas.length === 1 ? 'anotação' : 'anotações'}</span></summary>
      <input className="caderno-busca" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar nas anotações, matéria ou questão" aria-label="Buscar no caderno" />
      <ul className="caderno-lista">
        {filtradas.map(([id, n]) => {
          const q = porId.get(id)!;
          const cmd = q.comando.replace(/<[^>]+>|\*\*Item:\*\*/g, '').replace(/\s+/g, ' ').trim();
          return (
            <li key={id}>
              <p className="rotulo">{q.disciplina} · {q.prova}</p>
              <p className="caderno-nota">{n}</p>
              <p className="nota">{cmd.length > 180 ? '…' + cmd.slice(-180) : cmd} <strong>Gabarito: {q.gabarito}</strong></p>
            </li>
          );
        })}
        {!filtradas.length && <li className="nota">Nada encontrado.</li>}
      </ul>
      <button
        className="link"
        onClick={() => {
          const txt = filtradas.map(([id, n]) => { const q = porId.get(id)!; return `${q.disciplina} · ${q.prova}
Anotação: ${n}
Questão: ${q.comando.replace(/<[^>]+>|\*\*/g, '').replace(/\s+/g, ' ').trim()}
${q.alternativas.length > 2 ? q.alternativas.map((a) => `${a.letra}) ${a.texto.replace(/<[^>]+>/g, '')}`).join('\n') + '\n' : ''}
Gabarito: ${q.gabarito}
`; }).join('\n');
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([`Meu caderno · Aprovô (${new Date().toLocaleDateString('pt-BR')})

${txt}`], { type: 'text/plain;charset=utf-8' }));
          a.download = 'meu-caderno-aprovo.txt';
          a.click();
          URL.revokeObjectURL(a.href);
        }}
      >
        ⬇ Baixar {filtradas.length === notas.length ? 'o caderno' : `as ${filtradas.length} filtradas`} (.txt)
      </button>
    </details>
  );
}

function Revisar(props: {
  questoes: Questao[];
  historico: Resposta[];
  anotacoes: Record<string, string>;
  onAnotar: (assunto: string, texto: string) => void;
  onTreinar: (assunto: string) => void;
  revisar: string[];
  onRevisar: (id: string) => void;
  onPraticar: () => void;
}) {
  const lista = props.questoes.filter((q) => props.revisar.includes(q.id));
  const porId = useMemo(() => new Map(props.questoes.map((q) => [q.id, q])), [props.questoes]);

  // Assuntos com erro, do pior para o melhor, com o "o que revisar" e o macete das questões erradas.
  const fracos = useMemo(() => {
    const m = new Map<string, { assunto: string; disciplina: string; t: number; e: number; dicas: Set<string>; resumo: string }>();
    props.historico.forEach((h) => {
      const q = porId.get(h.id);
      if (!q) return;
      const g = m.get(q.assunto) ?? { assunto: q.assunto, disciplina: q.disciplina, t: 0, e: 0, dicas: new Set<string>(), resumo: '' };
      g.t++;
      if (!h.certa) {
        g.e++;
        if (q.revisar) g.dicas.add(q.revisar);
        if (q.macete) g.dicas.add(`Macete: ${q.macete}`);
        if (!g.resumo && q.comentario) g.resumo = q.comentario.replace(/[*_#>`]/g, '').slice(0, 320);
      }
      m.set(q.assunto, g);
    });
    const duvida = (a: string) => duvidasDaConta().some((d) => d.assunto === a);
    duvidasDaConta().forEach((d) => {
      if (!m.has(d.assunto)) m.set(d.assunto, { assunto: d.assunto, disciplina: d.disciplina, t: 0, e: 0, dicas: new Set<string>(), resumo: '' });
      m.get(d.assunto)!.dicas.add(`Do seu Trello: ${d.nota}`);
    });
    // Dúvidas do Trello valem como 2 erros a mais na ordem.
    const peso = (g: { assunto: string; e: number }) => g.e + (duvida(g.assunto) ? 2 : 0);
    return Array.from(m.values())
      .filter((g) => g.e > 0 || duvida(g.assunto))
      .sort((x, y) => peso(y) - peso(x) || y.e / (y.t || 1) - x.e / (x.t || 1));
  }, [props.historico, porId]);

  if (!lista.length && !fracos.length) {
    return (
      <Vazio
        titulo="Nada para revisar ainda"
        texto="Os assuntos em que você errar aparecem aqui, com o que revisar e espaço para suas anotações. Use também a bandeira da questão para guardá-la."
      />
    );
  }
  return (
    <section className="coluna estreita">
      <p className="sobretitulo">Revisar</p>
      <MeuCaderno porId={porId} />
      <Cadernos porId={porId} />
      {fracos.length > 0 && (
        <>
          <h1 className="titulo">Estudar meus erros</h1>
          <p className="lead">Do assunto que você mais erra para o que menos erra. Leia o resumo, veja uma aula e anote: fica salvo na sua conta.</p>
          <button className="btn btn-sec" onClick={() => cadernoDeErros(props.questoes, props.historico)}>
            Baixar caderno de erros (PDF)
          </button>
          <ul className="lista-fracos">
            {fracos.map((g) => (
              <li key={g.assunto}>
                <details>
                  <summary>
                    <span>
                      <span className="lista-titulo">{g.assunto}</span> <span className="nota">{g.disciplina}</span>
                    </span>
                    <span className="mono nota">
                      {duvidasDaConta().some((d) => d.assunto === g.assunto) && <span className="tag tag-fraca">dúvida</span>}{' '}
                      {g.t ? `${g.e} ${g.e === 1 ? 'erro' : 'erros'} · ${pct(g.t - g.e, g.t)}%` : 'ainda sem questões'}
                    </span>
                  </summary>
                  {g.dicas.size > 0 && (
                    <ul className="dicas">
                      {Array.from(g.dicas)
                        .slice(0, 6)
                        .map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                    </ul>
                  )}
                  {g.resumo && (
                    <p className="resumo-assunto">
                      <span className="rotulo">Resumo</span> {g.resumo}
                      {g.resumo.length >= 320 && '…'}
                    </p>
                  )}
                  <div className="links-estudo">
                    <a
                      className="btn btn-sec"
                      href={`https://www.youtube.com/results?search_query=${encodeURIComponent(`${g.assunto} ${g.disciplina} concurso aula`)}`}
                      target="_blank"
                      rel="noopener"
                    >
                      ▶ Aulas no YouTube
                    </a>
                    <a
                      className="btn btn-sec"
                      href={`https://www.google.com/search?q=${encodeURIComponent(`${g.assunto} ${/Específicos|Saúde/.test(g.disciplina) ? 'site:gov.br' : 'resumo'}`)}`}
                      target="_blank"
                      rel="noopener"
                    >
                      {/Específicos|Saúde/.test(g.disciplina) ? 'Fontes oficiais (gov.br)' : 'Resumos para ler'}
                    </a>
                  </div>
                  <label className="campo">
                    <span className="rotulo">Minhas anotações</span>
                    <textarea
                      rows={3}
                      value={props.anotacoes[g.assunto] ?? ''}
                      onChange={(e) => props.onAnotar(g.assunto, e.target.value)}
                      placeholder="O que você não pode esquecer deste assunto…"
                    />
                  </label>
                  <button className="btn btn-sec" onClick={() => props.onTreinar(g.assunto)}>
                    Treinar este assunto
                  </button>
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
      {lista.length > 0 && (
        <>
          <h2 className="subtitulo">
            {lista.length} {lista.length === 1 ? 'questão marcada' : 'questões marcadas'}
          </h2>
          <button className="btn" onClick={props.onPraticar}>
            Refazer as marcadas
          </button>
        </>
      )}
      <ul className="lista-revisar">
        {lista.map((q) => (
          <li key={q.id}>
            <div>
              <span className="mono nota">{q.prova} · Q{q.numero}</span>
              <p className="lista-titulo">{q.assunto}</p>
              <p className="nota">{q.disciplina}</p>
            </div>
            <button className="link" onClick={() => props.onRevisar(q.id)}>
              Remover
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- Peças ---------- */

/** Área de cada matéria, para agrupar o filtro (com as provas da Cebraspe passaram de 100 matérias). */
const AREAS: [string, RegExp][] = [
  ['Básicas', /portugu|raciocínio|lógic|informática|atualidades|conhecimentos (gerais|básicos)|matemática|inglês|espanhol|redação/i],
  ['Direito', /direito|legisla|previd|seguridade|processual|ética|administrativo/i],
  ['Saúde', /saúde|sus|acs|ace|enferm|medic|médic|odonto|dent|nutri|farm|fisio|fono|psic|psiq|cardio|clínica|dermato|endocrino|gineco|pediatr|fisiatr|bioquím|terap|veterin|serviço social|assistente social|biolog|biólog|radiolog|ortopéd|ciências da natureza/i],
  ['Engenharia e exatas', /engenh|arquitet|edifica|estatíst|físic|segurança do trabalho|químic|geolog|minera|eletro|mecatr|atuarial/i],
  ['Educação e comunicação', /pedagog|educa|comunica|jornal|redat|revisor|editor|linguagens|humanas|geograf|antropolog|arqueolog|museólog|desenhista|desportivo/i],
  ['Tecnologia', /sistemas|banco de dados|suporte|program|computa|tecnologia/i],
  ['Gestão e contas', /contab|contador|bancári|caixa|vendas|economi|orçamento|controle|auditor|administra|gestão|secretári|arquiv|bibliotec/i],
];
const areaDe = (m: string) => (/^professor|pedagog/i.test(m) ? 'Educação e comunicação' : undefined) ?? AREAS.find(([, r]) => r.test(m))?.[0] ?? 'Outras';

/** Resumo dos últimos 7 dias, com botão para mandar no WhatsApp (ou no compartilhar do celular). */
function ResumoSemana({ historico, questoes }: { historico: Resposta[]; questoes: Questao[] }) {
  const desde = Date.now() - 7 * 86400_000;
  const sem = historico.filter((h) => h.em >= desde);
  if (sem.length < 5) return null;
  const certas = sem.filter((h) => h.certa).length;
  const dias = new Set(sem.map((h) => diaChave(h.em))).size;
  const disc = new Map(questoes.map((q) => [q.id, q.disciplina]));
  const por = new Map<string, { a: number; t: number }>();
  sem.forEach((h) => {
    const d = disc.get(h.id);
    if (!d) return;
    const v = por.get(d) ?? { a: 0, t: 0 };
    por.set(d, { a: v.a + (h.certa ? 1 : 0), t: v.t + 1 });
  });
  const validas = [...por.entries()].filter(([, v]) => v.t >= 3).sort((x, y) => y[1].a / y[1].t - x[1].a / x[1].t);
  const melhor = validas[0]?.[0];
  const pior = validas.length > 1 ? validas[validas.length - 1][0] : undefined;
  const texto = `Minha semana no Aprovô: ${sem.length} questões, ${pct(certas, sem.length)}% de acerto, ${dias} ${dias === 1 ? 'dia' : 'dias'} de estudo${melhor ? `. Mandei bem em ${melhor}` : ''}. Bora estudar junto?`;
  const compartilhar = () => {
    const url = `${location.origin}/aprovo`;
    if (navigator.share) navigator.share({ title: 'Aprovô', text: texto, url }).catch(() => undefined);
    else window.open(`https://wa.me/?text=${encodeURIComponent(`${texto} ${url}`)}`, '_blank');
  };
  return (
    <section className="coluna estreita resumo-semana">
      <p className="sobretitulo">Sua semana</p>
      <div className="resumo-numeros">
        <span><strong className="mono">{sem.length}</strong> questões</span>
        <span><strong className="mono">{pct(certas, sem.length)}%</strong> de acerto</span>
        <span><strong className="mono">{dias}</strong> {dias === 1 ? 'dia' : 'dias'} de estudo</span>
      </div>
      {(melhor || pior) && (
        <p className="nota">
          {melhor && <>Ponto forte: <strong>{melhor}</strong>. </>}
          {pior && <>Foque em: <strong>{pior}</strong>.</>}
        </p>
      )}
      <button className="btn btn-sec" onClick={compartilhar}>Compartilhar minha semana</button>
    </section>
  );
}

function Select(props: { rotulo: string; valor: string; opcoes: string[]; onChange: (v: string) => void; vazio?: string; agrupar?: boolean }) {
  if (props.agrupar && props.opcoes.length > 25) {
    const grupos = new Map<string, string[]>();
    for (const o of props.opcoes) grupos.set(areaDe(o), [...(grupos.get(areaDe(o)) ?? []), o]);
    const ordem = [...AREAS.map(([a]) => a), 'Outras'].filter((a) => grupos.has(a));
    return (
      <label className="campo">
        <span className="rotulo">{props.rotulo}</span>
        <select value={props.valor} onChange={(e) => props.onChange(e.target.value)}>
          <option value="">{props.vazio ?? 'Todos'}</option>
          {ordem.map((a) => (
            <optgroup key={a} label={a}>
              {grupos.get(a)!.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
    );
  }
  return (
    <label className="campo">
      <span className="rotulo">{props.rotulo}</span>
      <select value={props.valor} onChange={(e) => props.onChange(e.target.value)}>
        <option value="">{props.vazio ?? 'Todos'}</option>
        {props.opcoes.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}

function Segmentado(props: { rotulo: string; valores: number[]; valor: number; onChange: (v: number) => void }) {
  return (
    <fieldset className="campo">
      <legend className="rotulo">{props.rotulo}</legend>
      <div className="segmentado">
        {props.valores.map((v) => (
          <label key={v} className="chip">
            <input type="radio" name={props.rotulo} checked={props.valor === v} onChange={() => props.onChange(v)} />
            {v}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Vazio({ titulo, texto, acao }: { titulo: string; texto: string; acao?: JSX.Element }) {
  return (
    <section className="vazio">
      <h2 className="subtitulo">{titulo}</h2>
      <p>{texto}</p>
      {acao}
    </section>
  );
}

function Carregando() {
  return (
    <div className="carregando" aria-busy="true" aria-label="Carregando questões">
      <span />
      <span />
      <span />
    </div>
  );
}

const svg = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
const IconPen = () => <svg {...svg}><path d="M4 20h4L19 9l-4-4L4 16v4z" /><path d="M14 6l4 4" /></svg>;
const IconClock = () => <svg {...svg}><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2.5M9 2h6" /></svg>;
const IconChart = () => <svg {...svg}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>;
const IconFlag = () => <svg {...svg}><path d="M5 21V4h11l-2 4 2 4H5" /></svg>;
const IconFilter = () => <svg {...svg}><path d="M3 5h18M6 12h12M10 19h4" /></svg>;
const IconDoc = () => <svg {...svg}><path d="M6 2h9l5 5v15H6z" /><path d="M14 2v6h6M9 13h8M9 17h6" /></svg>;
const IconSpark = () => <svg {...svg}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6" /></svg>;
const IconBook = () => <svg {...svg}><path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z" /></svg>;
const IconTheme = () => <svg {...svg}><path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" /></svg>;


// Aluno avisa que a questão tem gabarito, enunciado ou imagem com problema; vai para /api/reportar.
function ReportarErro({ id }: { id: string }) {
  const [estado, setEstado] = useState<'' | 'aberto' | 'enviado'>('');
  const [motivo, setMotivo] = useState('Gabarito errado');
  const [texto, setTexto] = useState('');
  if (estado === 'enviado') return <p className="nota">Obrigado! Vamos conferir esta questão.</p>;
  if (!estado) return <button className="link reportar" onClick={() => setEstado('aberto')}>Reportar erro na questão</button>;
  return (
    <form className="reportar-form" onSubmit={(e) => {
      e.preventDefault();
      fetch('/api/reportar', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${contaSalva()?.token ?? ''}` }, body: JSON.stringify({ id, motivo, texto }) }).catch(() => undefined);
      setEstado('enviado');
    }}>
      <select value={motivo} onChange={(e) => setMotivo(e.target.value)} aria-label="Tipo de problema">
        {['Gabarito errado', 'Questão anulada', 'Enunciado incompleto', 'Imagem ou tabela faltando', 'Outro'].map((m) => <option key={m}>{m}</option>)}
      </select>
      <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={400} placeholder="Detalhe (opcional)" aria-label="Detalhe" />
      <button className="btn btn-sec">Enviar</button>
    </form>
  );
}

// Cadernos com nome (ex.: "Crase", "Pegadinhas FGV"): guardados em cq:cadernos e sincronizados com a conta.
const lerCadernos = (): Record<string, string[]> => { try { return JSON.parse(localStorage.getItem('cq:cadernos') ?? '{}'); } catch { return {}; } };
const gravarCadernos = (c: Record<string, string[]>) => { try { localStorage.setItem('cq:cadernos', JSON.stringify(c)); } catch { /* sem armazenamento */ } };

function BotaoCaderno({ id }: { id: string }) {
  const [aberto, setAberto] = useState(false);
  const [cads, setCads] = useState(lerCadernos);
  const [novo, setNovo] = useState('');
  const dentro = Object.values(cads).some((l) => l.includes(id));
  const alternar = (nome: string) => {
    const l = cads[nome] ?? [];
    const c = { ...cads, [nome]: l.includes(id) ? l.filter((x) => x !== id) : [...l, id] };
    gravarCadernos(c); setCads(c);
  };
  return (
    <span className="caderno-pop">
      <button className={`icone-btn ${dentro ? 'ativo' : ''}`} title="Guardar em um caderno" aria-expanded={aberto} onClick={() => { setCads(lerCadernos()); setAberto((v) => !v); }}>📁<span className="sr">Guardar em um caderno</span></button>
      {aberto && (
        <span className="caderno-menu" role="dialog" aria-label="Cadernos">
          {Object.keys(cads).map((n) => (
            <label key={n}><input type="checkbox" checked={cads[n].includes(id)} onChange={() => alternar(n)} /> {n} <small>({cads[n].length})</small></label>
          ))}
          <form onSubmit={(e) => { e.preventDefault(); const n = novo.trim().slice(0, 40); if (n) { alternar(n); setNovo(''); } }}>
            <input value={novo} onChange={(e) => setNovo(e.target.value)} placeholder="Novo caderno" aria-label="Nome do novo caderno" />
            <button className="btn btn-sec">Criar</button>
          </form>
        </span>
      )}
    </span>
  );
}

function Cadernos({ porId }: { porId: Map<string, Questao> }) {
  const [cads, setCads] = useState(lerCadernos);
  const lista = Object.entries(cads).map(([n, ids]) => [n, ids.filter((i) => porId.has(i))] as const).filter(([, ids]) => ids.length);
  if (!lista.length) return null;
  return (
    <div className="cadernos">
      <p className="rotulo">📁 Meus cadernos</p>
      <ul>
        {lista.map(([n, ids]) => (
          <li key={n}>
            <span><strong>{n}</strong> <span className="nota">{ids.length} {ids.length === 1 ? 'questão' : 'questões'}</span></span>
            <span>
              <button className="btn btn-sec" onClick={() => window.dispatchEvent(new CustomEvent('aprovo:bloco', { detail: ids }))}>Praticar</button>
              <button className="link" onClick={() => { if (!confirm(`Apagar o caderno "${n}"?`)) return; const c = { ...cads }; delete c[n]; gravarCadernos(c); setCads(c); }}>Apagar</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Questão oficial sem comentário publicado: a IA explica o gabarito (sem contradizê-lo) e lista a base legal.
function ComentarioIA({ q }: { q: Questao }) {
  const [estado, setEstado] = useState<'' | 'carregando' | 'erro'>('');
  const [r, setR] = useState<{ comentario: string; baseLegal: string[] } | null>(null);
  const [erro, setErro] = useState('');
  const limpo = (t: string) => t.replace(/<[^>]+>|\*\*/g, '').replace(/\s+/g, ' ').trim();
  async function pedir() {
    setEstado('carregando');
    try {
      const resp = await fetch('/api/ia', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${contaSalva()?.token ?? ''}` },
        body: JSON.stringify({ acao: 'comentar', banca: q.banca, disciplina: q.disciplina, enunciado: limpo(`${q.enunciado ?? ''} ${q.comando}`), alternativas: q.alternativas.map((a) => `${a.letra}) ${limpo(a.texto)}`).join(' / '), gabarito: q.gabarito }),
      });
      const d = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(d.erro ?? 'A IA não respondeu.');
      setR(d); setEstado('');
    } catch (e) { setErro((e as Error).message); setEstado('erro'); }
  }
  if (r) return (
    <div className="feedback-extra comentario-ia">
      <span className="rotulo">Comentário da IA (confira na lei)</span>
      <p>{r.comentario}</p>
      {r.baseLegal.length > 0 && <p className="nota">Base legal: {r.baseLegal.join(' · ')}</p>}
    </div>
  );
  return (
    <>
      <button className="link" disabled={estado === 'carregando'} onClick={pedir}>{estado === 'carregando' ? 'A IA está comentando…' : '✦ Comentar com IA'}</button>
      {estado === 'erro' && <p className="aviso" role="alert">{erro}</p>}
    </>
  );
}

// Convite para instalar o app na tela inicial (Android/desktop via beforeinstallprompt; iPhone com instrução).
type EventoInstalar = Event & { prompt: () => Promise<void> };
let eventoInstalar: EventoInstalar | null = null;
if (typeof window !== 'undefined') window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); eventoInstalar = e as EventoInstalar; });
function Instalar({ historico }: { historico: number }) {
  const [fechado, setFechado] = useState(() => { try { return !!localStorage.getItem('cq:instalar-fechado'); } catch { return true; } });
  const [, forcar] = useState(0);
  useEffect(() => { const t = setTimeout(() => forcar(1), 1500); return () => clearTimeout(t); }, []);
  const instalado = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone;
  const ios = /iphone|ipad/i.test(navigator.userAgent);
  if (fechado || instalado || historico < 5 || (!eventoInstalar && !ios)) return null;
  const fechar = () => { try { localStorage.setItem('cq:instalar-fechado', '1'); } catch { /* */ } setFechado(true); };
  return (
    <p className="coluna instalar">
      <span>📲 <strong>Tenha o Aprovô na tela inicial.</strong> {ios ? 'No Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início".' : 'Abre como app, mais rápido.'}</span>
      {!ios && <button className="btn" onClick={async () => { await eventoInstalar?.prompt(); fechar(); }}>Instalar</button>}
      <button className="link" onClick={fechar} aria-label="Fechar aviso">Agora não</button>
    </p>
  );
}

// Paywall: qualquer chamada de IA que bater o limite grátis do dia (HTTP 429) abre este aviso com o que o Pro libera.
if (typeof window !== 'undefined' && !(window as { __paywall?: boolean }).__paywall) {
  (window as { __paywall?: boolean }).__paywall = true;
  const f = window.fetch.bind(window);
  window.fetch = async (...a: Parameters<typeof fetch>) => {
    const r = await f(...a);
    const url = String(a[0] instanceof Request ? a[0].url : a[0]);
    if (r.status === 429 && /\/api\/(ia|mentor)/.test(url)) {
      r.clone().json().then((d: { erro?: string }) => { if (/usou|limite/i.test(d.erro ?? '')) window.dispatchEvent(new CustomEvent('aprovo:limite')); }).catch(() => undefined);
    }
    return r;
  };
}
export function Paywall() {
  const [aberto, setAberto] = useState(false);
  useEffect(() => { const ab = () => setAberto(true); window.addEventListener('aprovo:limite', ab); return () => window.removeEventListener('aprovo:limite', ab); }, []);
  if (!aberto) return null;
  return (
    <div className="paywall-fundo" role="dialog" aria-modal="true" aria-labelledby="paywall-tit" onClick={(e) => e.target === e.currentTarget && setAberto(false)}>
      <div className="paywall">
        <p className="rotulo">Limite grátis de hoje</p>
        <h2 id="paywall-tit">Você usou os 15 usos de IA de hoje.</h2>
        <p>Com o <strong>Pro</strong> são <strong>300 por dia</strong>: Mentor, "Por que errei?", questões autorais do seu concurso, comentário com a lei e resumos em PDF.</p>
        <p className="paywall-preco"><strong>R$ 50</strong>/mês · cancele quando quiser · 7 dias para desistir</p>
        <div className="linha-botoes">
          <button className="btn btn-grande" onClick={() => { setAberto(false); window.dispatchEvent(new CustomEvent('aprovo:aba', { detail: 'mentor' })); setTimeout(() => document.getElementById('planos-titulo')?.scrollIntoView({ block: 'start' }), 400); }}>Ver o Pro</button>
          <button className="link" onClick={() => setAberto(false)}>Continuar no grátis (amanhã libera de novo)</button>
        </div>
        <p className="nota">Questões, simulados, revisão, ranking e batalhas continuam liberados no grátis.</p>
      </div>
    </div>
  );
}
