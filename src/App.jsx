import { useState, useCallback, useMemo, useEffect, useRef, Component } from "react";
import * as XLSX from "xlsx";
import { THEMES, glass } from "./theme.js";
import { LOGO_SRC, LOGO_PROPORCAO } from "./lib/logoData.js";
import { configDoMes, valoresManuaisPorChave } from "./lib/linhasGerenciais.js";
import { statusDosMeses, ultimaAtualizacao, descreverAtualizacao, mesesCompletos, mesesParciais, mesesEmFechamento } from "./lib/statusMeses.js";
import ConfigLinhasGerenciais from "./components/ConfigLinhasGerenciais.jsx";
import { Logo } from "./components/Logo.jsx";
import { AnomalyBadge, StatCard } from "./components/AnomalyBadge.jsx";
import DreHierarquica from "./components/DreHierarquica.jsx";
import AnaliseTrimestral from "./components/AnaliseTrimestral.jsx";
import ComparativoPeriodos from "./components/ComparativoPeriodos.jsx";
import ResumoDoMes from "./components/ResumoDoMes.jsx";
import { parseAnaliseTrimestral, ehArquivoAnaliseTrimestral } from "./lib/parsers/analiseTrimestral.js";
import { parseDescontosConcedidos, detectarNotasDuplicadas, parseDescontosConcedidosCompetenciaPura, escolherAba2107 } from "./lib/parsers/descontosConcedidos.js";
import { parseGrupo222, detectarMesPredominante } from "./lib/parsers/grupo222.js";
import { parseGrupo750Termo1Lote, parseGrupo750Termo2Lote, parseGrupo750Termo1Unico, parseGrupo750Termo2Unico, ehLoteMultiMes } from "./lib/parsers/grupo750.js";
import { parseProdutos1464, calcularTicketMedio } from "./lib/parsers/produtos1464.js";
import { parseClientes1464, ehArquivoClientes1464 } from "./lib/parsers/clientes1464.js";
import ClientesTab from "./components/ClientesTab.jsx";
import MixEvolucao from "./components/MixEvolucao.jsx";
import { agruparPorDepartamento } from "./lib/departamentos.js";
import { detectarAnomalia } from "./lib/parsers/anomalyDetection.js";
import {
  persistenceEnabled, signIn, signOut, getSessaoEPerfil, onAuthChange,
  importarLoteEGravarLinha, carregarHistoricoDre, carregarLinhasGerenciais,
} from "./lib/supabaseClient.js";
import {
  MESES_LABEL, OFICIAL_SEED, AJUSTES_SEED, montarDreDoMes, calcularCargaTributaria, detectarAnomaliasTodasLinhas,
  localizarLinha, construirDreNodesEfetivo, construirMesesEfetivo, gerencialDoBanco, DRE_NODES_SEED,
} from "./lib/dreReference.js";
import { fechamentosNoMes } from "./lib/fechamentos.js";

// ═══════════════════════════════════════════════════════════════════
// LINHAS RESOLVIDAS POR RÓTULO — não por número fixo nem por import
// estático: a DRE agora é montada em tempo real (seed + dado ao vivo
// do Supabase, ver dreReference.js), então esses "ROW" são recalculados
// a cada vez que o dado efetivo mudar (useMemo abaixo, dentro do App).
// ═══════════════════════════════════════════════════════════════════
function resolverRows(dreNodes) {
  return {
    receitaLiquida: localizarLinha(dreNodes, { labelExato: "(=) RECEITA LIQUIDA" }),
    lucroBruto: localizarLinha(dreNodes, { labelExato: "(=) LUCRO BRUTO" }),
    despesasOperacionais: localizarLinha(dreNodes, { labelExato: "(-) DESPESAS OPERACIONAIS" }),
    descontosConcedidos: localizarLinha(dreNodes, { labelExato: "DESCONTOS CONCEDIDOS", nivel: 2 }),
    lucroOperacionalContabil: localizarLinha(dreNodes, { labelExato: "(=) LUCRO OPERACIONAL" }),
    resultadoAntesCsll: localizarLinha(dreNodes, { contem: "RESULTADO DO EXERCICIO ANTES DA CSLL" }),
    resultadoLiquido: localizarLinha(dreNodes, { contem: "RESULTADO LIQUIDO DO EXERCICIO" }),
    lucroOperacionalContabilGer: localizarLinha(dreNodes, { contem: "LUCRO OPERACIONAL DA CONTÁBIL" }),
    lucratividadeContabil: localizarLinha(dreNodes, { contem: "LUCRATIVIDADE CONTÁBIL" }),
    grupo222Gerencial: localizarLinha(dreNodes, { contem: "GRUPO 222" }),
    grupo750Gerencial: localizarLinha(dreNodes, { contem: "GRUPO 750" }),
    lucroOperacionalGerencial: localizarLinha(dreNodes, { labelExato: "LUCRO OPERACIONAL GERENCIAL" }),
    lucratividadeGerencial: localizarLinha(dreNodes, { labelExato: "LUCRATIVIDADE GERENCIAL" }),
    lucroComSubvencoes: localizarLinha(dreNodes, { labelExato: "LUCRO COM SUBVENÇÕES" }),
    lucratividadeComSubvencoes: localizarLinha(dreNodes, { contem: "LUCRATIVIDADE COM AS SUBVENÇÕES" }),
    // linhas do bloco gerencial exibidas na árvore (precisam de valor também nos meses novos)
    faturamentoGerencial: localizarLinha(dreNodes, { contem: "FATURAMENTO GERENCIAL" }),
    depreciacaoGerencial: localizarLinha(dreNodes, { contem: "DEPRECIAÇÃO ( + )" }),
    descontos2025: localizarLinha(dreNodes, { contem: "DESCONTOS CONCEDIDOS 2025" }),
    descontos2026: localizarLinha(dreNodes, { contem: "DESCONTOS CONCEDIDOS 2026" }),
    descontosPorComp: localizarLinha(dreNodes, { contem: "DESCONTOS CONCEDIDOS POR COMP" }),
    notasTecnicas: localizarLinha(dreNodes, { contem: "NOTAS TÉCNICAS" }),
    // espelhos de linhas da DRE contábil: Receitas Não Operacionais e Provisão para CSLL/IRPJ
    valorSubvencoes: localizarLinha(dreNodes, { contem: "VALOR DAS SUBVENÇÕES" }),
    csllIrpjGerencial: localizarLinha(dreNodes, { contem: "CSLL + IRPJ" }),
  };
}

const TAB_LAYOUT = { id: "layout", label: "Linhas gerenciais", icon: "🧩" };
const TABS = [
  { id: "import", label: "Importar", icon: "📥" },
  { id: "dre", label: "DRE", icon: "📊" },
  { id: "comparativo", label: "Comparativo", icon: "🔀" },
  { id: "resumo", label: "Resumo do Mês", icon: "📝" },
  { id: "reconciliacao", label: "Reconciliação", icon: "✅" },
  { id: "anomalias", label: "Anomalias", icon: "⚠️" },
  { id: "impostos", label: "Receita x Lucro x Impostos", icon: "💰" },
  { id: "produtos", label: "Mix de Vendas", icon: "🍓" },
  { id: "clientes", label: "Faturamento por Cliente", icon: "👥" },
  { id: "trimestral", label: "Análise Trimestral", icon: "📅" },
  { id: "rastreabilidade", label: "Rastreabilidade", icon: "🔍" },
];

// mapeia rotina do app -> linha numérica da DRE (usado ao gravar no Supabase)
const LINHA_POR_ROTINA = { "2107": 138, "750-222": 209, "124-750": 211, "750-caixa10": 211 };

