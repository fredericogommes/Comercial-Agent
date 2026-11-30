/**
 * A ACTION DAS MENSAGENS AUTOMÁTICAS (encerramento e troca de setor): só
 * administrador, chave em lista fechada, grava preservando o resto do settings
 * e audita só a forma.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";
let papel = "admin";
let gravado: Record<string, unknown> | null = null;
const auditadas: Array<Record<string, unknown>> = [];

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async (e: Record<string, unknown>) => void auditadas.push(e)) }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: "u", is_platform_admin: false, support: null })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Imobiliária", role: papel })),
  mfaEmDivida: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      let atualizacao: Record<string, unknown> | null = null;
      const b = {
        select: () => b,
        eq: () => b,
        update: (l: Record<string, unknown>) => ((atualizacao = l), b),
        maybeSingle: async () => {
          if (atualizacao) {
            gravado = atualizacao.settings as Record<string, unknown>;
            return { data: { id: ORG }, error: null };
          }
          return { data: { settings: { routing: { mode: "manual" } } }, error: null };
        },
      };
      return b;
    },
  }),
}));

const { salvarMensagemAutomatica } = await import("@/app/actions/settings/salvarMensagemAutomatica");

beforeEach(() => {
  papel = "admin";
  gravado = null;
  auditadas.length = 0;
});

describe("salvarMensagemAutomatica", () => {
  it("⭐ grava a chave pedida, preserva o resto e audita só a forma", async () => {
    expect(await salvarMensagemAutomatica({ chave: "encerramento", ligado: true, mensagem: "Obrigado!" })).toEqual({
      ok: true,
    });
    expect(gravado).toEqual({ routing: { mode: "manual" }, encerramento: { ligado: true, mensagem: "Obrigado!" } });
    expect(auditadas[0]).toMatchObject({
      action: "settings.mensagem_automatica_alterada",
      metadata: { chave: "encerramento", ligado: true, tamanho: 9 },
    });
  });

  it("⭐ chave fora da lista fechada não escreve no settings", async () => {
    const r = await salvarMensagemAutomatica({ chave: "routing", ligado: true, mensagem: "x" });
    expect(r.ok).toBe(false);
    expect(gravado).toBeNull();
  });

  it.each(["manager", "agent"])("%s não salva", async (p) => {
    papel = p;
    expect((await salvarMensagemAutomatica({ chave: "aviso_de_setor", ligado: true, mensagem: "x" })).ok).toBe(false);
    expect(gravado).toBeNull();
  });
});
