"use client";

/**
 * A TELA DO MENU DE ATENDIMENTO SEM IA (#4594, fatia 2).
 *
 * A primeira mensagem de uma conversa sem dono recebe as boas-vindas com opções
 * numeradas; o cliente responde o número e a conversa segue pelo caminho
 * escolhido — a fila geral, a fila de um SETOR, uma pessoa, ou um arquivo. É o
 * "1 - Secretaria, 2 - Vendas, 3 - Financeiro" de quem atende por setor, sem
 * gastar token.
 *
 * A tela só edita: quem valida é a action (`salvarMenuDeAtendimento`), com a
 * MESMA régua que a ingestão usa, mais o que só o banco sabe (setor e pessoa
 * desta empresa). A prévia é desenhada por `renderizarMenu`, a mesma função que
 * monta a mensagem enviada — a tela não pode mostrar um texto que não sai.
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { salvarMenuDeAtendimento } from "@/app/actions/settings/salvarMenuDeAtendimento";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { MAXIMO_DE_OPCOES, renderizarMenu, type MenuSemIa, type OpcaoDoMenu } from "@/lib/atendimento/menu/modelo";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/** O destino como a tela o escolhe: setor é uma fila com `sector_id`. */
type Destino = "fila" | "setor" | "pessoa" | "arquivo";

interface LinhaDaTela {
  chave: number;
  rotulo: string;
  destino: Destino;
  sectorId: string;
  userId: string;
  mediaUrl: string;
  legenda: string;
}

export interface OpcaoDeLista {
  id: string;
  nome: string;
}

const SELECT =
  "w-full min-w-0 rounded-md border border-border bg-surface p-2 text-sm text-text disabled:opacity-50 max-md:min-h-11";

function paraLinha(opcao: OpcaoDoMenu, chave: number): LinhaDaTela {
  const base = { chave, rotulo: opcao.rotulo, sectorId: "", userId: "", mediaUrl: "", legenda: "" };
  if (opcao.tipo === "pessoa") return { ...base, destino: "pessoa", userId: opcao.user_id };
  if (opcao.tipo === "arquivo") {
    return { ...base, destino: "arquivo", mediaUrl: opcao.media_url, legenda: opcao.legenda ?? "" };
  }
  return opcao.sector_id
    ? { ...base, destino: "setor", sectorId: opcao.sector_id }
    : { ...base, destino: "fila" };
}

/** A linha da tela como o modelo a lê. Campo vazio vai vazio: quem recusa é a régua. */
function paraOpcao(linha: LinhaDaTela): OpcaoDoMenu {
  const rotulo = linha.rotulo.trim();
  switch (linha.destino) {
    case "setor":
      return { tipo: "fila", rotulo, sector_id: linha.sectorId };
    case "pessoa":
      return { tipo: "pessoa", rotulo, user_id: linha.userId };
    case "arquivo":
      return {
        tipo: "arquivo",
        rotulo,
        media_url: linha.mediaUrl.trim(),
        ...(linha.legenda.trim() ? { legenda: linha.legenda.trim() } : {}),
      };
    default:
      return { tipo: "fila", rotulo };
  }
}

