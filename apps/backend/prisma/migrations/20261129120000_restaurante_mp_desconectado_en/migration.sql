-- Cuándo se desconectó Mercado Pago por un invalid_grant (el vendedor revocó el acceso o el refresh token dejó de servir,
-- DT-05). Es null si nunca se desconectó o si ya reconectó: así la pantalla de pagos distingue "nunca conectó" de
-- "se desconectó, reconectá". TIMESTAMPTZ(3), como las fechas nuevas.

-- AlterTable
ALTER TABLE "restaurante" ADD COLUMN     "mp_desconectado_en" TIMESTAMPTZ(3);