function fmt(n) { if (n == null) return "—"; return "R$ " + n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function podeImportar(perfil) { return !persistenceEnabled || (perfil && (perfil.papel === "importador" || perfil.papel === "admin")); }

// ═══════════════════════════════════════════════════════════════════
// REDE DE SEGURANÇA — se qualquer aba tiver um erro inesperado, mostra
// uma mensagem em vez de derrubar o site inteiro pra tela preta/branca.
// ═══════════════════════════════════════════════════════════════════
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { erro: null }; }
  static getDerivedStateFromError(erro) { return { erro }; }
  render() {
    if (this.state.erro) {
      return (
        <div style={{ padding: 40, textAlign: "center", fontFamily: "'Segoe UI', sans-serif" }}>
          <div style={{ fontSize: 32, marginBottom: 10 }}>⚠️</div>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Algo deu errado nesta tela.</div>
          <div style={{ color: "#888", fontSize: 13, marginBottom: 16, maxWidth: 500, margin: "0 auto 16px" }}>{String(this.state.erro?.message || this.state.erro)}</div>
          <button onClick={() => this.setState({ erro: null })} style={{ background: "#E8500D", color: "#fff", border: "none", borderRadius: 6, padding: "8px 18px", fontWeight: 700, cursor: "pointer" }}>Tentar de novo</button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Linha 138 conforme o regime selecionado (3 opções — ver toggle no cabeçalho)
function valorLinha138(h138, regime) {
  if (!h138) return undefined;
  if (regime === "caixa") return h138.extra?.saldoCaixa;
  if (regime === "competencia-completa") return h138.extra?.saldoCompetenciaCompleta ?? h138.extra?.saldoCompetencia;
  return h138.extra?.saldoCompetencia;
}

// Cálculo da DRE de cada mês (contábil + gerencial) a partir do histórico importado e do que o
// script gravou no Supabase. Fica fora do componente para poder ser testada isoladamente.
function calcularDrePorMes(historico, regime, dreNodes, MESES, ROW, linhasCfg = { linhas: [], valores: {} }) {
  const overridesAcc = {}, flagsAcc = {}, dreAcc = [];
  // linhas criadas pela contabilidade: chave -> número da linha na árvore
  const rowPersonalizada = Object.fromEntries(dreNodes.filter((n) => n.chavePersonalizada).map((n) => [n.chavePersonalizada, n.row]));
  MESES.forEach((mes) => {
    const h138 = historico["2107"]?.[mes];
    const h209 = historico["750-222"]?.[mes];
    const h211a = historico["124-750"]?.[mes];
    const h211b = historico["750-caixa10"]?.[mes];

    // Bloco gerencial vindo do banco (script): Faturamento Gerencial, Grupo 222 e
    // Notas Técnicas, já somados ao ajuste manual do mês. Import manual de arquivo
    // (750-222) continua tendo prioridade sobre o banco.
    const g = gerencialDoBanco(mes, historico["banco-gerencial"]?.[mes]?.extra, historico["ajustes-gerenciais"]?.[mes]?.extra);

    const linha138 = valorLinha138(h138, regime);
    const linha209 = h209 ? h209.valor : g?.grupo222;
    // Grupo 750 (linha 211) = termo 1 + termo 2. Um termo importado na tela vence o banco nesse termo;
    // o termo que não foi importado vem do banco. Sem import nenhum, vale o total do banco (com ajuste).
    const termo1 = h211a ? h211a.valor : g?.grupo750Termo1;
    const termo2 = h211b ? h211b.valor : g?.grupo750Termo2;
    let linha211;
    if (h211a || h211b) linha211 = Math.round(((termo1 || 0) + (termo2 || 0)) * 100) / 100;
    else if (g?.grupo750 !== undefined) linha211 = g.grupo750;
    const linha211Parcial = Boolean(h211a || h211b) && (termo1 === undefined || termo2 === undefined);

    const cfgMes = configDoMes(linhasCfg.linhas, linhasCfg.valores, historico["banco-gerencial"]?.[mes]?.extra, mes);
    const d = montarDreDoMes(mes, dreNodes, { linha138, linha209, linha211, nfPosto: g?.notasTecnicas, faturamentoGerencial: g?.faturamentoGerencial, config: cfgMes });
    dreAcc.push({ ...d, linha138Live: Boolean(h138), linha209Live: Boolean(h209), linha211Live: Boolean(h211a || h211b), linha211Parcial, gerencialBanco: Boolean(g) });

    overridesAcc[mes] = {
      [ROW.receitaLiquida]: d.receitaLiquida, [ROW.lucroBruto]: d.lucroBruto, [ROW.despesasOperacionais]: d.despesasOperacionais,
      [ROW.descontosConcedidos]: d.linha138, [ROW.lucroOperacionalContabil]: d.lucroOperacionalContabil, [ROW.resultadoAntesCsll]: d.resultadoAntesCsll,
      [ROW.resultadoLiquido]: d.resultadoLiquido, [ROW.lucroOperacionalContabilGer]: d.lucroOperacionalContabil, [ROW.lucratividadeContabil]: d.lucratividadeContabil / 100,
      [ROW.grupo222Gerencial]: d.linha209, [ROW.grupo750Gerencial]: -d.linha211, [ROW.lucroOperacionalGerencial]: d.lucroOperacionalGerencial,
      [ROW.lucratividadeGerencial]: d.lucratividadeGerencial / 100, [ROW.lucroComSubvencoes]: d.lucroComSubvencoes, [ROW.lucratividadeComSubvencoes]: d.lucratividadeComSubvencoes / 100,
      [ROW.faturamentoGerencial]: d.faturamentoGerencial, [ROW.depreciacaoGerencial]: d.depreciacao, [ROW.notasTecnicas]: d.nfPosto,
      [ROW.descontos2025]: d.descontos2025, [ROW.descontos2026]: d.descontos2026, [ROW.descontosPorComp]: d.descontosPorComp,
      [ROW.valorSubvencoes]: d.receitasNaoOperacionais, [ROW.csllIrpjGerencial]: d.provisaoCsll ? -d.provisaoCsll : 0, // no gerencial a provisão aparece com o sinal invertido
    };
    // linhas personalizadas: sem dado no mês (script ainda não rodou / nada digitado) ficam em branco, não em zero
    cfgMes.personalizadas.forEach((p) => { if (p.temDado && rowPersonalizada[p.chave] !== undefined) overridesAcc[mes][rowPersonalizada[p.chave]] = p.valor; });
    flagsAcc[mes] = { [ROW.descontosConcedidos]: Boolean(h138), [ROW.grupo222Gerencial]: Boolean(h209), [ROW.grupo750Gerencial]: Boolean(h211a || h211b) };
  });
  return { dre: dreAcc, overrides: overridesAcc, importedFlags: flagsAcc };
}

export default function App() {
  const [tema, setTema] = useState("dark");
  const T = THEMES[tema];
  useEffect(() => {
    document.documentElement.dataset.tema = tema;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", T.bg);
  }, [tema, T.bg]);
  const [activeTab, setActiveTab] = useState("import");
  const [historico, setHistorico] = useState({});
  const [loading, setLoading] = useState(null);
  const [limiarPct, setLimiarPct] = useState(20);
  // Padrão = Caixa, que é a base da planilha de lucratividade do Pedro: a DRE contábil mantém os descontos
  // concedidos como lançados, e a reclassificação fica só no bloco gerencial (linhas de Descontos 2025/2026/por
  // competência). Em "Competência" a linha 138 é trocada pelo valor reclassificado e o contábil deixa de bater.
  const [regime, setRegime] = useState("caixa");
  const [blocoVisivel, setBlocoVisivel] = useState("ambos"); // "ambos" | "contabil" | "gerencial"
  const [sidebarAberta, setSidebarAberta] = useState(() => typeof window === "undefined" || window.innerWidth >= 900);

  // ── Autenticação ──
  const [authLoading, setAuthLoading] = useState(persistenceEnabled);
  const [session, setSession] = useState(null);
  const [perfil, setPerfil] = useState(null);

  // Linhas gerenciais configuráveis (ativação/desativação e linhas criadas pela contabilidade).
  const [linhasCfg, setLinhasCfg] = useState({ linhas: [], valores: {}, migracaoPendente: false });
  const recarregarLinhas = useCallback(async () => {
    if (!persistenceEnabled) return;
    const r = await carregarLinhasGerenciais();
    setLinhasCfg({ linhas: r.linhas || [], valores: valoresManuaisPorChave(r.valores), migracaoPendente: Boolean(r.migracaoPendente) });
  }, []);

  useEffect(() => {
    if (!persistenceEnabled) { setAuthLoading(false); return; }
    let ativo = true;
    (async () => {
      const { user, perfil: p } = await getSessaoEPerfil();
      if (!ativo) return;
      setSession(user ? { user } : null);
      setPerfil(p);
      setAuthLoading(false);
      if (user) {
        const h = await carregarHistoricoDre();
        if (ativo) setHistorico(h);
        recarregarLinhas();
      }
    })();
    const unsubscribe = onAuthChange(async (sess) => {
      setSession(sess ? { user: sess.user } : null);
      if (sess) {
        const { perfil: p } = await getSessaoEPerfil();
        setPerfil(p);
        const h = await carregarHistoricoDre();
        setHistorico(h);
        recarregarLinhas();
      } else {
        setPerfil(null);
        setHistorico({});
        setLinhasCfg({ linhas: [], valores: {}, migracaoPendente: false });
      }
    });
    return () => { ativo = false; unsubscribe(); };
  }, [recarregarLinhas]);

  // Falha de gravacao no Supabase costumava passar em branco: a tela
  // mostrava o mes importado (estado local) e o banco nao recebia nada.
  // Ao recarregar, sumia. Agora a falha vira aviso na tela.
  const [falhaPersistencia, setFalhaPersistencia] = useState(null);

  const gravar = useCallback((rotina, mes, arquivo, valor, extra) => {
    if (!mes) return;
    setHistorico((prev) => {
      const jaExiste = prev[rotina]?.[mes];
      return { ...prev, [rotina]: { ...(prev[rotina] || {}), [mes]: { arquivo, valor, extra, substituiu: Boolean(jaExiste) } } };
    });
    if (persistenceEnabled) {
      importarLoteEGravarLinha({
        rotina, mesReferencia: `${mes}-01`, nomeArquivo: arquivo,
        linhaNumero: LINHA_POR_ROTINA[rotina], valor, regime, extra,
      })
        .then((r) => {
          if (!r?.ok || r.linhaGravada === false) {
            setFalhaPersistencia({ rotina, mes, motivo: r?.motivo || "o banco recusou a gravacao (verifique o papel do usuario)" });
          }
        })
        .catch((err) => setFalhaPersistencia({ rotina, mes, motivo: err?.message || String(err) }));
    }
  }, [regime]);

  // ── Import handlers (iguais a antes) ──
  const handleFile2107 = useCallback((e) => {
    const file = e.target.files[0]; if (!file) return;
    setLoading("2107");
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        // Lê só a aba do 2107 (o arquivo pode trazer tabela dinâmica e a base 1008, enorme, junto).
        const nomesAbas = XLSX.read(ev.target.result, { type: "array", bookSheets: true }).SheetNames;
        const aba = escolherAba2107(nomesAbas);
        const wb = XLSX.read(ev.target.result, { type: "array", cellDates: true, sheets: aba });
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[aba]);
        const serieMensal = parseDescontosConcedidos(rows);
        if (serieMensal.length === 0) {
          alert(`Não encontrei lançamentos do 2107 neste arquivo (aba lida: "${aba}"). Confira se ele tem as colunas NOTA, DATA, VALOR e DATA 1008.`);
        }
        const duplicadas = detectarNotasDuplicadas(rows);
        const competenciaCompleta = parseDescontosConcedidosCompetenciaPura(rows);
        serieMensal.forEach((l) => gravar("2107", l.mes, file.name, l.saldoCompetencia, {
          saldoCompetencia: l.saldoCompetencia, saldoCaixa: l.saldoCaixa, duplicadas: duplicadas.length,
          saldoCompetenciaCompleta: competenciaCompleta[l.mes] ?? null,
        }));
      } catch (err) { alert("Erro ao processar arquivo: " + err.message); }
      setLoading(null); setActiveTab("dre"); e.target.value = "";
    };
    reader.onerror = () => { alert("Não consegui ler o arquivo (" + (reader.error?.message || "erro desconhecido") + "). Tente novamente."); setLoading(null); e.target.value = ""; };
    reader.readAsArrayBuffer(file);
  }, [gravar]);

  const handleFilesGrupo222 = useCallback((e) => {
    const files = Array.from(e.target.files || []); if (!files.length) return;
    setLoading("750-222");
    let pendentes = files.length;
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const wb = XLSX.read(ev.target.result, { type: "array", cellDates: true });
          // Um arquivo pode trazer mais de um mês, uma aba por mês (ex:
          // "07 2026 - GRUPO 222" + "08 2026 - GRUPO 222" no mesmo
          // upload) — processa TODAS as abas, não só a primeira.
          wb.SheetNames.forEach((nomeAba) => {
            const rows = XLSX.utils.sheet_to_json(wb.Sheets[nomeAba]);
            if (!rows.length) return;
            const mes = detectarMesPredominante(rows);
            if (!mes) return;
            gravar("750-222", mes, `${file.name} (${nomeAba})`, parseGrupo222(rows).total);
          });
        } catch (err) { alert(`Erro em "${file.name}": ` + err.message); }
        pendentes -= 1;
        if (pendentes === 0) { setLoading(null); setActiveTab("dre"); }
      };
      reader.onerror = () => {
        alert(`Não consegui ler o arquivo "${file.name}" (${reader.error?.message || "erro desconhecido"}). Tente novamente.`);
        pendentes -= 1;
        if (pendentes === 0) setLoading(null);
      };
      reader.readAsArrayBuffer(file);
    });
    e.target.value = "";
  }, [gravar]);

  // Aceita o arquivo em lote (uma aba por mês) OU o arquivo de um único mês, que é como
  // a contabilidade entrega a cada fechamento. No Termo 1 (grupo 750) o arquivo não traz
  // data, então o mês é perguntado; no Termo 2 (538, caixa 10) ele vem das datas dos lançamentos.
  const handleFileLote = useCallback((rotinaId, parseLote, parseUnico) => (e) => {
    const file = e.target.files[0]; if (!file) return;
    setLoading(rotinaId);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target.result, { type: "array", cellDates: true });
        let resultado = null;
        if (ehLoteMultiMes(wb)) {
          resultado = parseLote(wb);
        } else if (parseUnico) {
          let mesInformado = null;
          if (rotinaId === "124-750") {
            const resposta = window.prompt("Este arquivo é de um único mês e não traz a data. Qual mês ele representa? (AAAA-MM, ex: 2026-08)", "");
            if (resposta === null) { setLoading(null); e.target.value = ""; return; } // cancelou
            mesInformado = String(resposta).trim();
            if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mesInformado)) { alert("Mês inválido. Use o formato AAAA-MM, por exemplo 2026-08."); setLoading(null); e.target.value = ""; return; }
          }
          resultado = parseUnico(wb, mesInformado);
        }
        if (resultado && Object.keys(resultado).length > 0) {
          Object.entries(resultado).forEach(([mes, dados]) => {
            const valor = rotinaId === "124-750" ? dados.valorHistoricoAdotado : dados.total;
            gravar(rotinaId, mes, file.name, valor);
          });
        } else {
          alert("Não encontrei os dados esperados neste arquivo (esperava o relatório 124 em lote, ou de um único mês).");
        }
      } catch (err) { alert("Erro ao processar arquivo: " + err.message); }
      setLoading(null); setActiveTab("dre"); e.target.value = "";
    };
    reader.onerror = () => { alert("Não consegui ler o arquivo (" + (reader.error?.message || "erro desconhecido") + "). Tente novamente."); setLoading(null); e.target.value = ""; };
    reader.readAsArrayBuffer(file);
  }, [gravar]);

  const handleFileProdutos1464 = useCallback((e) => {
    const file = e.target.files[0]; if (!file) return;
    setLoading("1464-produtos");
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target.result, { type: "array", cellDates: true });
        // Formato nativo do Winthor: uma aba por mês, sem cabeçalho —
        // lê cru (header:1) e passa todas as abas de uma vez, pra o
        // parser detectar sozinho onde estão as colunas em cada uma.
        const porAba = {};
        wb.SheetNames.forEach((nomeAba) => {
          porAba[nomeAba] = XLSX.utils.sheet_to_json(wb.Sheets[nomeAba], { header: 1 });
        });
        const resultado = parseProdutos1464(porAba, 2026);
        Object.entries(resultado).forEach(([mes, dados]) => {
          gravar("1464-produtos", mes, file.name, dados.totalFaturamento, dados);
        });
        if (Object.keys(resultado).length === 0) alert("Não encontrei nenhuma aba com nome de mês (janeiro, fevereiro...) neste arquivo, ou não consegui localizar as colunas de quantidade/faturamento nele.");
      } catch (err) { alert("Erro ao processar arquivo: " + err.message); }
      setLoading(null); setActiveTab("produtos"); e.target.value = "";
    };
    reader.onerror = () => { alert("Não consegui ler o arquivo (" + (reader.error?.message || "erro desconhecido") + "). Tente novamente."); setLoading(null); e.target.value = ""; };
    reader.readAsArrayBuffer(file);
  }, [gravar]);

  // Faturamento por Cliente vive no MESMO historico das outras rotinas
  // (e nao num useState solto), porque e o historico que vai e volta do
  // Supabase. Era esse o motivo de o import sumir ao recarregar a pagina
  // e de nao aparecer para o resto do time.
  const dadosClientes = useMemo(() => {
    const registros = historico["1464-clientes"] || {};
    const saida = {};
    for (const mes of Object.keys(registros)) {
      const extra = registros[mes]?.extra;
      if (extra && Array.isArray(extra.clientes)) saida[mes] = extra;
    }
    return saida;
  }, [historico]);

  const handleFileClientes = useCallback((e) => {
    const file = e.target.files[0]; if (!file) return;
    setLoading("clientes");
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target.result, { type: "array", cellDates: true });
        if (!ehArquivoClientes1464(wb)) {
          alert("Não reconheci nenhuma aba com nome de mês (janeiro, fevereiro...) neste arquivo.");
        } else {
          const resultado = parseClientes1464(wb, XLSX.utils, 2026);
          for (const mes of Object.keys(resultado)) {
            gravar("1464-clientes", mes, file.name, resultado[mes].totalFaturamento, resultado[mes]);
          }
          if (Object.keys(resultado).length === 0) alert("Não encontrei nenhum mês reconhecível nas abas deste arquivo.");
        }
      } catch (err) { alert("Erro ao processar arquivo: " + err.message); }
      setLoading(null); setActiveTab("clientes"); e.target.value = "";
    };
    reader.onerror = () => { alert("Não consegui ler o arquivo (" + (reader.error?.message || "erro desconhecido") + "). Tente novamente."); setLoading(null); e.target.value = ""; };
    reader.readAsArrayBuffer(file);
  }, [gravar]);

  // "Comparativo 2025 x 2026" também vive no historico compartilhado
  // agora — o mesmo bug que o Faturamento por Cliente tinha (dados só
  // na memória da aba, sumindo ao recarregar) valia pra este import.
  const dadosTrimestral = useMemo(() => {
    const registros = historico["2122-comparativo"] || {};
    const saida = {};
    for (const mes of Object.keys(registros)) {
      const extra = registros[mes]?.extra;
      if (extra) saida[mes] = extra;
    }
    return saida;
  }, [historico]);

  const handleFileTrimestral = useCallback((e) => {
    const file = e.target.files[0]; if (!file) return;
    setLoading("trimestral");
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target.result, { type: "array", cellDates: true });
        if (!ehArquivoAnaliseTrimestral(wb)) {
          alert("Não reconheci nenhuma aba com nome de mês (JAN, FEV, MAR...) neste arquivo.");
        } else {
          const resultado = parseAnaliseTrimestral(wb, XLSX.utils, 2026);
          for (const mes of Object.keys(resultado)) {
            gravar("2122-comparativo", mes, file.name, 0, resultado[mes]);
          }
          if (Object.keys(resultado).length === 0) alert("Não encontrei nenhum mês reconhecível nas abas deste arquivo.");
        }
      } catch (err) { alert("Erro ao processar arquivo: " + err.message); }
      setLoading(null); setActiveTab("trimestral"); e.target.value = "";
    };
    reader.onerror = () => { alert("Não consegui ler o arquivo (" + (reader.error?.message || "erro desconhecido") + "). Tente novamente."); setLoading(null); e.target.value = ""; };
    reader.readAsArrayBuffer(file);
  }, []);

  // ── Monta a DRE efetiva (seed + dado ao vivo do Supabase) ──
  // historico["2122-dre-contabil"] já chega aqui de graça — o mesmo
  // carregarHistoricoDre() que busca as outras rotinas também traz
  // essa, já que a tabela é genérica (ver supabaseClient.js).
  const dreNodes = useMemo(() => construirDreNodesEfetivo(historico["2122-dre-contabil"], linhasCfg.linhas), [historico, linhasCfg.linhas]);
  const MESES = useMemo(() => construirMesesEfetivo(historico["2122-dre-contabil"]), [historico]);
  // Parcial (mês ainda aberto) e "em fechamento" vêm do carimbo que o script do TI grava em cada dado.
  const statusMes = useMemo(() => statusDosMeses(historico), [historico]);
  // O mês parcial aparece na DRE, no Mix e em Clientes, mas fica FORA das análises (um mês pela metade
  // gera anomalia falsa e comparação enganosa).
  const MESES_ANALISE = useMemo(() => mesesCompletos(MESES, statusMes), [MESES, statusMes]);
  const atualizacao = useMemo(() => descreverAtualizacao(ultimaAtualizacao(statusMes)), [statusMes]);
  const ROW = useMemo(() => resolverRows(dreNodes), [dreNodes]);
  // true enquanto nenhum mês tiver dado ao vivo do Supabase ainda — a
  // numeração de linha é a mesma de sempre. Vira false assim que o
  // primeiro mês com dado ao vivo entrar — ver nota em AnaliseTrimestral.jsx
  // sobre por que isso desliga o comparativo com 2025 nesse caso.
  const numeracaoLegada = dreNodes === DRE_NODES_SEED;

  // ── Recalcula a DRE completa por mês ──
  const { dre, overrides, importedFlags } = useMemo(
    () => calcularDrePorMes(historico, regime, dreNodes, MESES, ROW, linhasCfg),
    [historico, regime, dreNodes, MESES, ROW, linhasCfg]
  );

  // Faturamento Gerencial por mês (do banco quando existe, senão da referência):
  // base das colunas de % e das lucratividades em todas as telas.
  const fatGerencial = useMemo(() => Object.fromEntries(dre.map((d) => [d.mes, d.faturamentoGerencial])), [dre]);

  // Ajuste manual de Grupo 222 / Notas Técnicas informado na aba Importar.
  const salvarAjusteGerencial = useCallback((mes, ajustes) => {
    gravar("ajustes-gerenciais", mes, "ajuste manual (tela)", Math.round((ajustes.ajuste222 + ajustes.ajusteNT + (ajustes.ajuste750 || 0)) * 100) / 100, ajustes);
  }, [gravar]);

  const hasData = Object.values(historico).some((h) => Object.keys(h).length > 0);
  const podeGerenciarImportacao = podeImportar(perfil);
  // Só perfis de contabilidade (pode_configurar_layout) veem a tela; a regra de verdade está no banco (RLS).
  const podeConfigurarLayout = persistenceEnabled && Boolean(perfil?.pode_configurar_layout);
  const tabsVisiveis = podeConfigurarLayout ? [...TABS, TAB_LAYOUT] : TABS;

  // O topo do site e sticky e a altura dele MUDA conforme as abas
  // quebram em mais linhas. Qualquer cabecalho de tabela que queira
  // ficar congelado precisa parar logo abaixo dele — por isso a altura
  // vai para uma variavel CSS em vez de um numero chutado no estilo.
  const refTopo = useRef(null);
  useEffect(() => {
    const el = refTopo.current;
    if (!el) return;
    const publicar = () => document.documentElement.style.setProperty("--altura-topo", `${el.offsetHeight}px`);
    publicar();
    const observador = new ResizeObserver(publicar);
    observador.observe(el);
    window.addEventListener("resize", publicar);
    return () => { observador.disconnect(); window.removeEventListener("resize", publicar); };
  }, [authLoading, session]);

  // ── Portões de tela: carregando / login ──
  if (authLoading) {
    return <TelaCarregando T={T} />;
  }
  if (persistenceEnabled && !session) {
    return <TelaLogin T={T} />;
  }

  return (
    <div style={{ minHeight: "100vh", display: "flex", position: "relative", background: T.bg, color: T.text, fontFamily: T.fontBody, transition: "background .15s, color .15s" }}>

      {/* ── BARRA LATERAL (recolhível, tipo Claude) ── */}
      <aside style={{
        width: sidebarAberta ? 232 : 60, flexShrink: 0, transition: "width .18s ease",
        background: `linear-gradient(180deg, ${T.primaryDim} 0%, transparent 240px), ${T.surface}`, borderRight: `1px solid ${T.border}`, display: "flex", flexDirection: "column",
        position: "sticky", top: 0, height: "100vh", overflow: "hidden", zIndex: 1000,
      }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: sidebarAberta ? "space-between" : "center", padding: "14px 12px", borderBottom: `1px solid ${T.border}`, minHeight: 60, boxSizing: "border-box" }}>
          {sidebarAberta && <Logo T={T} height={44} showText={false} />}
          <button onClick={() => setSidebarAberta((v) => !v)} title={sidebarAberta ? "Recolher menu" : "Expandir menu"}
            style={{ background: "transparent", border: `1px solid ${T.borderHi}`, borderRadius: 6, width: 28, height: 28, color: T.textSub, cursor: "pointer", fontSize: 13, flexShrink: 0 }}>
            {sidebarAberta ? "«" : "»"}
          </button>
        </div>

        <nav style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: "10px 8px" }}>
          {tabsVisiveis.map((tab) => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id)} title={!sidebarAberta ? tab.label : undefined}
              style={{
                display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "9px 10px", marginBottom: 2,
                borderRadius: T.rCtl, border: activeTab === tab.id ? `1px solid ${T.glassBorder}` : "1px solid transparent", cursor: "pointer", textAlign: "left",
                background: activeTab === tab.id ? T.primaryDim : "transparent",
                boxShadow: activeTab === tab.id ? `0 0 22px -8px ${T.primary}` : "none",
                color: activeTab === tab.id ? T.primaryText : T.textSub, fontWeight: activeTab === tab.id ? 700 : 500, fontSize: 13,
                justifyContent: sidebarAberta ? "flex-start" : "center",
              }}>
              <span style={{ fontSize: 15, flexShrink: 0, filter: activeTab === tab.id ? "grayscale(1) sepia(1) saturate(7) hue-rotate(-14deg) brightness(1.15)" : "grayscale(1)", opacity: activeTab === tab.id ? 1 : 0.65 }}>{tab.icon}</span>
              {sidebarAberta && <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{tab.label}</span>}
            </button>
          ))}
        </nav>
      </aside>

      {/* ── ÁREA PRINCIPAL ── */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, position: "relative" }}>
        <Cenario T={T} />
        <div ref={refTopo} style={{ background: T.headerGlass, backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)", borderBottom: `1px solid ${T.border}`, padding: "0 20px", minHeight: 60, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 900 }}>
          <div style={{ display: "flex", background: T.bg, border: `1px solid ${T.borderHi}`, borderRadius: 20, padding: 2, flexShrink: 0 }}>
            {["competencia", "competencia-completa", "caixa"].map((r) => (
              <button key={r} onClick={() => setRegime(r)}
                title={r === "competencia-completa" ? "Reatribui cada título ao mês de competência real (não só ano anterior). Validado contra a planilha da gestão em 5 de 7 meses; Abr e Mai têm uma diferença pontual de ~R$ 15.968,69 ainda em apuração." : undefined}
                style={{ border: "none", borderRadius: 18, padding: "6px 14px", fontSize: 11, fontWeight: 700, lineHeight: 1, cursor: "pointer", whiteSpace: "nowrap", background: regime === r ? T.gradient : "transparent", color: regime === r ? T.onPrimary : T.textSub }}>
                {r === "competencia" ? "Competência" : r === "competencia-completa" ? "Competência Completa" : "Caixa"}
              </button>
            ))}
          </div>
          <button onClick={() => setTema(tema === "dark" ? "light" : "dark")} title="Alternar tema claro/escuro" style={{ border: `1px solid ${T.borderHi}`, borderRadius: 20, padding: "6px 14px", fontSize: 11, fontWeight: 700, lineHeight: 1, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0, background: T.surface, color: T.textSub }}>
            {tema === "dark" ? "☀ Claro" : "● Escuro"}
          </button>
          {persistenceEnabled && (
            <span style={{ fontSize: 11, color: T.textSub, display: "flex", alignItems: "center", gap: 8, flexShrink: 0, whiteSpace: "nowrap" }}>
              {perfil?.nome || session?.user?.email} <span style={{ fontSize: 9, fontWeight: 700, color: T.gold, border: `1px solid ${T.gold}55`, borderRadius: 10, padding: "1px 6px" }}>{perfil?.papel || "?"}</span>
              <button onClick={signOut} style={{ background: "transparent", border: `1px solid ${T.borderHi}`, borderRadius: 6, padding: "6px 14px", color: T.textSub, fontSize: 11, lineHeight: 1, cursor: "pointer", whiteSpace: "nowrap" }}>Sair</button>
            </span>
          )}
          {persistenceEnabled && atualizacao && (
            <span title="Quando o script do TI gravou os dados pela última vez (rodada diária, às 06:00)" style={{ fontSize: 11, fontWeight: 600, padding: "6px 12px", lineHeight: 1, borderRadius: 20, whiteSpace: "nowrap", flexShrink: 0,
              color: atualizacao.nivel === "ok" ? T.textSub : atualizacao.nivel === "atencao" ? T.warning : T.danger,
              border: `1px solid ${atualizacao.nivel === "ok" ? T.border : atualizacao.nivel === "atencao" ? T.warning : T.danger}${atualizacao.nivel === "ok" ? "" : "88"}` }}>
              {atualizacao.nivel === "ok" ? "⟳ " : "⚠ "}{atualizacao.texto}{atualizacao.atraso ? ` · ${atualizacao.atraso}` : ""}
            </span>
          )}
          <span style={{ fontSize: 11, fontWeight: 700, padding: "6px 14px", lineHeight: 1, borderRadius: 20, whiteSpace: "nowrap", flexShrink: 0, background: persistenceEnabled ? T.leaf + "1E" : T.warning + "1E", color: persistenceEnabled ? T.leaf : T.warning, border: `1px solid ${(persistenceEnabled ? T.leaf : T.warning)}55` }}>
            {persistenceEnabled ? "● Supabase conectado" : "○ Modo local"}
          </span>
        </div>

      <div className="fp-conteudo" style={{ padding: "28px 32px", maxWidth: 1280, margin: "0 auto", width: "100%", position: "relative", zIndex: 1 }}>
      <AvisoMeses T={T} meses={MESES} status={statusMes} />
      {falhaPersistencia && (
        <div role="alert" style={{ border: `1px solid ${T.warning}`, background: T.warning + "1E", borderRadius: 8, padding: "12px 14px", marginBottom: 18, fontSize: 12, color: T.text, display: "flex", gap: 10, alignItems: "flex-start" }}>
          <b style={{ whiteSpace: "nowrap" }}>⚠ NÃO SALVO</b>
          <span style={{ flex: 1 }}>
            O import de <b>{falhaPersistencia.rotina}</b> ({falhaPersistencia.mes}) apareceu na tela mas <b>não foi gravado no banco</b> — ao recarregar, ele some, e o resto do time não vê.
            Motivo: {falhaPersistencia.motivo}
          </span>
          <button onClick={() => setFalhaPersistencia(null)} style={{ background: "transparent", border: `1px solid ${T.borderHi}`, borderRadius: 6, padding: "4px 10px", color: T.textSub, fontSize: 11, cursor: "pointer" }}>Fechar</button>
        </div>
      )}
      <ErrorBoundary key={activeTab}>
        {activeTab === "import" && (
          podeGerenciarImportacao ? (
            <ImportTab T={T} historico={historico} loading={loading} meses={MESES} onSalvarAjuste={salvarAjusteGerencial}
              handleFile2107={handleFile2107} handleFilesGrupo222={handleFilesGrupo222}
              handleFileTermo1={handleFileLote("124-750", parseGrupo750Termo1Lote, parseGrupo750Termo1Unico)}
              handleFileTermo2={handleFileLote("750-caixa10", parseGrupo750Termo2Lote, parseGrupo750Termo2Unico)}
              handleFileProdutos1464={handleFileProdutos1464}
              handleFileTrimestral={handleFileTrimestral} mesesTrimestral={Object.keys(dadosTrimestral)}
              handleFileClientes={handleFileClientes} mesesClientes={Object.keys(dadosClientes)} />
          ) : (
            <div style={{ textAlign: "center", padding: "60px 0", color: T.textMuted }}>
              <div style={{ fontSize: 32, marginBottom: 10 }}>🔒</div>
              <div>Seu papel (<b>{perfil?.papel}</b>) tem acesso só de consulta. Fale com um importador ou administrador para importar novos arquivos.</div>
            </div>
          )
        )}
        {activeTab === "dre" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 4 }}>
              <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700 }}>DRE — {MESES_LABEL[MESES[0]]} a {MESES_LABEL[MESES[MESES.length - 1]]}/2026</h1>
              <div style={{ display: "flex", background: T.surface, border: `1px solid ${T.borderHi}`, borderRadius: 20, padding: 2 }}>
                {[["ambos", "Ambos"], ["contabil", "Só Contábil"], ["gerencial", "Só Gerencial"]].map(([v, label]) => (
                  <button key={v} onClick={() => setBlocoVisivel(v)} style={{ border: "none", borderRadius: 18, padding: "6px 14px", fontSize: 11, fontWeight: 700, lineHeight: 1, cursor: "pointer", whiteSpace: "nowrap", background: blocoVisivel === v ? T.gradient : "transparent", color: blocoVisivel === v ? T.onPrimary : T.textSub }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <p style={{ color: T.textSub, fontSize: 12, marginBottom: 4 }}>Regime: <b style={{ color: T.text }}>{regime === "competencia" ? "Competência" : regime === "competencia-completa" ? "Competência Completa" : "Caixa"}</b>{regime === "caixa"
                ? " — base da planilha de lucratividade: a DRE contábil mantém os descontos concedidos como lançados; a reclassificação aparece só no bloco gerencial (Descontos 2025, 2026 e por competência)."
                : " — reclassifica a linha 138 (Descontos Concedidos) por mês de origem; por isso Despesas Operacionais, Lucro Operacional da Contábil e as lucratividades diferem da planilha de lucratividade. Use Caixa para comparar com a planilha."}
              {regime === "competencia-completa" && <span style={{ color: T.warning }}> Abr e Mai têm diferença pontual de ~R$ 15.968,69 vs. a planilha da gestão — em apuração com a contabilidade.</span>}
            </p>
            <p style={{ color: T.textMuted, fontSize: 11, marginBottom: 4 }}><span style={{ color: T.leaf }}>■</span> ao vivo (importado) &nbsp; <span style={{ color: T.textSub }}>■</span> referência &nbsp; <span style={{ color: T.gold }}>■</span> lucratividade (%)</p>
            <p style={{ color: T.textMuted, fontSize: 11, marginBottom: 16 }}>💬 = comentário original da contabilidade sobre aquela conta.</p>
            <DreHierarquica T={T} dreNodes={dreNodes} fatGerencial={fatGerencial} meses={MESES} mesesLabel={MESES_LABEL} overrides={overrides} importedFlags={importedFlags} blocoVisivel={blocoVisivel} statusMes={statusMes} />
          </div>
        )}
        {activeTab === "comparativo" && <ComparativoPeriodos T={T} dreNodes={dreNodes} fatGerencial={fatGerencial} meses={MESES_ANALISE} mesesLabel={MESES_LABEL} overrides={overrides} />}
        {activeTab === "resumo" && <ResumoDoMes T={T} dreNodes={dreNodes} fatGerencial={fatGerencial} meses={MESES_ANALISE} mesesLabel={MESES_LABEL} overrides={overrides} />}
        {activeTab === "reconciliacao" && (hasData ? <ReconciliacaoTab T={T} historico={historico} meses={MESES} /> : <EmptyState T={T} onGoImport={() => setActiveTab("import")} />)}
        {activeTab === "anomalias" && <AnomaliasTab T={T} dreNodes={dreNodes} meses={MESES_ANALISE} limiarPct={limiarPct} setLimiarPct={setLimiarPct} overrides={overrides} />}
        {activeTab === "impostos" && <ImpostosTab T={T} dreNodes={dreNodes} dre={dre} meses={MESES_ANALISE} overrides={overrides} />}
        {activeTab === "produtos" && <ProdutosTab T={T} historico={historico} fatGerencialPorMes={fatGerencial} dre={dre} statusMes={statusMes} />}
        {activeTab === "clientes" && <ClientesTab T={T} dadosClientes={dadosClientes} statusMes={statusMes} />}
        {activeTab === "trimestral" && <AnaliseTrimestral T={T} dreNodes={dreNodes} meses={MESES_ANALISE} numeracaoLegada={numeracaoLegada} overrides={overrides} dadosImportados={dadosTrimestral} />}
        {activeTab === "rastreabilidade" && <RastreabilidadeTab T={T} />}
        {activeTab === "layout" && podeConfigurarLayout && (
          <ConfigLinhasGerenciais T={T} linhas={linhasCfg.linhas} valores={linhasCfg.valores} meses={MESES} migracaoPendente={linhasCfg.migracaoPendente} onAlterou={recarregarLinhas} />
        )}
      </ErrorBoundary>
      </div>

      <Rodape T={T} style={{ marginTop: "auto", position: "relative", zIndex: 1 }} />
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// Cenário: o momento memorável da identidade. Um feixe de luz laranja cai do
// topo, com grade de pontos que se dissolve e o nome da marca gigante e quase
// invisível ao fundo. Decorativo: fica atrás do conteúdo e não recebe clique.
function Cenario({ T, altura = 560, palavra = "Fruta Polpa" }) {
  const dissolver = "radial-gradient(34% 62% at 50% 0%, #000 0%, transparent 100%)";
  return (
    <div aria-hidden="true" style={{ position: "absolute", top: 0, left: 0, right: 0, height: altura, overflow: "hidden", pointerEvents: "none", zIndex: 0, WebkitMaskImage: "linear-gradient(180deg, #000 68%, transparent 100%)", maskImage: "linear-gradient(180deg, #000 68%, transparent 100%)" }}>
      <div className="fp-luz" style={{ position: "absolute", inset: 0 }}>
        <div style={{ position: "absolute", inset: 0, background: T.beam }} />
        <div style={{ position: "absolute", inset: 0, background: T.beamCore }} />
        <div style={{ position: "absolute", inset: 0, background: `linear-gradient(90deg, ${T.bg}E6 0%, ${T.bg}99 28%, ${T.bg}00 62%)` }} />
        <div style={{ position: "absolute", inset: 0, backgroundImage: `radial-gradient(${T.dots} 1px, transparent 1.3px)`, backgroundSize: "10px 10px", WebkitMaskImage: dissolver, maskImage: dissolver }} />
      </div>
      <div style={{ position: "absolute", left: "50%", bottom: typeof altura === "number" ? -altura * 0.12 : "-6%", transform: "translateX(-50%)", whiteSpace: "nowrap", fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontWeight: 800, fontSize: "clamp(120px, 21vw, 300px)", lineHeight: 1, letterSpacing: "-0.04em", color: T.ghost, userSelect: "none" }}>
        {palavra}
      </div>
    </div>
  );
}

// Aviso discreto sobre meses que ainda não são definitivos (parcial / em fechamento).
function AvisoMeses({ T, meses, status }) {
  const parciais = mesesParciais(meses, status);
  const fechando = mesesEmFechamento(meses, status);
  if (!parciais.length && !fechando.length) return null;
  const nome = (m) => `${MESES_LABEL[m]}/${m.slice(0, 4)}`;
  const quando = (m) => { const g = status[m]?.geradoEm; return g ? ` (dados de ${String(g.getDate()).padStart(2, "0")}/${String(g.getMonth() + 1).padStart(2, "0")} às ${String(g.getHours()).padStart(2, "0")}:${String(g.getMinutes()).padStart(2, "0")})` : ""; };
  const caixa = (cor, children) => (
    <div role="status" style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 12, fontSize: 12, lineHeight: 1.6, color: T.textSub, border: `1px solid ${cor}66`, background: cor + "14" }}>{children}</div>
  );
  return (
    <>
      {parciais.length > 0 && caixa(T.warning, <><b style={{ color: T.text }}>{parciais.map(nome).join(", ")}: mês parcial</b>{parciais.map(quando).join("")}. Aparece na DRE, no Mix e em Clientes, mas fica fora do Total da DRE e das análises (comparativo, resumo, anomalias, impostos e trimestral), que só usam meses completos.</>)}
      {fechando.length > 0 && caixa(T.gold, <><b style={{ color: T.text }}>{fechando.map(nome).join(", ")}: em fechamento</b>. O mês já terminou, mas a contabilidade ainda pode ajustar valores até o dia 15; os números podem mudar.</>)}
    </>
  );
}

