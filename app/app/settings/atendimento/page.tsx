/**
 * Configurações → Distribuição de atendimento (issue #144).
 *
 * A TELA QUE FALTAVA. O rodízio entre atendentes (`settings.routing.mode =
 * round_robin`, worker em `lib/routing/`) e a restrição de visibilidade por
 * atendente (`settings.visibility_mode`, RLS em `fn_can_view_lead` /
 * `fn_can_view_conversation`) existem inteiros no backend desde a fase G4/G5 —
 * e não havia UMA tela no produto que os ligasse. Medido antes de escrever:
 * nenhum arquivo de `app/` ou `components/` consumia `/api/v1/settings/routing`,
 * e `visibility_mode` só aparecia sendo LIDO em `app/app/layout.tsx`.
 *
 * Num produto self-host isso equivale a a feature não existir: a única forma de
 * ligar era `UPDATE` à mão no Postgres. É o anti-exemplo literal de "toda
 * configuração tem superfície" (`docs/doctrine/restricao-de-canal.md`).
 *
 * Gate = manager+, que é o que a matriz da spec 13 §4 dá para
 * "atendimento/routing" — a mesma linha cobre as duas chaves.
 */
import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { DEFAULT_VISIBILITY_MODE, ROLE_RANK, type VisibilityMode } from "@/lib/auth/types";
import { routingConfigSchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { loadChannelRoutingSettings } from "@/lib/routing/channel-policies";
import { configAssinatura } from "@/lib/messaging/assinatura";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { regrasDeCliente, telefoneDeFichaVaziaLigado, nomeInformadoLigado, duplicadosPorNomeLigado } from "@/lib/schemas/settings";
import { AssinaturaForm } from "./_assinatura-form";
import { ClientePelaVenda } from "./_clientePelaVenda";
import { ChannelRoutingForm } from "./_channels-form";
import { AtendimentoForm } from "./_form";
import { TelefoneDeFichaVazia } from "./_telefoneDeFichaVazia";
import { NomeInformado } from "./_nomeInformado";
import { DuplicadosPorNome } from "./_duplicadosPorNome";
import { PesquisaDeSatisfacao } from "./_pesquisaDeSatisfacao";
import { MenuDeAtendimento, type OpcaoDeLista } from "./_menuDeAtendimento";
import { MensagemAutomatica } from "./_mensagemAutomatica";
import { lerOpcaoDoAvisoDeSetor } from "@/lib/atendimento/aviso-de-setor";
import { lerOpcaoDoEncerramento } from "@/lib/atendimento/encerramento";
import { CHAVE_NO_SETTINGS, validarMenu, type MenuSemIa } from "@/lib/atendimento/menu/modelo";
import { carregarRosterDeAtendimento } from "@/lib/escalacao/atendentes";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";
import {
  fecharPedidosVencidos,
  lerOpcaoDaSatisfacao,
  resumoDaSatisfacao,
  type ResumoDaSatisfacao,
} from "@/lib/atendimento/satisfacao";
import { traduzir } from "@/lib/i18n/dicionario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export default async function AtendimentoSettingsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  const settings = ((data?.settings as Record<string, unknown> | null) ?? {}) as {
    routing?: unknown;
    visibility_mode?: VisibilityMode;
    crm?: unknown;
  };
  // `.catch(...)`: config antiga ou corrompida no jsonb não pode derrubar a
  // tela que serve justamente para consertá-la.
  const routing = routingConfigSchema.catch(routingConfigSchema.parse({})).parse(settings.routing ?? {});
  const idioma = user.idioma;
  const channels = await loadChannelRoutingSettings(supabase, activeOrg.orgId);
  const assinatura = configAssinatura(settings);
  const assinaturaInicial = {
    humanos: assinatura.humanos,
    ia: assinatura.ia,
    nome_ia: assinatura.nomeIa,
    por_agente: assinatura.porAgente,
  };
  // #2593 — a opção lida pela MESMA régua que o servidor aplica
  // (`telefoneDeFichaVaziaLigado`): a tela não pode mostrar ligado o que o
  // `proporDadoDoContato` lê como desligado.
  const telefoneDeFichaVazia = telefoneDeFichaVaziaLigado({ crm: settings.crm });
  // #3644 — as duas chaves da regra da venda, lidas pela MESMA régua que o
  // nascimento do lead aplica (`regrasDeCliente`): a tela não pode mostrar
  // ligado o que o roteamento lê como desligado.
  const venda = regrasDeCliente({ crm: settings.crm });
  // #4138 — a sugestão de duplicado pelo nome, lida pela MESMA régua que a rota
  // da varredura aplica (`duplicadosPorNomeLigado`): a tela não pode dizer
  // ligado o que a lista trata como desligado.
  const duplicadosPorNome = duplicadosPorNomeLigado({ crm: settings.crm });
  // #4023 — a pesquisa lida pela MESMA régua do encerramento
  // (`lerOpcaoDaSatisfacao`), e o resultado pela MESMA função da rota
  // `/api/v1/metrics/satisfacao`, com a varredura de vencidos antes.
  const satisfacao = lerOpcaoDaSatisfacao(data?.settings);
  const encerramento = lerOpcaoDoEncerramento(data?.settings);
  const avisoDeSetor = lerOpcaoDoAvisoDeSetor(data?.settings);
  const admin = createAdminClient();
  let resumoDaPesquisa: ResumoDaSatisfacao | null = null;
  try {
    await fecharPedidosVencidos(admin, activeOrg.orgId);
    resumoDaPesquisa = await resumoDaSatisfacao(admin, {
      organizationId: activeOrg.orgId,
      de: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    });
  } catch {
    // A leitura falhou: `resumoDaPesquisa` fica `null` e o cartão diz "não foi
    // possível calcular" em vez de mostrar zero — e a tela, que serve para as
    // outras opções, continua de pé.
  }

  // #4594 (fatia 2) — o menu de atendimento sem IA. A porta só aparece com o
  // módulo da instalação ligado (`/admin/sistema`); desligado, o runtime nem lê
  // o menu, e uma tela que edita o que não roda seria promessa falsa.
  const setoresLigado = await moduloLigado(admin, "setores", activeOrg.orgId);
  const menuLigadoNaInstalacao = await moduloLigado(admin, "menu_de_atendimento", activeOrg.orgId);
  let menuInicial: MenuSemIa | null = null;
  let setoresDoMenu: OpcaoDeLista[] = [];
  let pessoasDoMenu: OpcaoDeLista[] = [];
  if (menuLigadoNaInstalacao) {
    // Lido pela MESMA régua da ingestão: o que a tela mostra como salvo é o que
    // o runtime lê. Um bloco inválido (escrito à mão) abre como menu novo.
    const bloco = (data?.settings as Record<string, unknown> | null)?.[CHAVE_NO_SETTINGS];
    const lido = bloco ? validarMenu(bloco) : null;
    menuInicial = lido?.ok ? lido.menu : null;
    const [setoresLidos, roster] = await Promise.all([
      setoresLigado
        ? admin.from("attendant_sectors").select("id, name").eq("organization_id", activeOrg.orgId).order("name")
        : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
      carregarRosterDeAtendimento(admin, activeOrg.orgId, new Date()).catch(() => []),
    ]);
    setoresDoMenu = ((setoresLidos.data ?? []) as Array<{ id: string; name: string }>).map((s) => ({
      id: s.id,
      nome: s.name,
    }));
    const nomes = await nomesDosAtendentes(activeOrg.orgId, roster.map((a) => a.userId));
    pessoasDoMenu = roster
      .map((a) => ({ id: a.userId, nome: nomes.get(a.userId) ?? traduzir("Atendente sem nome", idioma) }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <CabecalhoDaSubTela titulo={traduzir("Distribuição de atendimento", idioma)} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {traduzir(
            "Quem recebe cada cliente novo, e o que cada atendente enxerga. As duas decisões andam juntas: distribuir sem restringir deixa todo mundo vendo a carteira do colega; restringir sem distribuir deixa o funil de cada um vazio.",
            idioma,
          )}
        </p>
      </CabecalhoDaSubTela>

      <AtendimentoForm
        initial={{ ...routing, visibility_mode: settings.visibility_mode ?? DEFAULT_VISIBILITY_MODE }}
        setoresLigado={await moduloLigado(admin, "setores")}
      />
      {menuLigadoNaInstalacao && (
        <MenuDeAtendimento
          inicial={menuInicial}
          setores={setoresDoMenu}
          setoresLigado={setoresLigado}
          pessoas={pessoasDoMenu}
          idioma={idioma}
          podeMudar={podeAdministrarEmpresa(user, activeOrg)}
        />
      )}
      <ChannelRoutingForm initial={channels} />
      <AssinaturaForm initial={assinaturaInicial} />
      <NomeInformado ligada={nomeInformadoLigado({ crm: settings.crm })} idioma={idioma} podeMudar={podeAdministrarEmpresa(user, activeOrg)} />
      <TelefoneDeFichaVazia
        ligada={telefoneDeFichaVazia}
        idioma={idioma}
        podeMudar={podeAdministrarEmpresa(user, activeOrg)}
      />
      <ClientePelaVenda
        ligada={venda.pelaVenda}
        posVendaDias={venda.posVendaDias}
        idioma={idioma}
        podeMudar={podeAdministrarEmpresa(user, activeOrg)}
      />
      <DuplicadosPorNome
        ligada={duplicadosPorNome}
        idioma={idioma}
        podeMudar={podeAdministrarEmpresa(user, activeOrg)}
      />
      <MensagemAutomatica
        chave="encerramento"
        titulo={traduzir("Mensagem ao encerrar o atendimento", idioma)}
        descricao={traduzir("Ligada, o cliente recebe esta mensagem quando alguém encerra o atendimento, antes da pesquisa de satisfação. Não sai para contato bloqueado ou pessoal, nem fora do horário de envio do número.", idioma)}
        ligada={encerramento.ligado}
        mensagem={encerramento.mensagem}
        idioma={idioma}
        podeMudar={podeAdministrarEmpresa(user, activeOrg)}
      />
      {setoresLigado && (
        <MensagemAutomatica
          chave="aviso_de_setor"
          titulo={traduzir("Aviso quando a conversa muda de setor", idioma)}
          descricao={traduzir("Ligado, o cliente recebe esta mensagem quando alguém da equipe muda o setor da conversa. {{nome_setor}} vira o nome do setor. A escolha pelo menu e a classificação da IA não disparam o aviso.", idioma)}
          ligada={avisoDeSetor.ligado}
          mensagem={avisoDeSetor.mensagem}
          idioma={idioma}
          podeMudar={podeAdministrarEmpresa(user, activeOrg)}
        />
      )}
      <PesquisaDeSatisfacao
        ligada={satisfacao.ligado}
        janelaHoras={satisfacao.janela_horas}
        resumo={resumoDaPesquisa}
        idioma={idioma}
        podeMudar={podeAdministrarEmpresa(user, activeOrg)}
      />
    </div>
  );
}
