// ============================================================
// CONFIGURAÇÃO RÁPIDA DO FechaAluno
// Edite este arquivo e pronto — a landing inteira usa estes dados.
// ============================================================
window.FECHA_CONFIG = {
  // Seu WhatsApp com DDI + DDD, só números. Ex.: "5511987654321" (pode digitar sem o 55: o site completa)
  // É para onde o cliente envia o comprovante do Pix e recebe o código de acesso.
  whatsapp: "34991872434",

  // Pagamento: SOMENTE PIX, direto na sua chave (sem gateway, sem taxa).
  // O QR Code e o "copia e cola" são gerados no navegador do cliente.
  pix: {
    key: "66764299000169",       // chave Pix = CNPJ (pode digitar com ou sem pontuação)
    name: "Pablo Lourenço",       // titular da conta
    bank: "Banco Inter",          // aparece na tela de pagamento
    city: "CARMO DO PARANAIBA",   // cidade da conta (entra no BR Code; máx. 15 caracteres)
    amount: 97,                   // valor do plano fundador (R$)
  },
};
