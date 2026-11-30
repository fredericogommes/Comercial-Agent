import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { Card } from "@/components/ui/card";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { roleAtLeast } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

import { NovoAviso } from "./_novoAviso";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mural de avisos" };

/**
 * O MURAL DE AVISOS — os recados que o administrador escreve para a equipe,
 * lidos dentro do sistema por todo mundo da empresa.
 *
 * Até aqui o aviso (#1418) só existia como notificação no aparelho de quem
 * ativou o push, e só podia ser escrito pela API. Quem não ativou nunca lia, e
 * quem ativou perdia o recado ao limpar a bandeja. O mural é o lugar onde ele
 * fica: a mesma tabela `avisos`, os vigentes primeiro.
 *
 * A tabela não tem policy para `authenticated` (só `service_role`), então a
 * leitura é pelo cliente de serviço com o filtro de organização da sessão.
 */
export default async function MuralPage() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");
  const idioma = user.idioma;
  const t = (texto: string) => traduzir(texto, idioma);

  // Um instante só para a busca e para separar vigentes de vencidos.
  const instante = new Date();
  const { data } = await createAdminClient()
    .from("avisos")
    .select("id, titulo, corpo, publicar_em, expira_em")
    .eq("organization_id", org.orgId)
    .lte("publicar_em", instante.toISOString())
    .order("publicar_em", { ascending: false })
    .limit(50);

  const agora = instante.getTime();
  const avisos = (data ?? []) as Array<{
    id: string;
    titulo: string;
    corpo: string;
    publicar_em: string;
    expira_em: string | null;
  }>;
  const vigentes = avisos.filter((a) => !a.expira_em || new Date(a.expira_em).getTime() > agora);
  const vencidos = avisos.filter((a) => a.expira_em && new Date(a.expira_em).getTime() <= agora);
  const quando = (iso: string) =>
    new Intl.DateTimeFormat(idioma, { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(
      new Date(iso),
    );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 md:p-6">
      <CabecalhoDaSubTela titulo={t("Mural de avisos")} idioma={idioma}>
        <p className="text-sm text-muted-foreground">
          {t("Os recados da administração para a equipe. Quem ativou as notificações também recebe cada aviso no aparelho.")}
        </p>
      </CabecalhoDaSubTela>

      {roleAtLeast(org.role, "admin") && <NovoAviso idioma={idioma} />}

      {vigentes.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="mural-vazio">
          {t("Nenhum aviso no mural.")}
        </p>
      )}
      <ul className="flex flex-col gap-3" data-testid="mural-avisos">
        {vigentes.map((a) => (
          <li key={a.id}>
            <Card className="p-4">
              <p className="text-sm font-semibold">{a.titulo}</p>
              {a.corpo && <p className="mt-1 whitespace-pre-wrap text-sm">{a.corpo}</p>}
              <p className="mt-2 text-xs text-muted-foreground">
                {quando(a.publicar_em)}
                {a.expira_em ? ` · ${t("até")} ${quando(a.expira_em)}` : ""}
              </p>
            </Card>
          </li>
        ))}
      </ul>
      {vencidos.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            {t("Avisos vencidos")} ({vencidos.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {vencidos.map((a) => (
              <li key={a.id} className="text-muted-foreground">
                <span className="font-medium">{a.titulo}</span> · {quando(a.publicar_em)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
