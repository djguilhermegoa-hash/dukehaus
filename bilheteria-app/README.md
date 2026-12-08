# Duke Haus Bilheteria — primeira versão de desenvolvimento
**Não publicar vendas reais antes da homologação.** O site main continua com os links da Blipy. Esta pasta é um projeto independente de backend e frontend; GitHub Pages sozinho não executa a API.

## Configuração
1. Crie PostgreSQL privado (ex.: Neon ou Supabase) e execute schema.sql. Use conexão TLS e credenciais de acesso restrito.
2. Importe o repositório no Vercel (plano adequado ao uso comercial) com Root Directory `bilheteria-app` e branch `bilheteria-v1` para homologação. Alternativamente adapte para servidor Node/PostgreSQL. Não contrate serviço pago sem autorização do proprietário.
3. Configure variáveis privadas no provedor: DATABASE_URL, MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, SESSION_SECRET (mínimo 32 caracteres aleatórios), ADMIN_PASSWORD e DOOR_PASSWORD (senhas distintas, no mínimo 12 caracteres). Nunca publique valores no GitHub. A troca das senhas é feita no provedor; rotacionar SESSION_SECRET revoga as sessões existentes. Usuários admin e portaria.
4. No painel Mercado Pago Developers crie aplicação Checkout API, use credenciais de teste primeiro e configure notificações de pagamentos no endpoint HTTPS /api/index?op=webhook, com assinatura secreta. A notificação não concede ingresso por si: o backend consulta a API e compara referência, método, moeda e valor.
5. Crie lote em /admin, revise as condições e ative apenas em ambiente de teste. Um pedido emite um ingresso individual. Ingressos gratuitos não precisam de CPF ou e-mail. Pagos exigem CPF e e-mail para o Pix. Não há envio automático de e-mail nesta versão.
6. Para o domínio, o CNAME atual aponta dukehaus.com.br para GitHub Pages. Recomenda-se configurar bilheteria.dukehaus.com.br no provedor de DNS e, após homologação, adicionar botões no site atual e redirecionamentos /bilheteria e /autenticador ao subdomínio; para manter as páginas literalmente no mesmo domínio, migrar hospedagem ou usar proxy de rotas. Não mudar o DNS atual sem validação.
7. Teste em ambiente de teste: OFF, limite por lote e WhatsApp, Pix pendente/aprovado/recusado, webhook assinado, webhook falso, valor divergente, recuperação de pedido, QR copiado, dois celulares tentando validar simultaneamente, antes do início e após a validade, login incorreto, câmera iOS/Android, logout e PDF. Teste reembolso e cancelamento.
8. Antes de produção: concluir testes integrados e revisar concorrência dos webhooks/polling, rate limit e fraude; política de cancelamento e LGPD/retenção; conciliação e liberação segura das reservas Pix expiradas (na V1 pendentes ocupam estoque até confirmação de cancelamento pela API; não apagar manualmente sem verificar pagamento). Implementar tarefas de reconciliação, backups, monitoramento e recuperar pedidos perdidos por atendimento autenticado. Não há validação offline. Não há reembolso administrativo nem baixa de consumação no PDV: a portaria visualiza o crédito. Não habilitar venda se faltar a configuração.

## Rotas
/bilheteria, /checkout?tipo=UUID, /ingresso#UUID, /autenticador, /admin.
O QR de ingresso contém token aleatório, sem dados pessoais; os dados e as regras ficam vinculados no banco. O QR Pix é diferente. A validação de entrada é atômica no PostgreSQL. O formulário do admin permite cadastrar lotes OFF, pagos ou com consumação, com datas, quantidade e descrição. O QR pode ser salvo, e o navegador permite imprimir/salvar o ingresso completo como PDF. Os relatórios são brutos, sem deduzir tarifas.

## Referências oficiais
https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/integration-configuration/integrate-pix
https://vercel.com/docs/environment-variables
https://vercel.com/docs/plans/hobby
