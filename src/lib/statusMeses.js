// ═══════════════════════════════════════════════════════════════════
// STATUS DOS MESES: parcial, em fechamento e última atualização
//
// O script do TI carimba cada dado gravado com `geradoEm` (data/hora da carga) e
// `emAndamento` (true quando o mês ainda não terminou: é um saldo PARCIAL).
//
//  · emAndamento  — mês ainda aberto. Aparece na DRE, no Mix e em Clientes, mas fica
//                   FORA das análises (comparativo, resumo, anomalias, impostos e
//                   trimestral) e do Total da DRE, para não gerar alarme falso.
//  · emFechamento — mês já terminou, mas a contabilidade ainda pode ajustar valores
//                   (até o dia 15 do mês seguinte). Entra em tudo, com um aviso.
//  · atualização  — quando foi a última carga automática (indicador no topo do site).
// ═══════════════════════════════════════════════════════════════════

export const DIA_FECHAMENTO_CONTABIL = 16; // o mês anterior só vale como fechado a partir do dia 16
const ROTINAS = ["2122-dre-contabil", "banco-gerencial", "1464-clientes", "1464-produtos"];

const doisDigitos = (n) => String(n).padStart(2, "0");
export const chaveMes = (data) => `${data.getFullYear()}-${doisDigitos(data.getMonth() + 1)}`;
export function chaveMesAnterior(data) {
  const d = new Date(data.getFullYear(), data.getMonth() - 1, 1);
  return chaveMes(d);
}

/** { "AAAA-MM": { emAndamento, emFechamento, geradoEm: Date|null } } para todos os meses com dado. */
export function statusDosMeses(historico, hoje = new Date()) {
  const meses = new Set();
  for (const r of ROTINAS) Object.keys(historico?.[r] || {}).forEach((m) => meses.add(m));
  const anterior = chaveMesAnterior(hoje);
  const fechamentoAberto = hoje.getDate() < DIA_FECHAMENTO_CONTABIL;
  const saida = {};
  for (const mes of meses) {
    let emAndamento = false, geradoEm = null;
    for (const r of ROTINAS) {
      const extra = historico?.[r]?.[mes]?.extra;
      if (!extra) continue;
      if (extra.emAndamento === true) emAndamento = true;
      const t = extra.geradoEm ? new Date(extra.geradoEm) : null;
      if (t && !Number.isNaN(t.getTime()) && (!geradoEm || t > geradoEm)) geradoEm = t;
    }
    saida[mes] = { emAndamento, emFechamento: !emAndamento && mes === anterior && fechamentoAberto, geradoEm };
  }
  return saida;
}

/** Quando foi a carga automática mais recente (Date) ou null se nenhum dado tem carimbo. */
export function ultimaAtualizacao(status) {
  let maior = null;
  for (const s of Object.values(status || {})) if (s.geradoEm && (!maior || s.geradoEm > maior)) maior = s.geradoEm;
  return maior;
}

/** Texto e nível do indicador: ok até 30 h, atenção até 54 h, crítico depois (a carga é diária, às 06:00). */
export function descreverAtualizacao(data, agora = new Date()) {
  if (!data) return null;
  const horas = (agora - data) / 36e5;
  const d = `${doisDigitos(data.getDate())}/${doisDigitos(data.getMonth() + 1)}`;
  const h = `${doisDigitos(data.getHours())}:${doisDigitos(data.getMinutes())}`;
  const nivel = horas <= 30 ? "ok" : horas <= 54 ? "atencao" : "critico";
  const dias = Math.floor(horas / 24);
  return { texto: `Dados de ${d} às ${h}`, nivel, horas, atraso: nivel === "ok" ? null : dias >= 1 ? `sem atualizar há ${dias} dia${dias > 1 ? "s" : ""}` : `sem atualizar há ${Math.floor(horas)} h` };
}

/** Meses que entram nas análises e no Total (tudo, menos o que está em andamento). */
export const mesesCompletos = (meses, status) => meses.filter((m) => !status?.[m]?.emAndamento);
export const mesesParciais = (meses, status) => meses.filter((m) => status?.[m]?.emAndamento);
export const mesesEmFechamento = (meses, status) => meses.filter((m) => status?.[m]?.emFechamento);
