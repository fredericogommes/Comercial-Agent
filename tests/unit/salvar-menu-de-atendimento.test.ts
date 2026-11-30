/**
 * A ACTION QUE SALVA O MENU DE ATENDIMENTO (#4594, fatia 2).
 *
 * O que se mede aqui é o que o schema do menu NÃO enxerga e só a action, com o
 * banco à mão, prova:
 *
 *   1. só administrador salva; suporte somente leitura não escreve;
 *   2. módulo da instalação desligado não grava menu que nada vai ler;
 *   3. setor de OUTRA empresa (ou apagado) e pessoa que não atende mais são
 *      recusados nomeando a opção pelo número — nada é gravado pela metade;
 *   4. menu válido grava em `settings.menu_de_atendimento` preservando as outras
 *      chaves, e audita só a forma.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const SETOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OUTRO_SETOR = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const PESSOA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let papel = "admin";
let suporte: Record<string, unknown> | null = null;
let modulos: Record<string, boolean> = {};
let setoresDaEmpresa: string[] = [];
let membros: Array<{ user_id: string; role: string }> = [];
let settingsAtual: Record<string, unknown> = {};
let gravado: Record<string, unknown> | null = null;
const auditadas: Array<Record<string, unknown>> = [];

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (e: Record<string, unknown>) => {
    auditadas.push(e);
  }),
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: USER, is_platform_admin: false, support: suporte })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Imobiliária", role: papel })),
  mfaEmDivida: vi.fn(async () => false),
}));
vi.mock("@/lib/instalacao/modulos", () => ({
  moduloLigado: vi.fn(async (_db: unknown, modulo: string) => modulos[modulo] === true),
}));

/** Um construtor de consulta mínimo: cada tabela responde o que o caso declarou. */
function consulta(tabela: string) {
  const filtros: Record<string, unknown> = {};
  let atualizacao: Record<string, unknown> | null = null;
  const builder = {
    select: () => builder,
    eq: (coluna: string, valor: unknown) => {
      filtros[coluna] = valor;
      return builder;
    },
    is: () => builder,
    in: (coluna: string, valores: unknown[]) => {
      filtros[`in:${coluna}`] = valores;
      return builder;
    },
    update: (linha: Record<string, unknown>) => {
      atualizacao = linha;
      return builder;
    },
    maybeSingle: async () => {
      if (tabela === "organizations" && atualizacao) {
        gravado = atualizacao.settings as Record<string, unknown>;
        return { data: { id: ORG }, error: null };
      }
      if (tabela === "organizations") return { data: { settings: settingsAtual }, error: null };
      return { data: null, error: null };
    },
    then: (resolver: (r: { data: unknown; error: null }) => unknown) => {
      if (tabela === "attendant_sectors") {
        const pedidos = (filtros["in:id"] as string[]) ?? [];
        return Promise.resolve(
          resolver({
            data: pedidos.filter((id) => setoresDaEmpresa.includes(id)).map((id) => ({ id })),
            error: null,
          }),
        );
      }
      if (tabela === "user_organizations") {
        const pedidos = (filtros["in:user_id"] as string[]) ?? [];
        return Promise.resolve(resolver({ data: membros.filter((m) => pedidos.includes(m.user_id)), error: null }));
      }
      return Promise.resolve(resolver({ data: [], error: null }));
    },
  };
  return builder;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (tabela: string) => consulta(tabela) }),
}));

const { salvarMenuDeAtendimento } = await import("@/app/actions/settings/salvarMenuDeAtendimento");

const MENU = {
  ativa: true,
  boas_vindas: "Olá! Escolha o assunto:",
  opcoes: [
    { tipo: "fila", rotulo: "Secretaria" },
    { tipo: "fila", rotulo: "Financeiro", sector_id: SETOR },
    { tipo: "pessoa", rotulo: "Falar com a Juliana", user_id: PESSOA },
  ],
};

beforeEach(() => {
  papel = "admin";
  suporte = null;
  modulos = { menu_de_atendimento: true, setores: true };
  setoresDaEmpresa = [SETOR];
  membros = [{ user_id: PESSOA, role: "agent" }];
  settingsAtual = { routing: { mode: "manual" } };
  gravado = null;
  auditadas.length = 0;
});

describe("salvarMenuDeAtendimento", () => {
  it("⭐ menu válido grava no settings, preserva as outras chaves e audita só a forma", async () => {
    expect(await salvarMenuDeAtendimento(MENU)).toEqual({ ok: true });
    expect(gravado).toMatchObject({ routing: { mode: "manual" }, menu_de_atendimento: { ativa: true } });
    expect((gravado?.menu_de_atendimento as { opcoes: unknown[] }).opcoes).toHaveLength(3);
    expect(auditadas).toHaveLength(1);
    expect(auditadas[0]).toMatchObject({
      action: "settings.menu_de_atendimento_alterado",
      organizationId: ORG,
      metadata: { ativa: true, opcoes: 3, com_setor: 1 },
    });
  });

  it.each(["manager", "agent"])("%s não salva o menu", async (p) => {
    papel = p;
    const resultado = await salvarMenuDeAtendimento(MENU);
    expect(resultado.ok).toBe(false);
    expect(gravado).toBeNull();
  });

  it("módulo da instalação desligado: nada é gravado", async () => {
    modulos.menu_de_atendimento = false;
    const resultado = await salvarMenuDeAtendimento(MENU);
    expect(resultado).toMatchObject({ ok: false });
    expect(gravado).toBeNull();
  });

  it("⭐ setor que não é desta empresa é recusado pelo número da opção", async () => {
    const resultado = await salvarMenuDeAtendimento({
      ...MENU,
      opcoes: [{ tipo: "fila", rotulo: "Vendas", sector_id: OUTRO_SETOR }],
    });
    expect(resultado).toMatchObject({ ok: false });
    expect(resultado.ok === false && resultado.problemas?.[0]).toContain("Opção 1 (Vendas)");
    expect(gravado).toBeNull();
  });

  it("setores desligados: opção com setor é recusada (cairia sempre na fila geral)", async () => {
    modulos.setores = false;
    const resultado = await salvarMenuDeAtendimento(MENU);
    expect(resultado).toMatchObject({ ok: false });
    expect(gravado).toBeNull();
  });

  it("pessoa que não atende mais (viewer ou fora da empresa) é recusada", async () => {
    membros = [{ user_id: PESSOA, role: "viewer" }];
    const resultado = await salvarMenuDeAtendimento(MENU);
    expect(resultado.ok === false && resultado.problemas?.[0]).toContain("Opção 3");
    expect(gravado).toBeNull();
  });

  it("menu que a régua da ingestão recusa não é salvo, e os problemas voltam para a tela", async () => {
    const resultado = await salvarMenuDeAtendimento({ ...MENU, opcoes: [] });
    expect(resultado).toMatchObject({ ok: false });
    expect(resultado.ok === false && resultado.problemas?.length).toBeGreaterThan(0);
    expect(gravado).toBeNull();
  });
});
