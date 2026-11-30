"use server";
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { CHAVE_NO_SETTINGS, validarMenu } from "@/lib/atendimento/menu/modelo";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A TELA DO MENU DE ATENDIMENTO SEM IA (#4594, fatia 2) — grava
 * `organizations.settings.menu_de_atendimento`.
 *
 * Até esta fatia o menu existia inteiro no runtime e só se ligava escrevendo o
 * jsonb à mão (o próprio `/admin/sistema` dizia: "a tela de edição ainda não
 * existe"). Esta é a superfície.
 *
 * ─── O que esta porta prova que o schema não consegue ──────────────────────
 *
 * `validarMenu` é a MESMA régua que a ingestão usa — a tela não pode salvar um
 * menu que o runtime leria como desligado. Mas ela não lê banco. Aqui, com o
 * banco à mão, se confere o que só ele sabe:
 *
 *   • todo `sector_id` é um setor DESTA empresa, e o módulo de setores está
 *     ligado — senão a opção cairia sempre na fila geral sem ninguém saber;
 *   • todo `user_id` é membro ATIVO desta empresa com papel de atendimento
 *     (agent+) — a régua de `carregarRosterDeAtendimento`.
 *
 * A recusa nomeia a opção (pelo número que o cliente vê), nunca grava metade.
 * A organização vem da sessão, nunca do payload.
 */

export type ResultadoDoMenu = { ok: true } | { ok: false; error: string; problemas?: string[] };

export async function salvarMenuDeAtendimento(dados: unknown): Promise<ResultadoDoMenu> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "Sua sessão expirou. Entre de novo." };
  if (supportWriteError(user.support)) return { ok: false, error: "Acesso somente leitura." };
  const org = await resolveActiveOrg(user);
  if (!org || !podeAdministrarEmpresa(user, org)) {
    return { ok: false, error: "Só um administrador pode mudar o menu de atendimento." };
  }
  if (await mfaEmDivida()) return { ok: false, error: "Confirme o segundo fator para salvar." };

  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "menu_de_atendimento", org.orgId))) {
    return { ok: false, error: "O menu de atendimento está desligado nesta instalação." };
  }

  const validado = validarMenu(dados);
  if (!validado.ok) {
    return { ok: false, error: "O menu tem problemas e não foi salvo.", problemas: validado.problemas };
  }
  const menu = validado.menu;

  const problemas: string[] = [];

  const setores = [
    ...new Set(menu.opcoes.flatMap((o) => (o.tipo === "fila" && o.sector_id ? [o.sector_id] : []))),
  ];
  if (setores.length > 0) {
    if (!(await moduloLigado(admin, "setores", org.orgId))) {
      problemas.push("Os setores estão desligados nesta instalação: escolha a fila geral.");
    } else {
      const { data, error } = await admin
        .from("attendant_sectors")
        .select("id")
        .eq("organization_id", org.orgId)
        .in("id", setores);
      if (error) return { ok: false, error: "Não foi possível conferir os setores." };
      const existentes = new Set((data ?? []).map((s) => String(s.id)));
      menu.opcoes.forEach((o, i) => {
        if (o.tipo === "fila" && o.sector_id && !existentes.has(o.sector_id)) {
          problemas.push(`Opção ${i + 1} (${o.rotulo}): o setor não existe mais nesta empresa.`);
        }
      });
    }
  }

  const pessoas = [...new Set(menu.opcoes.flatMap((o) => (o.tipo === "pessoa" ? [o.user_id] : [])))];
  if (pessoas.length > 0) {
    const { data, error } = await admin
      .from("user_organizations")
      .select("user_id, role")
      .eq("organization_id", org.orgId)
      .is("revoked_at", null)
      .in("user_id", pessoas);
    if (error) return { ok: false, error: "Não foi possível conferir a equipe." };
    const atendentes = new Set(
      ((data ?? []) as Array<{ user_id: string; role: Role }>)
        .filter((m) => ROLE_RANK[m.role] >= ROLE_RANK.agent)
        .map((m) => m.user_id),
    );
    menu.opcoes.forEach((o, i) => {
      if (o.tipo === "pessoa" && !atendentes.has(o.user_id)) {
        problemas.push(`Opção ${i + 1} (${o.rotulo}): essa pessoa não atende mais nesta empresa.`);
      }
    });
  }

  if (problemas.length > 0) return { ok: false, error: "O menu tem problemas e não foi salvo.", problemas };

  const { data: linha, error: leitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (leitura || !linha) return { ok: false, error: "Não foi possível ler a configuração." };
  const atual = (linha.settings ?? {}) as Record<string, unknown>;

  // Escrita condicionada ao settings lido: duas abas salvando ao mesmo tempo não
  // se apagam em silêncio — a segunda recebe o pedido de recarregar.
  const { data: salva, error } = await admin
    .from("organizations")
    .update({ settings: { ...atual, [CHAVE_NO_SETTINGS]: menu } })
    .eq("id", org.orgId)
    .eq("settings", JSON.stringify(atual))
    .select("id")
    .maybeSingle();
  if (error || !salva) {
    return { ok: false, error: "A configuração mudou ou não pôde ser salva. Recarregue e tente de novo." };
  }

  await audit({
    action: "settings.menu_de_atendimento_alterado",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    // Só a forma do menu: os textos são configuração, e o tamanho basta para o rastro.
    metadata: {
      ativa: menu.ativa,
      opcoes: menu.opcoes.length,
      com_setor: menu.opcoes.filter((o) => o.tipo === "fila" && o.sector_id).length,
    },
  });
  revalidatePath("/app/settings/atendimento");
  return { ok: true };
}
