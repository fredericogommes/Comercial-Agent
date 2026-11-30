"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/**
 * Escrever um aviso no mural (só administrador). Publica pela rota de sempre,
 * `POST /api/v1/avisos`, que grava, audita e manda o push — a tela não tem
 * caminho próprio de escrita.
 */
export function NovoAviso({ idioma }: { idioma: Idioma }) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [titulo, setTitulo] = useState("");
  const [corpo, setCorpo] = useState("");

  function publicar() {
    startTransition(async () => {
      const resposta = await fetch("/api/v1/avisos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ titulo: titulo.trim(), corpo: corpo.trim() }),
      });
      if (resposta.ok) {
        toast.success(t("Aviso publicado."));
        setTitulo("");
        setCorpo("");
        router.refresh();
        return;
      }
      const erro = (await resposta.json().catch(() => null)) as { error?: { message?: string } } | null;
      toast.error(erro?.error?.message ?? t("Não foi possível publicar o aviso."));
    });
  }

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="mural-novo-aviso">
      <Input
        value={titulo}
        maxLength={120}
        placeholder={t("Título do aviso")}
        aria-label={t("Título do aviso")}
        disabled={isPending}
        onChange={(e) => setTitulo(e.target.value)}
      />
      <Textarea
        value={corpo}
        maxLength={2000}
        rows={3}
        placeholder={t("Texto do aviso")}
        aria-label={t("Texto do aviso")}
        disabled={isPending}
        onChange={(e) => setCorpo(e.target.value)}
      />
      <div>
        <Button type="button" disabled={isPending || titulo.trim() === ""} onClick={publicar}>
          {t("Publicar no mural")}
        </Button>
      </div>
    </Card>
  );
}
