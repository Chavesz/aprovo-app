# Auditoria de segurança (01/12/2026)

Escopo: `netlify/functions/*`, `netlify/lib/*`, `supabase/migrations`, renderização de HTML no front, segredos e headers.

## O que já está bom
- Senha com scrypt + sal por conta, comparação em tempo constante; token de sessão de 256 bits, validade 90 dias.
- Força bruta no login: 8 erros bloqueiam a conta por 15 min.
- Todas as rotas de dados exigem sessão (`usuarioDaRequisicao`), exceto `reportar` (aceita anônimo) e o descadastro de e-mail (assinado com HMAC).
- Admin desligado sem `ADMIN_TOKEN` de 32+ caracteres; comparação em tempo constante.
- Cakto: webhook com assinatura obrigatória. Mercado Pago: sempre reconsulta a API com o token, não confia no corpo.
- Cota de IA por conta/dia em `/api/ia` e `/api/mentor`.
- RLS ligado em todas as tabelas do Supabase, políticas por `auth.uid()`; a função usa service role só no servidor.
- Nenhum segredo no Git nem no bundle (só `.env.example`); headers de segurança e CSP no `netlify.toml`.
- Markdown do Mentor escapa `<` e não gera atributos.

## Achados (corrigidos no C3)
| # | Gravidade | Achado | Correção |
| - | - | - | - |
| 1 | Média (corrigido) | `md()` não escapa aspas: `![x](https://a" onerror="...)` vira atributo no `<img>` (XSS a partir de questão gerada por IA ou importada) | escapar `"` e `'` |
| 2 | Média (corrigido) | Ranking calculado do histórico que o próprio aluno envia: dá para inflar com respostas falsas (datas no futuro, ids repetidos, milhares por dia) | servidor descarta datas futuras e repetições e limita respostas por dia |
| 3 | Média (corrigido) | Usuário pode ser um e-mail (`normalizar` aceita `@`) e o ranking devolve a chave do usuário para todos | ranking mascara o usuário quando parece e-mail |
| 4 | Baixa (corrigido) | Criar conta sem limite por IP (spam de contas para ranking/convite) | limite de contas por IP por hora |
| 5 | Baixa (corrigido) | `reportar` anônimo sem limite | exige sessão |

## Pendências do Kauã (configuração, não código)
- Definir `MP_WEBHOOK_SECRET` na Netlify (hoje a assinatura do MP é opcional; o risco é baixo porque o dado é reconsultado).
- CSP ainda tem `script-src 'unsafe-inline'` (script do tema no `index.html`); trocar por hash depois.
