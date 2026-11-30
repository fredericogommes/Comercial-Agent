/**
 * A TELA DO MENU DE ATENDIMENTO (#4594, fatia 2): o que ela manda para a action
 * e o que ela mostra ao cliente.
 *
 *   • a opção "fila de um setor" vira `{ tipo: "fila", sector_id }` — a forma
 *     que a ingestão lê; a "fila geral" vai sem `sector_id`;
 *   • com o módulo Setores desligado, a opção de setor nem aparece;
 *   • a prévia é a mensagem que sai (`renderizarMenu`), numerada pela posição;
 *   • os problemas que a action devolve aparecem na tela.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { salvarMenuDeAtendimento } = vi.hoisted(() => ({ salvarMenuDeAtendimento: vi.fn() }));
vi.mock("@/app/actions/settings/salvarMenuDeAtendimento", () => ({ salvarMenuDeAtendimento }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MenuDeAtendimento } from "./_menuDeAtendimento";

const SETOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const MENU = {
  ativa: true,
  boas_vindas: "Olá! Escolha o assunto:",
  opcoes: [
    { tipo: "fila" as const, rotulo: "Secretaria" },
    { tipo: "fila" as const, rotulo: "Financeiro", sector_id: SETOR },
  ],
};

function montar(over: Partial<Parameters<typeof MenuDeAtendimento>[0]> = {}) {
  return render(
    <MenuDeAtendimento
      inicial={MENU}
      setores={[{ id: SETOR, nome: "5- Financeiro" }]}
      setoresLigado
      pessoas={[]}
      idioma="pt-BR"
      podeMudar
      {...over}
    />,
  );
}

beforeEach(() => {
  salvarMenuDeAtendimento.mockReset();
  salvarMenuDeAtendimento.mockResolvedValue({ ok: true });
});

describe("tela do menu de atendimento", () => {
  it("⭐ a prévia é a mensagem que sai, numerada pela posição", () => {
    montar();
    const previa = screen.getByTestId("menu-previa").textContent ?? "";
    expect(previa).toContain("Olá! Escolha o assunto:");
    expect(previa).toContain("1 - Secretaria");
    expect(previa).toContain("2 - Financeiro");
  });

  it("⭐ salva a fila de setor com `sector_id` e a fila geral sem ele", async () => {
    montar();
    fireEvent.click(screen.getByTestId("menu-salvar"));
    await waitFor(() => expect(salvarMenuDeAtendimento).toHaveBeenCalledTimes(1));
    expect(salvarMenuDeAtendimento).toHaveBeenCalledWith({
      ativa: true,
      boas_vindas: "Olá! Escolha o assunto:",
      opcoes: [
        { tipo: "fila", rotulo: "Secretaria" },
        { tipo: "fila", rotulo: "Financeiro", sector_id: SETOR },
      ],
    });
  });

  it("com Setores desligado, a opção de setor não é oferecida", () => {
    montar({ inicial: { ...MENU, opcoes: [MENU.opcoes[0]!] }, setoresLigado: false, setores: [] });
    expect(screen.queryByText("Vai para a fila de um setor")).toBeNull();
    expect(screen.getByText("Vai para a fila geral")).toBeTruthy();
  });

  it("os problemas que a action devolve aparecem na tela", async () => {
    salvarMenuDeAtendimento.mockResolvedValue({
      ok: false,
      error: "O menu tem problemas e não foi salvo.",
      problemas: ["Opção 2 (Financeiro): o setor não existe mais nesta empresa."],
    });
    montar();
    fireEvent.click(screen.getByTestId("menu-salvar"));
    expect(await screen.findByTestId("menu-problemas")).toHaveProperty(
      "textContent",
      "Opção 2 (Financeiro): o setor não existe mais nesta empresa.",
    );
  });

  it("quem não administra vê o menu sem poder salvar", () => {
    montar({ podeMudar: false });
    expect((screen.getByTestId("menu-salvar") as HTMLButtonElement).disabled).toBe(true);
  });
});
