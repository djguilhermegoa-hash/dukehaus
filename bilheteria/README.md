# DUKE HAUS — Bilheteria Pix (fase 1)
Status: código inicial, não implantado e não testado em banco real. Nenhuma cobrança real é permitida.
- `index.html`: prévia visual isolada, sem formulário de dados nem pagamento.
- `supabase/migrations/0001_core.sql`: eventos, lotes, pedidos, ingressos, equipe por evento; RLS, funções restritas ao backend, reserva e baixa transacionais.

## Arquitetura escolhida
GitHub para versionamento; Cloudflare ou outro host comercial para a interface; Supabase PostgreSQL e Edge Functions para backend. Não publicar checkout comercial no GitHub Pages. Site atual permanece intacto; ligação via botão após homologação.
Mercado Pago Checkout API Pix: backend cria pagamento com valor calculado no banco, referência externa igual ao UUID do pedido, idempotência por pedido e validade curta. Credenciais somente nos secrets do backend, nunca neste repositório público. Usar conta de teste.
Documentação: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/integration-configuration/integrate-pix

## Próximas entregas indispensáveis antes de produção
1. Criar projeto Supabase de teste e executar/verificar a migração e testes concorrentes. Validar capacidade global do evento somando todos os lotes e cortesias.
2. Implementar API para eventos publicados, checkout com limites de requisições e proteção contra abuso, e Pix dinâmico. Persistir identificador do pagamento pendente, reconciliar falhas de rede/idempotência; não liberar reservas por mero timeout. Encerrar reservas somente após confirmação de que o pagamento não poderá ser aprovado; tratar pagamentos tardios e divergências.
3. Webhook autenticado conforme documentação da modalidade escolhida, consulta à API Mercado Pago com token privado, validar conta recebedora, referência, moeda, valor e modalidade. Aprovação transacional já modelada; tratar reembolsos, revogações, conciliação e recuperação de falhas antes de abrir vendas.
4. Área de pedidos autenticada, envio de ingresso por e-mail (sem dados de cartão), QR Code de entrada distinto do QR Pix. Nunca expor tokens de ingresso em listas públicas ou logs.
5. Portaria com câmera e autenticação individual, autorização por evento, horário de entrada e teste de dois celulares simultâneos. Backend deriva ator da sessão; navegador não recebe service_role.
6. Administração com autenticação forte, controle de papéis e trilha de auditoria; permitir cadastro de eventos e lotes e cortesias sem alterar código. Publicação semanal por solicitação do responsável com título, data, preço e quantidade. Não usar dados pessoais reais no repositório.
7. LGPD: aviso de privacidade, retenção e exclusão, backup, observabilidade sem dados sensíveis, teste de carga, monitoramento e plano de contingência.

## Critérios de aceite
Pagamento pendente não emite ingressos; confirmação repetida não duplica; valor divergente é rejeitado; duas compras simultâneas não ultrapassam estoque do lote; dois scanners não aceitam o mesmo ingresso; funcionário sem permissão no evento não valida; estorno revoga entrada conforme política. Nenhuma credencial ou dado pessoal no GitHub.
