import type { SupabaseClient } from "@supabase/supabase-js";

import { adiarAteAJanelaAbrir } from "@/lib/automation/janela-do-canal";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";

/**
 * A MENSAGEM DE ENCERRAMENTO — o "Agradecemos o seu contato!" que o cliente lê
 * quando o atendimento é encerrado.
 *
 * É o recado de quem vem de outro sistema de atendimento por setor: o cliente
 * precisa saber que aquele atendimento acabou e que uma mensagem nova abre
 * outro. Mora em `organizations.settings.encerramento` e nasce DESLIGADA:
 * ausente, `null` ou qualquer coisa que não seja `ligado: true` não envia nada.
 *
 * ─── Mesmas regras da pesquisa de satisfação ─────────────────────────────
 *
 * Sai DEPOIS do fechamento e NUNCA lança: o pior desfecho é "não avisei",
 * nunca "não fechei". Passa pelos portões de qualquer envio ao cliente —
 * contato bloqueado (STOP) ou pessoal não recebe, e fora da janela de envio do
 * número ela não sai (não é adiada: aviso de encerramento horas depois confunde
 * mais do que ajuda). Ela sai ANTES da pergunta da pesquisa, na ordem em que o
 * cliente espera ler: "encerrado" e então "como foi?".
 */

export const TAMANHO_DA_MENSAGEM_DE_ENCERRAMENTO = 1000;

export const TEXTO_DO_ENCERRAMENTO_PADRAO =
  "Agradecemos o seu contato! Este atendimento foi encerrado. Se precisar de algo, é só mandar uma nova mensagem.";

export interface OpcaoDoEncerramento {
  ligado: boolean;
  mensagem: string;
}

/** Lê `settings.encerramento`. Desligada de fábrica. Não lança. */
export function lerOpcaoDoEncerramento(settings: unknown): OpcaoDoEncerramento {
  const raiz =
    settings !== null && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {};
  const bloco = raiz.encerramento;
  const objeto =
    bloco !== null && typeof bloco === "object" && !Array.isArray(bloco) ? (bloco as Record<string, unknown>) : {};
  const mensagem = typeof objeto.mensagem === "string" ? objeto.mensagem.trim() : "";
  return {
    ligado: objeto.ligado === true,
    mensagem: mensagem ? mensagem.slice(0, TAMANHO_DA_MENSAGEM_DE_ENCERRAMENTO) : TEXTO_DO_ENCERRAMENTO_PADRAO,
  };
}

export type DesfechoDoEncerramento =
  | { enviada: true }
  | {
      enviada: false;
      motivo:
        | "desligada"
        | "sem_contato"
        | "contato_bloqueado"
        | "contato_pessoal"
        | "fora_da_janela"
        | "falha_ao_enviar"
        | "org_parada"
        | "erro";
    };

/**
 * Envia a mensagem de encerramento, se a empresa ligou. Nunca lança.
 *
 * `settings` pode vir de quem já leu a organização; quando não vem, é lida aqui.
 */
export async function enviarMensagemDeEncerramento(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    conversationId: string;
    contactId: string | null;
    /** O número da conversa: é dele a janela de envio. */
    channelSessionId?: string | null;
    settings?: unknown;
    agora?: Date;
  },
): Promise<DesfechoDoEncerramento> {
  try {
    let settings = entrada.settings;
    if (settings === undefined) {
      const { data } = await admin
        .from("organizations")
        .select("settings")
        .eq("id", entrada.organizationId)
        .maybeSingle();
      settings = (data as { settings?: unknown } | null)?.settings;
    }
    const opcao = lerOpcaoDoEncerramento(settings);
    if (!opcao.ligado) return { enviada: false, motivo: "desligada" };
    return await enviarAvisoAutomatico(admin, {
      organizationId: entrada.organizationId,
      conversationId: entrada.conversationId,
      contactId: entrada.contactId,
      channelSessionId: entrada.channelSessionId,
      agora: entrada.agora,
      texto: opcao.mensagem,
      atorId: "mensagem-de-encerramento",
      marca: "mensagem_de_encerramento",
    });
  } catch (erro) {
    if (erro instanceof OrgNaoOperanteError) return { enviada: false, motivo: "org_parada" };
    return { enviada: false, motivo: "erro" };
  }
}

/**
 * O envio de um AVISO AUTOMÁTICO ao cliente (encerramento, troca de setor),
 * com os portões de qualquer envio: contato bloqueado ou pessoal não recebe, e
 * fora da janela de envio do número não sai. Lança só o que a porta de envio
 * lançar — quem chama decide o que fazer com o erro.
 */
export async function enviarAvisoAutomatico(
  admin: SupabaseClient,
  aviso: {
    organizationId: string;
    conversationId: string;
    contactId: string | null;
    channelSessionId?: string | null;
    agora?: Date;
    texto: string;
    /** Quem aparece como autor (não é uma pessoa: é a automação nomeada). */
    atorId: string;
    /** A chave em `messages.metadata` que identifica o aviso. */
    marca: string;
  },
): Promise<DesfechoDoEncerramento> {
  if (!aviso.contactId) return { enviada: false, motivo: "sem_contato" };
  const { data: contato } = await admin
    .from("contacts")
    .select("is_blocked, is_personal")
    .eq("organization_id", aviso.organizationId)
    .eq("id", aviso.contactId)
    .maybeSingle();
  const linha = contato as { is_blocked?: boolean; is_personal?: boolean } | null;
  if (!linha) return { enviada: false, motivo: "sem_contato" };
  if (linha.is_blocked === true) return { enviada: false, motivo: "contato_bloqueado" };
  if (linha.is_personal === true) return { enviada: false, motivo: "contato_pessoal" };

  const agora = aviso.agora ?? new Date();
  if (
    aviso.channelSessionId &&
    (await adiarAteAJanelaAbrir(admin, aviso.organizationId, aviso.channelSessionId, agora)) !== null
  ) {
    return { enviada: false, motivo: "fora_da_janela" };
  }

  const { sendMessageHandler } = await import("@/app/api/v1/messages/_handler");
  const mensagem = await sendMessageHandler(
    admin,
    {
      organization_id: aviso.organizationId,
      actor: { type: "ai_agent", id: aviso.atorId, role: "agent" },
      requestId: `${aviso.atorId}-${aviso.conversationId}`,
    },
    {
      conversation_id: aviso.conversationId,
      type: "text",
      body: aviso.texto,
      metadata: { [aviso.marca]: true },
    },
  );
  if (mensagem.status !== "sent" && mensagem.status !== "queued") {
    return { enviada: false, motivo: "falha_ao_enviar" };
  }
  return { enviada: true };
}
