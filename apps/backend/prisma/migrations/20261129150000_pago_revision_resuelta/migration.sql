-- Marcar como resuelto un pago de Mercado Pago que estaba para revisión (PR 2): cuándo, quién (la cuenta de Supabase, que
-- queda en null si se borra) y una nota opcional de hasta 500 caracteres. `requiere_revision` no se toca: resolver no
-- borra el hecho, solo lo saca de la lista de pendientes. TIMESTAMPTZ(3), como las fechas nuevas.

-- AlterTable
ALTER TABLE "pago" ADD COLUMN     "revision_nota" VARCHAR(500),
ADD COLUMN     "revision_resuelta_en" TIMESTAMPTZ(3),
ADD COLUMN     "revision_resuelta_por_usuario_id" TEXT;

-- AddForeignKey
ALTER TABLE "pago" ADD CONSTRAINT "pago_revision_resuelta_por_usuario_id_fkey" FOREIGN KEY ("revision_resuelta_por_usuario_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