export function MenuDeAtendimento({
  inicial,
  setores,
  setoresLigado,
  pessoas,
  idioma,
  podeMudar,
}: {
  /** `null` = nunca configurado (ou inválido, que o runtime lê como desligado). */
  inicial: MenuSemIa | null;
  setores: OpcaoDeLista[];
  setoresLigado: boolean;
  pessoas: OpcaoDeLista[];
  idioma: Idioma;
  /** Espelha o `admin` que a action cobra. Cortesia, não autorização. */
  podeMudar: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [ativa, setAtiva] = useState(inicial?.ativa ?? false);
  const [boasVindas, setBoasVindas] = useState(
    inicial?.boas_vindas ?? "Olá! Para agilizar seu atendimento, responda com o número do assunto:",
  );
  const [encaminhamento, setEncaminhamento] = useState(inicial?.texto_de_encaminhamento ?? "");
  const [linhas, setLinhas] = useState<LinhaDaTela[]>(() =>
    inicial ? inicial.opcoes.map((o, i) => paraLinha(o, i)) : [paraLinha({ tipo: "fila", rotulo: "Falar com um atendente" }, 0)],
  );
  const [proximaChave, setProximaChave] = useState(linhas.length);
  const [problemas, setProblemas] = useState<string[]>([]);

  const previa = useMemo(
    () =>
      renderizarMenu({
        ativa,
        boas_vindas: boasVindas.trim() || "…",
        opcoes: linhas.map((l) => ({ tipo: "fila" as const, rotulo: l.rotulo.trim() || "…" })),
      }),
    [ativa, boasVindas, linhas],
  );

  const bloqueado = isPending || !podeMudar;

  function mudarLinha(chave: number, parte: Partial<LinhaDaTela>) {
    setLinhas((atual) => atual.map((l) => (l.chave === chave ? { ...l, ...parte } : l)));
  }

  function mover(indice: number, delta: -1 | 1) {
    setLinhas((atual) => {
      const alvo = indice + delta;
      if (alvo < 0 || alvo >= atual.length) return atual;
      const copia = [...atual];
      [copia[indice], copia[alvo]] = [copia[alvo]!, copia[indice]!];
      return copia;
    });
  }

  function adicionar() {
    setLinhas((atual) => [
      ...atual,
      { chave: proximaChave, rotulo: "", destino: setoresLigado ? "setor" : "fila", sectorId: "", userId: "", mediaUrl: "", legenda: "" },
    ]);
    setProximaChave((c) => c + 1);
  }

  function salvar() {
    setProblemas([]);
    startTransition(async () => {
      const resultado = await salvarMenuDeAtendimento({
        ativa,
        boas_vindas: boasVindas.trim(),
        opcoes: linhas.map(paraOpcao),
        ...(encaminhamento.trim() ? { texto_de_encaminhamento: encaminhamento.trim() } : {}),
      });
      if (resultado.ok) {
        toast.success(t("Menu salvo."));
        router.refresh();
        return;
      }
      setProblemas(resultado.problemas ?? []);
      toast.error(t(resultado.error));
    });
  }

  return (
    <Card className="p-6" data-testid="menu-de-atendimento">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="menu_de_atendimento_ativo">{t("Menu de atendimento no WhatsApp")}</Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "Ligado, a primeira mensagem de uma conversa sem dono recebe as boas-vindas com opções numeradas. O cliente responde o número e a conversa vai para a fila de um setor, para a fila geral, para uma pessoa, ou recebe um arquivo. Enquanto o menu espera a escolha, a IA não responde.",
            )}
          </p>
          {!podeMudar && (
            <p className="text-xs text-muted-foreground">{t("Só um administrador da organização pode mudar o menu.")}</p>
          )}
        </div>
        <Switch id="menu_de_atendimento_ativo" checked={ativa} disabled={bloqueado} onCheckedChange={setAtiva} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex flex-col gap-4">
          <label className="grid gap-1 text-xs text-text-muted">
            {t("Mensagem de boas-vindas")}
            <Textarea
              value={boasVindas}
              disabled={bloqueado}
              maxLength={1000}
              rows={3}
              onChange={(e) => setBoasVindas(e.target.value)}
              data-testid="menu-boas-vindas"
            />
          </label>

          <label className="grid gap-1 text-xs text-text-muted">
            {t("Mensagem quando a conversa vai para a fila")}
            <Textarea
              value={encaminhamento}
              disabled={bloqueado}
              maxLength={1000}
              rows={2}
              placeholder={t("Certo! Já estou te passando para um atendente.")}
              onChange={(e) => setEncaminhamento(e.target.value)}
              data-testid="menu-encaminhamento"
            />
            <span>{t("Vazia, vale a frase de exemplo do campo.")}</span>
          </label>

          <ol className="flex flex-col gap-3">
            {linhas.map((linha, indice) => (
              <li
                key={linha.chave}
                className="grid gap-2 rounded-md border border-border p-3"
                data-testid={`menu-opcao-${indice + 1}`}
              >
                <div className="flex items-center gap-2">
                  <span className="w-5 text-sm font-semibold tabular-nums">{indice + 1}</span>
                  <Input
                    value={linha.rotulo}
                    disabled={bloqueado}
                    maxLength={80}
                    placeholder={t("Nome da opção, ex.: Financeiro")}
                    aria-label={t("Nome da opção")}
                    onChange={(e) => mudarLinha(linha.chave, { rotulo: e.target.value })}
                  />
                  <Button type="button" variant="ghost" size="sm" disabled={bloqueado || indice === 0} onClick={() => mover(indice, -1)} aria-label={t("Subir")}>
                    ↑
                  </Button>
                  <Button type="button" variant="ghost" size="sm" disabled={bloqueado || indice === linhas.length - 1} onClick={() => mover(indice, 1)} aria-label={t("Descer")}>
                    ↓
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={bloqueado || linhas.length === 1}
                    onClick={() => setLinhas((atual) => atual.filter((l) => l.chave !== linha.chave))}
                    aria-label={t("Remover opção")}
                  >
                    ✕
                  </Button>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    className={SELECT}
                    value={linha.destino}
                    disabled={bloqueado}
                    aria-label={t("O que acontece")}
                    onChange={(e) => mudarLinha(linha.chave, { destino: e.target.value as Destino })}
                  >
                    {setoresLigado && <option value="setor">{t("Vai para a fila de um setor")}</option>}
                    <option value="fila">{t("Vai para a fila geral")}</option>
                    <option value="pessoa">{t("Vai direto para uma pessoa")}</option>
                    <option value="arquivo">{t("Recebe um arquivo")}</option>
                  </select>

                  {linha.destino === "setor" && (
                    <select
                      className={SELECT}
                      value={linha.sectorId}
                      disabled={bloqueado}
                      aria-label={t("Setor")}
                      onChange={(e) => mudarLinha(linha.chave, { sectorId: e.target.value })}
                    >
                      <option value="">{t("Escolha o setor")}</option>
                      {setores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.nome}
                        </option>
                      ))}
                    </select>
                  )}
                  {linha.destino === "pessoa" && (
                    <select
                      className={SELECT}
                      value={linha.userId}
                      disabled={bloqueado}
                      aria-label={t("Pessoa")}
                      onChange={(e) => mudarLinha(linha.chave, { userId: e.target.value })}
                    >
                      <option value="">{t("Escolha a pessoa")}</option>
                      {pessoas.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nome}
                        </option>
                      ))}
                    </select>
                  )}
                  {linha.destino === "arquivo" && (
                    <Input
                      value={linha.mediaUrl}
                      disabled={bloqueado}
                      placeholder="https://…/arquivo.pdf"
                      aria-label={t("Endereço do arquivo")}
                      onChange={(e) => mudarLinha(linha.chave, { mediaUrl: e.target.value })}
                    />
                  )}
                </div>
                {linha.destino === "setor" && setores.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("Nenhum setor criado ainda. Crie os setores em Equipe › Setores.")}
                  </p>
                )}
              </li>
            ))}
          </ol>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={bloqueado || linhas.length >= MAXIMO_DE_OPCOES} onClick={adicionar}>
              {t("Adicionar opção")}
            </Button>
            <Button type="button" disabled={bloqueado} onClick={salvar} data-testid="menu-salvar">
              {isPending ? t("Salvando…") : t("Salvar menu")}
            </Button>
          </div>

          {problemas.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-destructive" data-testid="menu-problemas">
              {problemas.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-xs text-text-muted">{t("Como o cliente vê")}</span>
          <pre
            className="whitespace-pre-wrap rounded-md bg-muted p-3 font-sans text-sm"
            data-testid="menu-previa"
          >
            {previa}
          </pre>
        </div>
      </div>
    </Card>
  );
}
