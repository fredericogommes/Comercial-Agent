"use client";

/**
 * UMA MENSAGEM AUTOMÁTICA DO ATENDIMENTO, ligada e escrita pela empresa:
 * o recado do encerramento (`settings.encerramento`) e o aviso de troca de setor
 * (`settings.aviso_de_setor`). Grava pela action `salvarMensagemAutomatica`;
 * quem envia é `lib/atendimento/encerramento.ts` e `lib/atendimento/aviso-de-setor.ts`.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { salvarMensagemAutomatica, type ChaveDeMensagemAutomatica } from "@/app/actions/settings/salvarMensagemAutomatica";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export function MensagemAutomatica({
  chave,
  titulo,
  descricao,
  ligada,
  mensagem,
  idioma,
  podeMudar,
}: {
  chave: ChaveDeMensagemAutomatica;
  /** Já traduzido por quem chama (o texto é literal lá). */
  titulo: string;
  /** Já traduzido por quem chama. */
  descricao: string;
  ligada: boolean;
  mensagem: string;
  idioma: Idioma;
  podeMudar: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [ativa, setAtiva] = useState(ligada);
  const [texto, setTexto] = useState(mensagem);
  const bloqueado = isPending || !podeMudar;
  const idDoInterruptor = `mensagem_automatica_${chave}`;

  function salvar() {
    startTransition(async () => {
      const resultado = await salvarMensagemAutomatica({ chave, ligado: ativa, mensagem: texto.trim() });
      if (resultado.ok) {
        toast.success(t("Mensagem salva."));
        router.refresh();
        return;
      }
      toast.error(t(resultado.error));
    });
  }

  return (
    <Card className="p-6" data-testid={`mensagem-automatica-${chave}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor={idDoInterruptor}>{titulo}</Label>
          <p className="max-w-2xl text-xs text-muted-foreground">{descricao}</p>
        </div>
        <Switch id={idDoInterruptor} checked={ativa} disabled={bloqueado} onCheckedChange={setAtiva} />
      </div>
      <Textarea
        className="mt-4"
        value={texto}
        disabled={bloqueado}
        maxLength={1000}
        rows={4}
        onChange={(e) => setTexto(e.target.value)}
        data-testid={`mensagem-automatica-${chave}-texto`}
      />
      <div className="mt-3">
        <Button
          type="button"
          disabled={bloqueado || texto.trim() === ""}
          onClick={salvar}
          data-testid={`mensagem-automatica-${chave}-salvar`}
        >
          {t("Salvar mensagem")}
        </Button>
      </div>
    </Card>
  );
}
