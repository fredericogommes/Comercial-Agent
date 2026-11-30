import { notFound } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * O Mural de avisos é a tela do módulo `avisos` (#1418), desligado por padrão:
 * sem a chave ligada em `/admin/sistema` (ou desligado para esta empresa), a
 * área não existe (404) — a mesma resposta da rota `/api/v1/avisos`.
 */
export default async function MuralLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org || !(await moduloLigado(createAdminClient(), "avisos", org.orgId))) notFound();
  return children;
}