// Rodapé discreto: direitos e autoria, letra miúda, sem chamar atenção.
function Rodape({ T, style }) {
  return (
    <footer style={{ padding: "18px 24px 22px", textAlign: "center", fontSize: 10.5, lineHeight: 1.7, color: T.textMuted, ...style }}>
      <div>© {new Date().getFullYear()} Fruta Polpa. Todos os direitos reservados.</div>
      <div>Sistema desenvolvido pela IN Consultoria.</div>
    </footer>
  );
}

function TelaCarregando({ T }) {
  return <div style={{ minHeight: "100vh", background: T.bg, color: T.textSub, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: T.fontBody }}>Carregando…</div>;
}

function TelaLogin({ T }) {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState(null);
  const [enviando, setEnviando] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setErro(null); setEnviando(true);
    const r = await signIn(email, senha);
    setEnviando(false);
    if (!r.ok) setErro(r.motivo === "Invalid login credentials" ? "E-mail ou senha incorretos." : r.motivo);
  }

  const campo = { width: "100%", background: T.bg, border: `1px solid ${T.borderHi}`, borderRadius: T.rCtl, color: T.text, padding: "12px 14px", fontSize: 14, marginBottom: 16 };
  const rotulo = { fontSize: 12, color: T.textSub, display: "block", marginBottom: 6 };
  const mascara = { WebkitMaskImage: `url(${LOGO_SRC})`, maskImage: `url(${LOGO_SRC})`, WebkitMaskSize: "contain", maskSize: "contain", WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat", WebkitMaskPosition: "center", maskPosition: "center" };

  return (
    <div style={{ minHeight: "100vh", position: "relative", overflow: "hidden", background: T.bg, color: T.text, fontFamily: T.fontBody, display: "flex", flexDirection: "column" }}>
      <Cenario T={T} altura="100%" />

      <main className="fp-login-grid" style={{ flex: 1, position: "relative", zIndex: 1, display: "grid", gridTemplateColumns: "minmax(0, 1.2fr) minmax(320px, 430px)", alignItems: "center", columnGap: "clamp(32px, 6vw, 96px)", rowGap: 40, padding: "56px clamp(24px, 6vw, 96px)", maxWidth: 1360, width: "100%", margin: "0 auto" }}>

        {/* ── Marca: logo original animada + slogan ── */}
        <section className="fp-marca" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", minWidth: 0 }}>
          <div className="fp-entra" style={{ position: "relative", width: "clamp(120px, 12.5vw, 176px)", aspectRatio: String(LOGO_PROPORCAO) }}>
            <div aria-hidden="true" style={{ position: "absolute", inset: "-22%", background: "radial-gradient(closest-side, rgba(255, 90, 26, 0.45), transparent 72%)", filter: "blur(10px)" }} />
            <div className="fp-flutua" style={{ position: "relative", width: "100%", height: "100%" }}>
              <img src={LOGO_SRC} alt="Fruta Polpa" style={{ width: "100%", height: "100%", display: "block" }} />
              <div aria-hidden="true" className="fp-brilho" style={{ position: "absolute", inset: 0, ...mascara }} />
            </div>
          </div>

          <h1 className="fp-entra fp-slogan" style={{ animationDelay: ".35s", marginTop: 34, fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontWeight: 400, lineHeight: 1.25, letterSpacing: "-0.02em", color: T.text, whiteSpace: "nowrap" }}>
            <span style={{ position: "relative", display: "inline-block", isolation: "isolate", padding: "0 0.24em", marginLeft: "-0.24em", marginRight: "0.08em" }}>
              <span aria-hidden="true" className="fp-grifo" style={{ position: "absolute", zIndex: -1, left: 0, right: 0, top: "36%", bottom: "6%", borderRadius: "0.1em 0.18em 0.12em 0.2em", background: T.grifo, boxShadow: T.grifoBrilho }} />
              A melhor
            </span>
            do Brasil
          </h1>
          <p className="fp-entra" style={{ animationDelay: ".85s", marginTop: 24, fontSize: 15, color: T.textSub }}>Sistema de Auditoria Gerencial</p>
        </section>

        {/* ── Acesso ── */}
        <form onSubmit={handleSubmit} className="fp-entra" style={{ ...glass(T), animationDelay: ".7s", padding: "34px 30px", width: "100%" }}>
          <h2 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontWeight: 700, fontSize: 22, marginBottom: 6 }}>Acessar o sistema</h2>
          <p style={{ fontSize: 13, color: T.textSub, marginBottom: 24 }}>Entre com o e-mail e a senha cadastrados.</p>
          <label htmlFor="fp-email" style={rotulo}>E-mail</label>
          <input id="fp-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} style={campo} />
          <label htmlFor="fp-senha" style={rotulo}>Senha</label>
          <input id="fp-senha" type="password" autoComplete="current-password" required value={senha} onChange={(e) => setSenha(e.target.value)} style={{ ...campo, marginBottom: 20 }} />
          {erro && <div role="alert" style={{ color: T.danger, fontSize: 12, marginBottom: 14 }}>{erro}</div>}
          <button type="submit" disabled={enviando} style={{ width: "100%", background: T.gradient, color: T.onPrimary, border: "none", borderRadius: T.rCtl, padding: "13px 0", fontWeight: 700, fontSize: 14, cursor: enviando ? "default" : "pointer", opacity: enviando ? 0.7 : 1, boxShadow: `0 10px 30px -12px ${T.primary}` }}>
            {enviando ? "Entrando…" : "Entrar"}
          </button>
        </form>
      </main>

      <Rodape T={T} style={{ position: "relative", zIndex: 1 }} />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
