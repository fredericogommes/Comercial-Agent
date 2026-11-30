"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { TAMANHO_DO_AVISO_DE_SETOR } from "@/lib/atendimento/aviso-de-setor";
import { TAMANHO_DA_MENSAGEM_DE_ENCERRAMENTO } from "@/lib/atendimento/encerramento";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Grava uma MENSAGEM AUTOMÁTICA do atendimento em `organizations.settings`:
 *
 *   • `encerramento` — o recado quando o atendimento é encerrado
 *     (`lib/atendimento/encerramento.ts`);
 *   • `aviso_de_setor` — o recado quando uma pessoa muda o setor da conversa
 *     (`lib/atendimento/aviso-de-setor.ts`).
 *
 * Só administrador; a organização vem da sessão, nunca do payload. A chave é uma
 * lista fechada: o payload não escolhe onde escrever no `settings`.
 */

const CHAVES_DE_MENSAGEM_AUTOMATICA = ["encerramento", "aviso_de_setor"] as const;
export type ChaveDeMensagemAutomatica = (typeof CHAVES_DE_MENSAGEM_AUTOMATICA)[number];

const TETO: Record<ChaveDeMensagemAutomatica, number> = {
  encerramento: TAMANHO_DA_MENSAGEM_DE_ENCERRAMENTO,
  aviso_de_setor: TAMANHO_DO_AVISO_DE_SETOR,
};

const entradaSchema = z.strictObject({
  chave: z.enum(CHAVES_DE_MENSAGEM_AUTOMATICA),
  ligado: z.boolean(),
  mensagem: z.string().trim().min(1).max(1000),
});

export type ResultadoDaMensagemAutomatica = { ok: true } | { ok: false; error: string };

export async function salvarMensagemAutomatica(dados: unknown): Promise<ResultadoDaMensagemAutomatica> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "Sua sessão expirou. Entre de novo." };
  if (supportWriteError(user.support)) return { ok: false, error: "Acesso somente leitura." };
  const org = await resolveActiveOrg(user);
  if (!org || !podeAdministrarEmpresa(user, org)) {
    return { ok: false, error: "Só um administrador pode mudar as mensagens automáticas." };
  }
  if (await mfaEmDivida()) return { ok: false, error: "Confirme o segundo fator para salvar." };

  const lido = entradaSchema.safeParse(dados);
  if (!lido.success || lido.data.mensagem.length > TETO[lido.data.chave]) {
    return { ok: false, error: "Escreva a mensagem (até 1000 caracteres)." };
  }

  const admin = createAdminClient();
  const { data: linha, error: leitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (leitura || !linha) return { ok: false, error: "Não foi possível ler a configuração." };
  const atual = (linha.settings ?? {}) as Record<string, unknown>;

  // Escrita condicionada ao settings lido: duas abas salvando ao mesmo tempo não
  // se apagam em silêncio.
  const { data: salva, error } = await admin
    .from("organizations")
    .update({ settings: { ...atual, [lido.data.chave]: { ligado: lido.data.ligado, mensagem: lido.data.mensagem } } })
    .eq("id", org.orgId)
    .eq("settings", JSON.stringify(atual))
    .select("id")
    .maybeSingle();
  if (error || !salva) {
    return { ok: false, error: "A configuração mudou ou não pôde ser salva. Recarregue e tente de novo." };
  }

  await audit({
    action: "settings.mensagem_automatica_alterada",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { chave: lido.data.chave, ligado: lido.data.ligado, tamanho: lido.data.mensagem.length },
  });
  revalidatePath("/app/settings/atendimento");
  return { ok: true };
}
