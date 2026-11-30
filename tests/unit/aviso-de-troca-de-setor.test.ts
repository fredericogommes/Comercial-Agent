/**
 * O AVISO DE TROCA DE SETOR: desligado de fábrica, troca `{{nome_setor}}` pelo
 * nome do setor de destino e nunca lança (o setor já foi gravado).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendMessageHandler } = vi.hoisted(() => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler }));
vi.mock("@/lib/automation/janela-do-canal", () => ({ adiarAteAJanelaAbrir: vi.fn(async () => null) }));

import { avisarTrocaDeSetor, lerOpcaoDoAvisoDeSetor, textoDoAvisoDeSetor } from "@/lib/atendimento/aviso-de-setor";

const ORG = "22222222-2222-4222-8222-222222222222";
const CONVERSA = "33333333-3333-4333-8333-333333333333";
const SETOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let settings: unknown = {};

function admin() {
  return {
    from(tabela: string) {
      const linhas: Record<string, unknown> = {
        organizations: { settings },
        conversations: { contact_id: "contato", channel_session_id: "sessao" },
        attendant_sectors: { name: "5- Financeiro" },
        contacts: { is_blocked: false, is_personal: false },
      };
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: linhas[tabela] ?? null, error: null }),
      };
      return builder;
    },
  } as never;
}

beforeEach(() => {
  settings = {};
  sendMessageHandler.mockReset();
  sendMessageHandler.mockResolvedValue({ status: "sent" });
});

describe("aviso de troca de setor", () => {
  it("desligado de fábrica; `{{nome_setor}}` vira o nome", () => {
    expect(lerOpcaoDoAvisoDeSetor({}).ligado).toBe(false);
    expect(textoDoAvisoDeSetor("Você foi para {{ nome_setor }}.", "Vendas")).toBe("Você foi para Vendas.");
  });

  it("desligado não envia", async () => {
    expect(await avisarTrocaDeSetor(admin(), { organizationId: ORG, conversationId: CONVERSA, sectorId: SETOR })).toEqual({
      enviada: false,
      motivo: "desligada",
    });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("⭐ ligado: o cliente recebe o nome do setor de destino", async () => {
    settings = { aviso_de_setor: { ligado: true, mensagem: "Transferido para o setor {{nome_setor}}." } };
    expect(await avisarTrocaDeSetor(admin(), { organizationId: ORG, conversationId: CONVERSA, sectorId: SETOR })).toEqual({
      enviada: true,
    });
    expect(sendMessageHandler.mock.calls[0]?.[2]).toMatchObject({ body: "Transferido para o setor 5- Financeiro." });
  });

  it("nunca lança: envio que falha vira motivo", async () => {
    settings = { aviso_de_setor: { ligado: true } };
    sendMessageHandler.mockRejectedValue(new Error("canal caiu"));
    expect(
      (await avisarTrocaDeSetor(admin(), { organizationId: ORG, conversationId: CONVERSA, sectorId: SETOR })).enviada,
    ).toBe(false);
  });
});