function ImportTab({ T, historico, loading, meses, onSalvarAjuste, handleFile2107, handleFilesGrupo222, handleFileTermo1, handleFileTermo2, handleFileProdutos1464, handleFileTrimestral, mesesTrimestral, handleFileClientes, mesesClientes }) {
  return (
    <div>
      <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700, marginBottom: 6 }}>Importar relatórios</h1>
      <p style={{ color: T.textSub, fontSize: 13, marginBottom: 24, maxWidth: 680 }}>
        Com o script semanal do Winthor rodando, a DRE contábil, o Faturamento Gerencial, os Grupos 222 e 750, as Notas Técnicas, o Faturamento por Cliente e o Mix de Vendas chegam sozinhos; os imports abaixo servem de contingência e de histórico. A partir de setembro/2026 nenhum import é necessário: os Descontos Concedidos não têm mais estratificação e valem a própria linha da DRE (decisão do Pedro, 05/10/2026).
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(270px, 1fr))", gap: 14 }}>
        <ImportCard T={T} nome="Descontos Concedidos (até ago/2026)" desc="Histórico: lançamentos de desconto do mês (Rotina 2107), cruzados com a data do título original (Rotina 1008). A partir de setembro/2026 não é mais necessário: a estratificação por mês de origem foi encerrada e vale a própria linha da DRE." badge="AUTOMÁTICO" badgeColor={T.leaf} meses={Object.keys(historico["2107"] || {})} loading={loading === "2107"}>
          <label style={botaoStyle(T, false)}>{loading === "2107" ? "Processando…" : "📂 Carregar arquivo"}<input type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={handleFile2107} /></label>
        </ImportCard>
        <ImportCard T={T} nome="Grupo 222" desc="Extrato de despesas do Grupo 222 (Rotina 750), já filtrado pela contabilidade. Pode subir mais de um arquivo de uma vez — o sistema detecta o mês de cada um automaticamente pelas datas dentro dele. Alimenta o ajuste gerencial de Despesas Grupo 222." badge="AUTOMÁTICO" badgeColor={T.leaf} meses={Object.keys(historico["750-222"] || {})} loading={loading === "750-222"}>
          <label style={botaoStyle(T, false)}>{loading === "750-222" ? "Processando…" : "📂 Carregar 1+ arquivos"}<input type="file" accept=".xlsx,.xls" multiple style={{ display: "none" }} onChange={handleFilesGrupo222} /></label>
        </ImportCard>
        <ImportCard T={T} nome="Grupo 750 — Termo 1" desc="Relatório 124, com o total do Grupo 750 de cada mês (aceita o arquivo em lote, uma aba por mês, ou o de um único mês — nesse caso o sistema pergunta qual é o mês). É a maior parte do ajuste gerencial de Grupo 750 — o Termo 2 completa o restante." badge="AUTOMÁTICO" badgeColor={T.leaf} meses={Object.keys(historico["124-750"] || {})} loading={loading === "124-750"}>
          <label style={botaoStyle(T, false)}>{loading === "124-750" ? "Processando…" : "📂 Carregar em lote"}<input type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={handleFileTermo1} /></label>
        </ImportCard>
        <ImportCard T={T} nome="Grupo 750 — Termo 2 (Caixa 10)" desc="Extrato de tesouraria (grupos 538 e 750), com uma curadoria manual da contabilidade pra excluir aportes financeiros que não são despesa operacional — por isso o selo é parcial, não totalmente automático. Aceita lote ou um único mês (o mês é lido das datas). Complementa o Termo 1 no mesmo ajuste." badge="MANUAL PARCIAL" badgeColor={T.warning} meses={Object.keys(historico["750-caixa10"] || {})} loading={loading === "750-caixa10"}>
          <label style={botaoStyle(T, false)}>{loading === "750-caixa10" ? "Processando…" : "📂 Carregar em lote"}<input type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={handleFileTermo2} /></label>
        </ImportCard>
        <ImportCard T={T} nome="Mix de Vendas" desc="Faturamento por produto/sabor (Rotina 1464) — um arquivo só, com todos os meses juntos na mesma aba. Alimenta a aba Mix de Vendas: quantidade vendida, preço médio e participação de cada categoria (Polpa, Açaí, Morango Congelado)." badge="AUTOMÁTICO" badgeColor={T.leaf} meses={Object.keys(historico["1464-produtos"] || {})} loading={loading === "1464-produtos"}>
          <label style={botaoStyle(T, false)}>{loading === "1464-produtos" ? "Processando…" : "📂 Carregar arquivo"}<input type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={handleFileProdutos1464} /></label>
        </ImportCard>
        <ImportCard T={T} nome="Comparativo 2025 x 2026" desc="Relatório 2122, comparando cada conta contábil entre 2025 e 2026 lado a lado — uma aba por mês (JAN, FEV...) no mesmo arquivo. Alimenta a aba Análise Trimestral." badge="AUTOMÁTICO" badgeColor={T.leaf} meses={mesesTrimestral || []} loading={loading === "trimestral"}>
          <label style={botaoStyle(T, false)}>{loading === "trimestral" ? "Processando…" : "📂 Carregar arquivo"}<input type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={handleFileTrimestral} /></label>
        </ImportCard>
        <ImportCard T={T} nome="Faturamento por Cliente" desc="Faturamento por cliente (Rotina 1464) — uma aba por mês (janeiro, fevereiro...) no mesmo arquivo. Alimenta a aba Faturamento por Cliente: ranking, concentração e evolução dos maiores clientes." badge="AUTOMÁTICO" badgeColor={T.leaf} meses={mesesClientes || []} loading={loading === "clientes"}>
          <label style={botaoStyle(T, false)}>{loading === "clientes" ? "Processando…" : "📂 Carregar arquivo"}<input type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={handleFileClientes} /></label>
        </ImportCard>
        <AjusteManualCard T={T} historico={historico} meses={meses || []} onSalvar={onSalvarAjuste} />
      </div>
    </div>
  );
}
// Aceita "1.234,56", "1234,56", "1234.56" e "-500". Vazio = 0. Inválido = NaN.
function parseNumeroBR(txt) {
  const t = String(txt ?? "").trim().replace(/\s/g, "");
  if (t === "") return 0;
  const normal = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  const n = Number(normal);
  return Number.isFinite(n) ? n : NaN;
}

