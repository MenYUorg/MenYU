-- Una mesa tiene a lo sumo una sesión activa (B-07 de docs/calidad/revision-bugs).
--
-- Hasta ahora `open` buscaba la sesión activa de la mesa y, si no había, la creaba, sin nada que impidiera dos: dos
-- personas que escanean el QR de una mesa libre a la vez, o un comensal y el mozo, dejaban dos sesiones activas, cada una
-- con sus pedidos. Al cobrar o cerrar una, la mesa quedaba libre con la otra todavía abierta.
--
-- Prisma no puede expresar un índice único parcial: va en SQL a mano (el chequeo de drift no lo ve), como los de turno.

-- 1. Si ya hay mesas con más de una sesión activa, se cierran las que están vacías (sin pedidos, pagos ni comensales: no se
--    pierde nada). Se conserva siempre al menos una: si hay alguna con datos, esas; si todas están vacías, la que tiene más
--    gente unida a la mesa (así los comensales ya adentro no pierden su sesión) y, a igualdad, la más antigua.
--    Una sesión con pedidos o plata no se toca.
WITH activas AS (
  SELECT
    s.id,
    s.mesa_id,
    s.iniciada_en,
    (SELECT COUNT(*) FROM sesion_mesa_cliente AS sc WHERE sc.sesion_id = s.id) AS participantes,
    NOT EXISTS (SELECT 1 FROM pedido AS p WHERE p.sesion_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM pago AS g WHERE g.sesion_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM comensal AS c WHERE c.sesion_id = s.id) AS vacia
  FROM sesion_mesa AS s
  WHERE s.estado = 'activa'
),
por_mesa AS (
  SELECT
    id,
    vacia,
    COUNT(*) OVER (PARTITION BY mesa_id) AS total,
    COUNT(*) FILTER (WHERE NOT vacia) OVER (PARTITION BY mesa_id) AS con_datos,
    ROW_NUMBER() OVER (PARTITION BY mesa_id ORDER BY participantes DESC, iniciada_en ASC, id ASC) AS posicion
  FROM activas
)
UPDATE sesion_mesa AS s
SET estado = 'cerrada', cerrada_en = NOW()
FROM por_mesa AS m
WHERE s.id = m.id
  AND m.total > 1
  AND m.vacia
  AND (m.con_datos > 0 OR m.posicion > 1);

-- 2. Si todavía queda alguna mesa con dos sesiones activas con pedidos o pagos, la migración se detiene: hay que decidir a
--    mano cuál se conserva (juntar los pedidos, cobrar o cerrar) antes de seguir. No se resuelve sola con plata de por medio.
DO $$
DECLARE
  mesas_con_duplicadas text;
BEGIN
  SELECT string_agg(mesa_id, ', ') INTO mesas_con_duplicadas
  FROM (
    SELECT mesa_id FROM sesion_mesa WHERE estado = 'activa' GROUP BY mesa_id HAVING COUNT(*) > 1
  ) AS d;

  IF mesas_con_duplicadas IS NOT NULL THEN
    RAISE EXCEPTION 'Hay mesas con más de una sesión activa y con pedidos o pagos (mesa_id: %). Resolverlas a mano antes de migrar: sesion_mesa WHERE estado = ''activa''.', mesas_con_duplicadas;
  END IF;
END $$;

-- 3. El índice: una sola sesión activa por mesa. Las cerradas y las que están pagando no cuentan.
CREATE UNIQUE INDEX "sesion_mesa_mesa_id_activa_key" ON "sesion_mesa"("mesa_id") WHERE "estado" = 'activa';
