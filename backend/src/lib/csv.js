// Planilha para o Excel em português: BOM de UTF-8, ponto e vírgula e vírgula decimal.
// Aspas para o separador; apóstrofo impede que o Excel execute como fórmula um nome digitado por um cliente.
const BOM = String.fromCharCode(0xfeff);
const EOL = String.fromCharCode(13, 10);
export const csvCell = (v) => { const t = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
export const csvMoney = (v) => ({ num: v.toFixed(2).replace('.', ',') });
export const toCsv = (rows) => BOM + rows.map((r) => r.map((v) => (v?.num !== undefined ? v.num : csvCell(v))).join(';')).join(EOL) + EOL;