// Ajuste manual do mês: o banco entrega Grupo 222 e Notas Técnicas pela regra
// "vencimento 31/12"; a contabilidade às vezes marca linhas à mão ou faz ajustes
// fora do extrato (manual de composição). O valor informado aqui é SOMADO ao do banco.
function AjusteManualCard({ T, historico, meses, onSalvar }) {
  const [mes, setMes] = useState("");
  const [a222, setA222] = useState("");
  const [aNT, setANT] = useState("");
  const [a750, setA750] = useState("");
  const [msg, setMsg] = useState("");
  const salvos = historico["ajustes-gerenciais"] || {};
  const formatar = (n) => String(n ?? 0).replace(".", ",");

  function escolher(m) {
    setMes(m); setMsg("");
    if (!m) { setA222(""); setANT(""); setA750(""); return; }
    const e = salvos[m]?.extra;
    setA222(formatar(e?.ajuste222 ?? AJUSTES_SEED.grupo222[m] ?? 0));
    setANT(formatar(e?.ajusteNT ?? AJUSTES_SEED.notasTecnicas[m] ?? 0));
    setA750(formatar(e?.ajuste750 ?? AJUSTES_SEED.grupo750[m] ?? 0));
  }
  function salvar() {
    const v222 = parseNumeroBR(a222), vNT = parseNumeroBR(aNT), v750 = parseNumeroBR(a750);
    if (!mes || Number.isNaN(v222) || Number.isNaN(vNT) || Number.isNaN(v750)) { setMsg("Escolha o mês e informe valores numéricos (ex: 1.234,56 ou -500)."); return; }
    onSalvar(mes, { ajuste222: v222, ajusteNT: vNT, ajuste750: v750 });
    setMsg("Ajuste salvo.");
  }
  const campo = { width: "100%", boxSizing: "border-box", background: T.bg, color: T.text, border: `1px solid ${T.border}`, borderRadius: 6, padding: "6px 8px", fontSize: 12 };
  const rotulo = { fontSize: 10, color: T.textMuted, fontWeight: 700, marginTop: 8, marginBottom: 3 };

  return (
    <ImportCard T={T} nome="Ajuste manual — Grupos 222, 750 e Notas Técnicas" desc="Valor somado ao que veio do banco (positivo soma, negativo reduz), conforme o manual de composição da contabilidade. Já vem preenchido com o histórico de jan a ago/2026." badge="MANUAL" badgeColor={T.warning} meses={Object.keys(salvos)} loading={false}>
      <select value={mes} onChange={(e) => escolher(e.target.value)} style={campo}>
        <option value="">Escolha o mês…</option>
        {meses.map((m) => <option key={m} value={m}>{MESES_LABEL[m]}/{m.slice(0, 4)}</option>)}
      </select>
      <div style={rotulo}>AJUSTE NO GRUPO 222 (R$)</div>
      <input value={a222} onChange={(e) => setA222(e.target.value)} placeholder="0" style={campo} />
      <div style={rotulo}>AJUSTE NAS NOTAS TÉCNICAS (R$)</div>
      <input value={aNT} onChange={(e) => setANT(e.target.value)} placeholder="0" style={campo} />
      <div style={rotulo}>AJUSTE NO GRUPO 750 (R$)</div>
      <input value={a750} onChange={(e) => setA750(e.target.value)} placeholder="0" style={campo} />
      <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10 }}>
        <button onClick={salvar} style={botaoStyle(T, true)}>Salvar ajuste</button>
        {msg && <span style={{ fontSize: 11, color: T.textSub }}>{msg}</span>}
      </div>
    </ImportCard>
  );
}

