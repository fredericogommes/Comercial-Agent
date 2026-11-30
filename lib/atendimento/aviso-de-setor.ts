import type { SupabaseClient } from "@supabase/supabase-js";

import { enviarAvisoAutomatico, type DesfechoDoEncerramento } from "@/lib/atendimento/encerramento";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";

/**
 * O AVISO DE TROCA DE SETOR — "Você foi transferido para o setor Financeiro".
 *
 * Quando uma PESSOA muda o setor da conversa (rota `PUT
 * /conversations/[id]/sector`), o cliente fica sabendo que mudou de fila e que
 * alguém do outro setor vai responder. Mora em `settings.aviso_de_setor` e nasce
 * DESLIGADO. `{{nome_setor}}` no texto vira o nome do setor de destino.
 *
 * A escolha pelo MENU não dispara este aviso: lá o cliente acabou de escolher
 * o setor e já recebe a frase da passagem para a fila. A IA também não: a
 * classificação dela é bastidor, e anunciá-la a cada palpite seria ruído.
 *
 * Nunca lança: o setor já foi gravado, e o aviso é cortesia.
 */

export const TAMANHO_DO_AVISO_DE_SETOR = 1000;

export const TEXTO_DO_AVISO_DE_SETOR_PADRAO =
  "Você foi transferido para o setor {{nome_setor}}. Aguarde um momento que logo um atendente irá lhe atender.";

export interface OpcaoDoAvisoDeSetor {
  ligado: boolean;
  mensagem: string;
}

export function lerOpcaoDoAvisoDeSetor(settings: unknown): OpcaoDoAvisoDeSetor {
  const raiz =
    settings !== null && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {};
  const bloco = raiz.aviso_de_setor;
  const objeto =
    bloco !== null && typeof bloco === "object" && !Array.isArray(bloco) ? (bloco as Record<string, unknown>) : {};
  const mensagem = typeof objeto.mensagem === "string" ? objeto.mensagem.trim() : "";
  return {
    ligado: objeto.ligado === true,
    mensagem: mensagem ? mensagem.slice(0, TAMANHO_DO_AVISO_DE_SETOR) : TEXTO_DO_AVISO_DE_SETOR_PADRAO,
  };
}

/** Troca `{{nome_setor}}` pelo nome do setor; o resto do texto sai como escrito. */
export function textoDoAvisoDeSetor(modelo: string, nomeDoSetor: string): string {
  return modelo.replace(/\{\{\s*nome_setor\s*\}\}/gu, nomeDoSetor);
}

export async function avisarTrocaDeSetor(
  admin: SupabaseClient,
  entrada: { organizationId: string; conversationId: string; sectorId: string },
): Promise<DesfechoDoEncerramento> {
  try {
    const { data: org } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", entrada.organizationId)
      .maybeSingle();
    const opcao = lerOpcaoDoAvisoDeSetor((org as { settings?: unknown } | null)?.settings);
    if (!opcao.ligado) return { enviada: false, motivo: "desligada" };

    const [{ data: conversa }, { data: setor }] = await Promise.all([
      admin
        .from("conversations")
        .select("contact_id, channel_session_id")
        .eq("organization_id", entrada.organizationId)
        .eq("id", entrada.conversationId)
        .maybeSingle(),
      admin
        .from("attendant_sectors")
        .select("name")
        .eq("organization_id", entrada.organizationId)
        .eq("id", entrada.sectorId)
        .maybeSingle(),
    ]);
    const linha = conversa as { contact_id?: string | null; channel_session_id?: string | null } | null;
    const nome = (setor as { name?: string } | null)?.name;
    if (!linha || !nome) return { enviada: false, motivo: "erro" };

    return await enviarAvisoAutomatico(admin, {
      organizationId: entrada.organizationId,
      conversationId: entrada.conversationId,
      contactId: linha.contact_id ?? null,
      channelSessionId: linha.channel_session_id ?? null,
      texto: textoDoAvisoDeSetor(opcao.mensagem, nome),
      atorId: "aviso-de-setor",
      marca: "aviso_de_setor",
    });
  } catch (erro) {
    if (erro instanceof OrgNaoOperanteError) return { enviada: false, motivo: "org_parada" };
    return { enviada: false, motivo: "erro" };
  }
}
