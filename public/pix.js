// FechaAluno - gerador de Pix BR Code estatico (EMV / CRC16, padrao BCB).
// Usado na landing (pagamento do plano) e no painel (cobranca do aluno).
// O QR Code e desenhado no proprio navegador (public/vendor/qrcode.js) —
// nenhum dado de pagamento sai para servicos de terceiros.
(function (global) {
  'use strict';

  function crc16(str) {
    var crc = 0xffff;
    for (var i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (var j = 0; j < 8; j++) {
        crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) : crc << 1;
        crc &= 0xffff;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  function emv(id, value) {
    return id + String(value.length).padStart(2, '0') + value;
  }

  function normalizePixKey(key) {
    var k = String(key || '').trim();
    if (/^[+\d][\d\s().-]*$/.test(k)) {
      var plus = k.charAt(0) === '+' ? '+' : '';
      return plus + k.replace(/\D/g, '');
    }
    return k;
  }

  function cleanText(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  }

  // opts: { key, name, city, amount }
  function buildPixCode(opts) {
    opts = opts || {};
    var mai = emv('00', 'br.gov.bcb.pix') + emv('01', normalizePixKey(opts.key));
    var p = emv('00', '01') + emv('26', mai) + emv('52', '0000') + emv('53', '986');
    if (opts.amount > 0) p += emv('54', Number(opts.amount).toFixed(2));
    p += emv('58', 'BR');
    p += emv('59', cleanText(opts.name).slice(0, 25) || 'RECEBEDOR');
    p += emv('60', cleanText(opts.city).slice(0, 15) || 'BRASIL');
    p += emv('62', emv('05', '***'));
    p += '6304';
    return p + crc16(p);
  }

  // Gera o QR localmente e devolve um data URL (imagem) ou '' se a lib nao carregou.
  function qrDataUrl(code, cellSize) {
    if (!code || typeof global.qrcode !== 'function') return '';
    try {
      var cell = cellSize || 4;
      var qr = global.qrcode(0, 'M');
      qr.addData(code);
      qr.make();
      return qr.createDataURL(cell, cell * 4);
    } catch (e) {
      return '';
    }
  }

  global.FechaPix = {
    crc16: crc16,
    emv: emv,
    normalizePixKey: normalizePixKey,
    buildPixCode: buildPixCode,
    qrDataUrl: qrDataUrl,
  };
})(typeof window !== 'undefined' ? window : this);