function ImportCard({ T, nome, desc, badge, badgeColor, meses, loading, children }) {
  return (
    <div style={{ ...glass(T), padding: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
        <div style={{ fontWeight: 700, fontSize: 14, flex: 1, minWidth: 0 }}>{nome}</div>
        <span style={{ fontSize: 9, color: badgeColor, fontWeight: 700, border: `1px solid ${badgeColor}55`, borderRadius: 20, padding: "3px 8px", whiteSpace: "nowrap", flexShrink: 0, lineHeight: 1 }}>{badge}</span>
      </div>
      <div style={{ fontSize: 11, color: T.textMuted, marginTop: 3, marginBottom: 10 }}>{desc}</div>
      <div style={{ fontSize: 11, color: T.textSub, marginBottom: 12 }}>{meses.length === 0 ? "Nenhum mês importado ainda" : `${meses.length} mês(es): ${meses.sort().map((m) => MESES_LABEL[m] || m).join(", ")}`}</div>
      {children}
    </div>
  );
}
function botaoStyle(T, destaque) {
  return { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, background: destaque ? T.gold + "1E" : T.gradient, color: destaque ? T.gold : T.onPrimary, border: destaque ? `1px solid ${T.gold}55` : "none", borderRadius: 10, padding: "8px 16px", cursor: "pointer" };
}

// ═══════════════════════════════════════════════════════════════════
function ReconciliacaoTab({ T, historico, meses }) {
  return (
    <div>
      <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700, marginBottom: 6 }}>Reconciliação {MESES_LABEL[meses[0]]}-{MESES_LABEL[meses[meses.length - 1]]}/2026</h1>
      <p style={{ color: T.textSub, fontSize: 13, marginBottom: 22, maxWidth: 680 }}>Cada valor importado é comparado ao número já validado na auditoria manual (13-20/08/2026).</p>
      <ReconciliacaoSecao T={T} meses={meses} titulo="Linha 138 — Descontos Concedidos" hist={historico["2107"]} getValor={(h) => h.extra?.saldoCaixa} oficial={OFICIAL_SEED["138"]} soComparaCompetencia
        notaRegime="Comparado sempre em regime de caixa (bruto), porque a referência oficial desta linha passou a usar essa base em 18/09 — ver decisão registrada em dreReference.js." />
      <ReconciliacaoSecao T={T} meses={meses} titulo="Linha 209 — Despesas Grupo 222" hist={historico["750-222"]} getValor={(h) => h.valor} oficial={OFICIAL_SEED["209"]} soComparaCompetencia />
      <ReconciliacaoSecao T={T} meses={meses} titulo="Linha 211 — Grupo 750 (termo 1 + termo 2)" hist={combinarTermos(historico["124-750"], historico["750-caixa10"])} getValor={(h) => h.valor} oficial={OFICIAL_SEED["211"]} soComparaCompetencia />
    </div>
  );
}
function combinarTermos(t1, t2) {
  if (!t1 && !t2) return null;
  const meses = new Set([...Object.keys(t1 || {}), ...Object.keys(t2 || {})]);
  const out = {};
  meses.forEach((mes) => {
    const a = t1?.[mes], b = t2?.[mes];
    if (!a && !b) return;
    out[mes] = { valor: Math.round(((a?.valor || 0) + (b?.valor || 0)) * 100) / 100, arquivo: [a?.arquivo, b?.arquivo].filter(Boolean).join(" + "), parcial: !a || !b };
  });
  return out;
}
function ReconciliacaoSecao({ T, meses, titulo, hist, getValor, oficial, soComparaCompetencia, notaRegime }) {
  if (!hist || Object.keys(hist).length === 0) return <div style={{ marginBottom: 22 }}><h2 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 16, fontWeight: 700, marginBottom: 8 }}>{titulo}</h2><div style={{ color: T.textMuted, fontSize: 12 }}>Ainda não importado.</div></div>;
  return (
    <div style={{ marginBottom: 28 }}>
      <h2 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 16, fontWeight: 700, marginBottom: notaRegime ? 4 : 10 }}>{titulo}</h2>
      {notaRegime && <p style={{ color: T.textMuted, fontSize: 11, marginBottom: 10, maxWidth: 680 }}>{notaRegime}</p>}
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead><tr>{["Mês", "Importado", "Oficial", "Status", "Arquivo"].map((h) => <th key={h} style={{ textAlign: "left", padding: "8px 12px", color: T.textMuted, fontWeight: 700, fontSize: 10, borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
          <tbody>
            {meses.map((mes) => {
              const h = hist[mes]; if (!h) return null;
              const valor = getValor(h);
              const of = oficial[mes];
              const bate = soComparaCompetencia && of !== undefined && Math.abs(Math.abs(valor) - Math.abs(of)) < 0.5;
              return (
                <tr key={mes}>
                  <td style={{ padding: "7px 12px", borderBottom: `1px solid ${T.border}`, fontWeight: 700 }}>{MESES_LABEL[mes]} {h.substituiu && <span style={{ color: T.gold }}>↻</span>} {h.parcial && <span style={{ color: T.warning }}>½</span>}</td>
                  <td style={{ padding: "7px 12px", borderBottom: `1px solid ${T.border}` }}>{fmt(valor)}</td>
                  <td style={{ padding: "7px 12px", borderBottom: `1px solid ${T.border}`, color: T.textMuted }}>{soComparaCompetencia ? fmt(of) : "n/a (caixa)"}</td>
                  <td style={{ padding: "7px 12px", borderBottom: `1px solid ${T.border}` }}>{!soComparaCompetencia ? "—" : bate ? <span style={{ color: T.leaf, fontWeight: 700 }}>✅</span> : <span style={{ color: T.danger, fontWeight: 700 }}>❌</span>}</td>
                  <td style={{ padding: "7px 12px", borderBottom: `1px solid ${T.border}`, color: T.textMuted, fontSize: 10 }}>{h.arquivo}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
function AnomaliasTab({ T, dreNodes, meses, limiarPct, setLimiarPct, overrides }) {
  const [mesFiltro, setMesFiltro] = useState("todos");
  const [valorMinimo, setValorMinimo] = useState(0);
  const [porFechamento, setPorFechamento] = useState(false);
  const [ordenarPor, setOrdenarPor] = useState("delta");
  const [ordemDesc, setOrdemDesc] = useState(true);

  const todosAchados = useMemo(
    () => detectarAnomaliasTodasLinhas(dreNodes, overrides, limiarPct, meses, { porFechamento }),
    [dreNodes, overrides, limiarPct, meses, porFechamento]
  );

  const achados = useMemo(() => {
    let lista = mesFiltro === "todos" ? todosAchados : todosAchados.filter((a) => a.mes === mesFiltro);
    if (valorMinimo > 0) lista = lista.filter((a) => Math.abs(a.delta) >= valorMinimo);
    lista = [...lista].sort((a, b) => {
      const va = ordenarPor === "valor" ? a.valor : Math.abs(a[ordenarPor]);
      const vb = ordenarPor === "valor" ? b.valor : Math.abs(b[ordenarPor]);
      return ordemDesc ? vb - va : va - vb;
    });
    return lista;
  }, [todosAchados, mesFiltro, valorMinimo, ordenarPor, ordemDesc]);

  const ocultadasPeloValor = useMemo(() => {
    if (valorMinimo <= 0) return 0;
    const base = mesFiltro === "todos" ? todosAchados : todosAchados.filter((a) => a.mes === mesFiltro);
    return base.length - achados.length;
  }, [todosAchados, mesFiltro, valorMinimo, achados.length]);

  function ordenarColuna(campo) {
    if (ordenarPor === campo) setOrdemDesc((v) => !v);
    else { setOrdenarPor(campo); setOrdemDesc(true); }
  }
  function setaOrdenacao(campo) {
    if (ordenarPor !== campo) return "";
    return ordemDesc ? " \u25be" : " \u25b4";
  }

  const mesesComDados = useMemo(() => Array.from(new Set(todosAchados.map((a) => a.mes))).sort(), [todosAchados]);
  const sufixo = porFechamento ? " / fech." : "";

  return (
    <div>
      <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700, marginBottom: 8 }}>Anomalias — fora da curva</h1>
      <p style={{ color: T.textSub, fontSize: 13, marginBottom: 10, maxWidth: 760 }}>
        Cada uma das 186 linhas da DRE (totais e contas sintéticas — inclusive as que ficam ocultas por padrão na árvore) é comparada mês a mês com a <b>média dos 3 meses anteriores</b>. Só aparecem aqui as contas cuja variação passou do limite de sensibilidade definido abaixo — isso serve para a contabilidade antecipar justificativas antes da diretoria perguntar.
      </p>
      <p style={{ color: T.textMuted, fontSize: 12, marginBottom: 16, maxWidth: 760 }}>
        Use os dois filtros juntos: a <b>sensibilidade (%)</b> diz o quanto a conta se moveu; o <b>impacto mínimo (R$)</b> diz se esse movimento vale a conversa. Uma conta de média R$ 93 que foi para R$ 500 varia +438%, mas move só R$ 407 — com impacto mínimo em R$ 5.000 ela some da lista.
      </p>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 700 }}>
          {achados.length} conta(s) fora da curva {mesFiltro !== "todos" && `em ${MESES_LABEL[mesFiltro]}`}
          {ocultadasPeloValor > 0 && <span style={{ fontWeight: 400, color: T.textMuted }}> &nbsp;·&nbsp; {ocultadasPeloValor} ocultada(s) por impacto abaixo de {fmtR(valorMinimo)}</span>}
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ fontSize: 12, color: T.textSub, display: "flex", alignItems: "center", gap: 8 }}>Mês:
            <select value={mesFiltro} onChange={(e) => setMesFiltro(e.target.value)} style={{ background: T.surface, border: `1px solid ${T.borderHi}`, borderRadius: 6, color: T.text, padding: "4px 8px", fontSize: 12 }}>
              <option value="todos">Todos</option>
              {mesesComDados.map((m) => <option key={m} value={m}>{MESES_LABEL[m]}</option>)}
            </select>
          </label>
          <label style={{ fontSize: 12, color: T.textSub, display: "flex", alignItems: "center", gap: 8 }} title="Esconde as anomalias cuja diferença em R$ (mês − média dos 3 meses) for menor que este valor. Evita alarme de % alto sobre base pequena.">Impacto mínimo:
            <span>R$</span>
            <input type="number" min={0} step={1000} value={valorMinimo} onChange={(e) => setValorMinimo(Math.max(0, Number(e.target.value) || 0))} style={{ width: 90, background: T.surface, border: `1px solid ${T.borderHi}`, borderRadius: 6, color: T.text, padding: "4px 8px" }} />
          </label>
          <label style={{ fontSize: 12, color: T.textSub, display: "flex", alignItems: "center", gap: 8 }}>Sensibilidade:
            <input type="number" value={limiarPct} onChange={(e) => setLimiarPct(Number(e.target.value))} style={{ width: 56, background: T.surface, border: `1px solid ${T.borderHi}`, borderRadius: 6, color: T.text, padding: "4px 8px" }} /> %
          </label>
          <label style={{ fontSize: 12, color: T.textSub, display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }} title="Compara valor por fechamento (÷ nº de sextas-feiras do mês) em vez do valor cheio — evita acusar anomalia só porque o mês teve 5 fechamentos contra 4 dos anteriores.">
            <input type="checkbox" checked={porFechamento} onChange={(e) => setPorFechamento(e.target.checked)} />
            Por fechamento
          </label>
        </div>
      </div>

      {porFechamento && (
        <div style={{ fontSize: 11, color: T.gold, marginBottom: 10 }}>
          ⚙ Valores divididos pelo nº de fechamentos (sextas-feiras) de cada mês — {meses.map((m) => `${MESES_LABEL[m]} ${fechamentosNoMes(m)}`).join(" · ")}
        </div>
      )}

      <div style={{ maxHeight: "calc(100vh - 360px)", overflow: "auto", border: `1px solid ${T.border}`, borderRadius: 8 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead><tr>
            <th style={{ ...thAnomalia(T) }}>Mês</th>
            <th style={{ ...thAnomalia(T) }}>Linha</th>
            <th style={{ ...thAnomalia(T) }}>Conta</th>
            <th style={{ ...thAnomalia(T) }}>Tipo</th>
            <th style={{ ...thAnomalia(T), cursor: "pointer" }} onClick={() => ordenarColuna("valor")}>Valor{sufixo}{setaOrdenacao("valor")}</th>
            <th style={{ ...thAnomalia(T) }}>Média 3 meses{sufixo}</th>
            <th style={{ ...thAnomalia(T), cursor: "pointer", color: T.gold }} onClick={() => ordenarColuna("delta")} title="Diferença em R$ entre o valor do mês e a média dos 3 meses anteriores. É o tamanho real do impacto.">Diferença (R$){setaOrdenacao("delta")}</th>
            <th style={{ ...thAnomalia(T), cursor: "pointer" }} onClick={() => ordenarColuna("variacaoPct")}>Variação{setaOrdenacao("variacaoPct")}</th>
            <th style={{ ...thAnomalia(T) }}>Nível</th>
          </tr></thead>
          <tbody>
            {achados.map((a, i) => (
              <tr key={i} style={{ background: a.isTotal ? T.goldDim : "transparent" }}>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}`, fontWeight: 700 }}>{MESES_LABEL[a.mes]}</td>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}`, color: T.textMuted }}>{a.row}</td>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}` }}>
                  {a.label}
                  {a.secao && <div style={{ fontSize: 10, color: T.textMuted }}>{a.secao}</div>}
                </td>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}` }}>
                  {a.isTotal ? <span style={{ fontSize: 9, fontWeight: 700, color: T.gold, border: `1px solid ${T.gold}55`, borderRadius: 4, padding: "1px 5px" }}>TOTAL</span> : <span style={{ fontSize: 9, color: T.textMuted }}>detalhe</span>}
                </td>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap" }}>{fmtR(a.valor)}</td>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}`, color: T.textMuted, whiteSpace: "nowrap" }}>{fmtR(a.media)}</td>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}`, fontWeight: 700, whiteSpace: "nowrap", color: a.delta > 0 ? T.leaf : T.danger }}>
                  {fmtDelta(a.delta)}
                </td>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}`, fontWeight: 700, color: a.variacaoPct > 0 ? T.leaf : T.danger }}>{a.variacaoPct > 0 ? "+" : ""}{a.variacaoPct.toFixed(2)}%</td>
                <td style={{ padding: "6px 10px", borderBottom: `1px solid ${T.border}` }}><AnomalyBadge T={T} nivel={a.nivel} variacaoPct={null} /></td>
              </tr>
            ))}
            {achados.length === 0 && (
              <tr><td colSpan={9} style={{ padding: 20, textAlign: "center", color: T.textMuted }}>
                Nenhuma conta fora da curva com esses filtros{mesFiltro !== "todos" ? " neste mês" : ""}.
                {valorMinimo > 0 && " Tente baixar o impacto mínimo."}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
function thAnomalia(T) {
  return { textAlign: "left", padding: "8px 10px", color: T.textMuted, fontWeight: 700, fontSize: 10, borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap", position: "sticky", top: 0, background: T.bg, zIndex: 1 };
}
function fmtR(n) { if (n == null) return "—"; return "R$ " + n.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 0 }); }
// Delta em R$ sempre com ícone + sinal (nunca só cor — acessibilidade).
function fmtDelta(n) {
  if (n == null) return "—";
  const sinal = n > 0 ? "▲ +" : n < 0 ? "▼ −" : "= ";
  return sinal + "R$ " + Math.abs(n).toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

// ═══════════════════════════════════════════════════════════════════
function ImpostosTab({ T, dreNodes, dre, meses, overrides }) {
  const dreDoMes = useMemo(() => Object.fromEntries(dre.map((d) => [d.mes, d])), [dre]);
  const linhas = useMemo(() => meses.map((mes) => calcularCargaTributaria(mes, dreNodes, overrides, dreDoMes[mes])), [dreNodes, meses, overrides, dreDoMes]);
  return (
    <div>
      <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700, marginBottom: 8 }}>Receita × Lucro × Impostos</h1>
      <p style={{ color: T.textSub, fontSize: 13, marginBottom: 20, maxWidth: 680 }}>
        Comparativo direto entre os três: quanto entra (Receita Bruta), quanto sobra (Lucro com Subvenções) e quanto vai para impostos (ICMS s/venda + PIS + COFINS + Despesas Tributárias + Provisão CSLL/IRPJ), mês a mês.
      </p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead><tr>
            <th style={{ textAlign: "left", padding: "8px 10px", color: T.textMuted, fontWeight: 700, fontSize: 10, borderBottom: `1px solid ${T.border}` }}></th>
            {meses.map((m) => <th key={m} style={{ textAlign: "right", padding: "8px 10px", color: T.textMuted, fontWeight: 700, fontSize: 10, borderBottom: `1px solid ${T.border}` }}>{MESES_LABEL[m]}</th>)}
          </tr></thead>
          <tbody>
            <tr style={{ background: T.card }}>
              <td style={{ padding: "8px 10px", fontWeight: 700, borderBottom: `1px solid ${T.border}` }}>Receita Bruta</td>
              {linhas.map((l) => <td key={l.mes} style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700, borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap" }}>{fmtR(l.receita)}</td>)}
            </tr>
            <tr>
              <td style={{ padding: "8px 10px", borderBottom: `1px solid ${T.border}`, color: T.danger }}>(−) Total de Impostos</td>
              {linhas.map((l) => <td key={l.mes} style={{ padding: "8px 10px", textAlign: "right", borderBottom: `1px solid ${T.border}`, color: T.danger, whiteSpace: "nowrap" }}>{fmtR(l.impostos)}</td>)}
            </tr>
            <tr style={{ background: T.card }}>
              <td style={{ padding: "8px 10px", fontWeight: 700, borderBottom: `1px solid ${T.border}`, color: T.leaf }}>(=) Lucro com Subvenções</td>
              {linhas.map((l) => <td key={l.mes} style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700, borderBottom: `1px solid ${T.border}`, color: T.leaf, whiteSpace: "nowrap" }}>{fmtR(l.lucro)}</td>)}
            </tr>
            <tr>
              <td style={{ padding: "8px 10px", borderBottom: `1px solid ${T.border}`, color: T.textMuted, fontSize: 11 }}>% Impostos / Receita</td>
              {linhas.map((l) => <td key={l.mes} style={{ padding: "8px 10px", textAlign: "right", borderBottom: `1px solid ${T.border}`, color: T.textMuted, fontSize: 11, whiteSpace: "nowrap" }}>{l.pctImpostoReceita?.toFixed(2)}%</td>)}
            </tr>
            <tr>
              <td style={{ padding: "8px 10px", borderBottom: `1px solid ${T.border}`, color: T.gold, fontSize: 11 }}>% Lucro / Receita</td>
              {linhas.map((l) => <td key={l.mes} style={{ padding: "8px 10px", textAlign: "right", borderBottom: `1px solid ${T.border}`, color: T.gold, fontSize: 11, whiteSpace: "nowrap" }}>{l.pctLucroReceita?.toFixed(2)}%</td>)}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
// ═══════════════════════════════════════════════════════════════════
// Alturas fixas das duas faixas congeladas da tabela do Mix. Precisam
// ser numero conhecido porque a segunda faixa (o departamento) para
// logo abaixo da primeira.
const ALTURA_CABECALHO = 30;
const ALTURA_DEPARTAMENTO = 30;

function ProdutosTab({ T, historico, fatGerencialPorMes, dre, statusMes = {} }) {
  const dados1464 = historico["1464-produtos"] || {};
  const mesesDisponiveis = Object.keys(dados1464).sort();
  const [mesSelecionado, setMesSelecionado] = useState(mesesDisponiveis[mesesDisponiveis.length - 1] || null);
  useEffect(() => {
    if (mesesDisponiveis.length && !mesesDisponiveis.includes(mesSelecionado)) {
      setMesSelecionado(mesesDisponiveis[mesesDisponiveis.length - 1]);
    }
  }, [mesesDisponiveis.join(",")]);

  if (mesesDisponiveis.length === 0) {
    return (
      <div>
        <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700, marginBottom: 8 }}>Mix de Vendas</h1>
        <p style={{ color: T.textSub, fontSize: 13, marginBottom: 20, maxWidth: 640 }}>
          Quantidade vendida, preço médio e participação por sabor (Rotina 1464), com ticket médio da empresa e comparativo visual com a lucratividade do mês.
        </p>
        <div style={{ textAlign: "center", padding: "40px 0", color: T.textMuted }}>Nenhum dado importado ainda — vá em "Importar" e carregue o arquivo "Mix de Vendas".</div>
      </div>
    );
  }

  const registroMes = dados1464[mesSelecionado];
  const dadosMes = registroMes?.extra;
  if (!dadosMes || !Array.isArray(dadosMes.produtos)) {
    return (
      <div>
        <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700, marginBottom: 8 }}>Mix de Vendas</h1>
        <div style={{ textAlign: "center", padding: "40px 0", color: T.textMuted }}>Não consegui carregar os dados desse mês. Tenta reimportar o arquivo "Mix de Vendas" na aba Importar.</div>
      </div>
    );
  }
  const fatGerencial = fatGerencialPorMes?.[mesSelecionado];
  const ticketMedio = calcularTicketMedio(fatGerencial, dadosMes.totalQuantidade);
  // Lucratividades já calculadas (em %) pela DRE do mês. Antes isto lia as linhas 214 e 204 por
  // número fixo — e a planilha foi reestruturada, então apontava para Notas Técnicas e Lucro Operacional.
  const dreDoMes = dre?.find((d) => d.mes === mesSelecionado);
  const lucratividadeGerencial = dreDoMes?.lucratividadeGerencial ?? null;
  const lucratividadeContabil = dreDoMes?.lucratividadeContabil ?? null;
  const maiorFaturamento = Math.max(1, ...dadosMes.produtos.map((p) => p.faturamento || 0));
  // Exibição em ordem alfabética por descrição, separada por departamento
  // comercial (Polpas / Açaí / Morango Congelado). A regra de classificação
  // mora em src/lib/departamentos.js.
  const departamentos = agruparPorDepartamento(dadosMes.produtos, dadosMes.totalFaturamento);

  return (
    <div>
      <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700, marginBottom: 8 }}>Mix de Vendas</h1>
      <p style={{ color: T.textSub, fontSize: 13, marginBottom: 8, maxWidth: 680 }}>
        Quantidade vendida, preço médio e participação por sabor (Rotina 1464), <b>separados por departamento comercial</b> e em ordem alfabética dentro de cada um. O painel abaixo é <b>comparativo visual</b>, não um coeficiente estatístico — com 7 meses de histórico, uma correlação formal seria pouco confiável; aqui o objetivo é permitir enxergar o padrão a olho.
      </p>
      <label style={{ fontSize: 12, color: T.textSub, display: "flex", alignItems: "center", gap: 8, marginBottom: 20 }}>Mês:
        <select value={mesSelecionado} onChange={(e) => setMesSelecionado(e.target.value)} style={{ background: T.surface, border: `1px solid ${T.borderHi}`, borderRadius: 6, color: T.text, padding: "5px 10px", fontSize: 12 }}>
          {mesesDisponiveis.map((m) => <option key={m} value={m}>{MESES_LABEL[m] || m}{statusMes[m]?.emAndamento ? " (parcial)" : ""}</option>)}
        </select>
      </label>

      {/* Painel comparativo */}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 24 }}>
        <StatCard T={T} label="Ticket Médio" value={ticketMedio != null ? `R$ ${ticketMedio.toFixed(2)}` : "—"} sub="Fat. Gerencial ÷ qtd. total vendida" accent={T.primary} />
        <StatCard T={T} label="Lucratividade Gerencial" value={lucratividadeGerencial != null ? `${lucratividadeGerencial.toFixed(2)}%` : "—"} accent={T.gold} />
        <StatCard T={T} label="Lucratividade Contábil" value={lucratividadeContabil != null ? `${lucratividadeContabil.toFixed(2)}%` : "—"} accent={T.textSub} />
        <StatCard T={T} label="Qtd. Total Vendida" value={dadosMes.totalQuantidade.toLocaleString("pt-BR")} sub="unidades no mês" accent={T.leaf} />
      </div>

      {/* Resumo por departamento comercial — cada um com o ticket médio próprio */}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 24 }}>
        {departamentos.map((dep) => (
          <StatCard
            key={dep.id}
            T={T}
            label={`${dep.label} · ticket médio`}
            value={dep.ticketMedio != null ? `R$ ${dep.ticketMedio.toFixed(2)}` : "—"}
            sub={`R$ ${dep.totalFaturamento.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ÷ ${dep.totalQuantidade.toLocaleString("pt-BR")} un. · ${dep.pctParticipacao.toFixed(2)}% do faturamento · ${dep.produtos.length} ${dep.produtos.length === 1 ? "item" : "itens"}`}
            accent={T.text}
          />
        ))}
      </div>

      {/* Tabela de produtos, por departamento, em ordem alfabética.
          O cabeçalho fica congelado: a rolagem acontece dentro da caixa,
          não na página, e os <th> ficam grudados no topo dela. Por isso
          borderCollapse é "separate" — com "collapse" a borda do cabeçalho
          fixo some ao rolar. */}
      <div>
        <table style={{ width: "100%", minWidth: 700, borderCollapse: "separate", borderSpacing: 0, fontSize: 12 }}>
          <thead><tr>
            {["Sabor", "Qtd.", "Faturamento", "Preço Médio", "% Participação", "Mix"].map((h) => (
              <th key={h} style={{
                textAlign: "left", padding: "0 10px", height: ALTURA_CABECALHO, color: T.textMuted, fontWeight: 700, fontSize: 10,
                whiteSpace: "nowrap", position: "sticky", top: "var(--altura-topo, 0px)", zIndex: 3,
                background: T.bg, boxShadow: `inset 0 -1px 0 ${T.borderHi}`,
              }}>{h}</th>
            ))}
          </tr></thead>
          {departamentos.map((dep) => (
            <tbody key={dep.id}>
              <tr>
                <th colSpan={6} style={{
                  textAlign: "left", padding: "0 10px", height: ALTURA_DEPARTAMENTO, background: T.surface,
                  boxShadow: `inset 0 2px 0 ${T.borderHi}, inset 0 -1px 0 ${T.border}`,
                  fontSize: 11, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: T.text,
                  position: "sticky", top: `calc(var(--altura-topo, 0px) + ${ALTURA_CABECALHO}px)`, zIndex: 2,
                }}>
                  ▸ {dep.label}
                  <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0, color: T.textSub, marginLeft: 8 }}>
                    {dep.produtos.length} {dep.produtos.length === 1 ? "item" : "itens"} · A → Z · ticket médio {dep.ticketMedio != null ? `R$ ${dep.ticketMedio.toFixed(2)}` : "—"}
                  </span>
                </th>
              </tr>
              {dep.produtos.map((p) => (
                <tr key={p.codigo}>
                  <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.border}` }}>{p.descricao}</td>
                  <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap" }}>{p.quantidade.toLocaleString("pt-BR")}</td>
                  <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap" }}>R$ {p.faturamento.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                  <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap" }}>R$ {p.precoMedio?.toFixed(2)}</td>
                  <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap" }}>{p.pctParticipacao.toFixed(2)}%</td>
                  <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.border}`, minWidth: 140 }}>
                    <div style={{ background: T.border, borderRadius: 3, height: 8, width: "100%" }}>
                      <div style={{ background: T.primary, borderRadius: 3, height: 8, width: `${(p.faturamento / maiorFaturamento) * 100}%` }} />
                    </div>
                  </td>
                </tr>
              ))}
              <tr>
                <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.borderHi}`, fontWeight: 700 }}>Subtotal {dep.label}</td>
                <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.borderHi}`, fontWeight: 700, whiteSpace: "nowrap" }}>{dep.totalQuantidade.toLocaleString("pt-BR")}</td>
                <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.borderHi}`, fontWeight: 700, whiteSpace: "nowrap" }}>R$ {dep.totalFaturamento.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td title="Ticket médio da categoria: faturamento ÷ quantidade" style={{ padding: "7px 10px", borderBottom: `1px solid ${T.borderHi}`, fontWeight: 700, whiteSpace: "nowrap" }}>
                  {dep.ticketMedio != null ? `R$ ${dep.ticketMedio.toFixed(2)}` : "—"}
                </td>
                <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.borderHi}`, fontWeight: 700, whiteSpace: "nowrap" }}>{dep.pctParticipacao.toFixed(2)}%</td>
                <td style={{ padding: "7px 10px", borderBottom: `1px solid ${T.borderHi}` }}></td>
              </tr>
            </tbody>
          ))}
        </table>
      </div>
      <p style={{ color: T.textMuted, fontSize: 11, marginTop: 12, maxWidth: 700 }}>
        O <b>ticket médio da categoria</b> é o faturamento dela dividido pela quantidade dela — não é a média dos preços médios dos sabores, que ignoraria o peso de cada um. Ele aparece na coluna "Preço Médio" da linha de subtotal.
      </p>
      <p style={{ color: T.textMuted, fontSize: 11, marginTop: 6, maxWidth: 700 }}>
        A Rotina 1464 não traz o departamento: ele é deduzido da descrição do produto (regra em <code>src/lib/departamentos.js</code>). Cuidado com a pegadinha: a marca "FRUTA POLPA" está dentro da descrição de todo produto, então a palavra "polpa" não separa nada — o que identifica o Morango Congelado é a palavra <b>congelado</b>. Produto classificado errado se corrige pelo código em <code>DEPARTAMENTO_POR_CODIGO</code>.
      </p>

      <MixEvolucao T={T} dados1464={dados1464} statusMes={statusMes} />
    </div>
  );
}

function RastreabilidadeTab({ T }) {
  return (
    <div>
      <h1 style={{ fontFamily: T.fontDisplay, fontStretch: T.displayStretch, fontSize: 26, fontWeight: 700, marginBottom: 8 }}>Rastreabilidade</h1>
      <p style={{ color: T.textSub, fontSize: 13, maxWidth: 640 }}>
        {persistenceEnabled
          ? "O histórico completo de lotes por mês/rotina já é gravado no Supabase, incluindo versões substituídas. Uma consulta detalhada por lote será adicionada em uma próxima etapa."
          : "Depende do Supabase estar conectado para consultar o histórico completo de lotes por mês/rotina."}
      </p>
    </div>
  );
}
function EmptyState({ T, onGoImport }) {
  return (
    <div style={{ textAlign: "center", padding: "60px 0", color: T.textMuted }}>
      <div style={{ marginBottom: 12 }}>Nenhum dado importado ainda.</div>
      <button onClick={onGoImport} style={{ background: T.primary, color: T.onPrimary, border: "none", borderRadius: 6, padding: "8px 18px", fontWeight: 700, cursor: "pointer" }}>Ir para Importar</button>
    </div>
  );
}
