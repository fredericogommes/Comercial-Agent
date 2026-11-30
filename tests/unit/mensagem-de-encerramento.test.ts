/**
 * A MENSAGEM DE ENCERRAMENTO: desligada de fábrica, passa pelos portões de
 * qualquer envio ao cliente e nunca lança (fechar já aconteceu).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendMessageHandler, adiarAteAJanelaAbrir } = vi.hoisted(() => ({
  sendMessageHandler: vi.fn(),
  adiarAteAJanelaAbrir: vi.fn(),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler }));
vi.mock("@/lib/automation/janela-do-canal", () => ({ adiarAteAJanelaAbrir }));

import {
  enviarMensagemDeEncerramento,
  lerOpcaoDoEncerramento,
  TEXTO_DO_ENCERRAMENTO_PADRAO,
} from "@/lib/atendimento/encerramento";

const ORG = "22222222-2222-4222-8222-222222222222";
const CONVERSA = "33333333-3333-4333-8333-333333333333";
const CONTATO = "44444444-4444-4444-8444-444444444444";

let contato: Record<string, unknown> | null = { is_blocked: false, is_personal: false };

function admin() {
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: async () => ({ data: contato, error: null }),
  };
  return { from: () => builder } as never;
}

const LIGADA = { encerramento: { ligado: true, mensagem: "Agradecemos o seu contato!" } };

beforeEach(() => {
  contato = { is_blocked: false, is_personal: false };
  sendMessageHandler.mockReset();
  sendMessageHandler.mockResolvedValue({ status: "sent" });
  adiarAteAJanelaAbrir.mockReset();
  adiarAteAJanelaAbrir.mockResolvedValue(null);
});

function enviar(settings: unknown, extra: Record<string, unknown> = {}) {
  return enviarMensagemDeEncerramento(admin(), {
    organizationId: ORG,
    conversationId: CONVERSA,
    contactId: CONTATO,
    channelSessionId: "sessao",
    settings,
    ...extra,
  });
}

describe("mensagem de encerramento", () => {
  it("só o `ligado: true` explícito liga; sem texto, vale o padrão", () => {
    expect(lerOpcaoDoEncerramento({}).ligado).toBe(false);
    expect(lerOpcaoDoEncerramento({ encerramento: { ligado: "true" } }).ligado).toBe(false);
    expect(lerOpcaoDoEncerramento({ encerramento: { ligado: true } })).toEqual({
      ligado: true,
      mensagem: TEXTO_DO_ENCERRAMENTO_PADRAO,
    });
  });

  it("⭐ ligada: envia o texto da empresa pela porta de envio, como mensagem automática", async () => {
    expect(await enviar(LIGADA)).toEqual({ enviada: true });
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler.mock.calls[0]?.[2]).toMatchObject({
      conversation_id: CONVERSA,
      type: "text",
      body: "Agradecemos o seu contato!",
    });
  });

  it("desligada não envia nada", async () => {
    expect(await enviar({})).toEqual({ enviada: false, motivo: "desligada" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it.each([
    [{ is_blocked: true }, "contato_bloqueado"],
    [{ is_personal: true }, "contato_pessoal"],
  ])("contato %o não recebe (%s)", async (linha, motivo) => {
    contato = linha;
    expect(await enviar(LIGADA)).toEqual({ enviada: false, motivo });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("fora da janela de envio do número não sai", async () => {
    adiarAteAJanelaAbrir.mockResolvedValue(new Date());
    expect(await enviar(LIGADA)).toEqual({ enviada: false, motivo: "fora_da_janela" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("⭐ nunca lança: falha do envio vira motivo", async () => {
    sendMessageHandler.mockRejectedValue(new Error("canal caiu"));
    expect(await enviar(LIGADA)).toEqual({ enviada: false, motivo: "erro" });
  });
});
