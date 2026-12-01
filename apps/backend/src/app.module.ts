import { Module } from '@nestjs/common'
import { PrismaModule } from './prisma/prisma.module'
import { AuthModule } from './auth/auth.module'
import { SupabaseAuthModule } from './auth/supabase/supabase-auth.module'
import { InvitacionesModule } from './auth/invitaciones/invitaciones.module'
import { PersonalModule } from './personal/personal.module'
import { MarcaModule } from './marca/marca.module'
import { RestauranteModule } from './restaurante/restaurante.module'
import { MesasModule } from './mesas/mesas.module'
import { IngredientesModule } from './ingredientes/ingredientes.module'
import { CategoriasModule } from './categorias/categorias.module'
import { ItemsModule } from './items/items.module'
import { InformacionLocalModule } from './informacion-local/informacion-local.module'
import { PreguntasFrecuentesModule } from './preguntas-frecuentes/preguntas-frecuentes.module'
import { AsistenteModule } from './asistente/asistente.module'
import { SessionsModule } from './sessions/sessions.module'
import { MenuModule } from './menu/menu.module'
import { GatewayModule } from './gateway/gateway.module'
import { MozosModule } from './mozos/mozos.module'
import { ClasificacionesModule } from './clasificaciones/clasificaciones.module'
import { OrdersModule } from './orders/orders.module'
import { PaymentsModule } from './payments/payments.module'
import { PedidosModule } from './pedidos/pedidos.module'
import { WaiterCallsModule } from './waiter-calls/waiter-calls.module'
import { ReportesModule } from './reportes/reportes.module'
import { ComensalesModule } from './comensales/comensales.module'
import { DiscoveryModule } from './discovery/discovery.module'
import { HealthModule } from './health/health.module'
import { RootModule } from './root/root.module'
import { CajaModule } from './caja/caja.module'
import { ComandasModule } from './comandas/comandas.module'
import { moduloDeLogs } from './logging/logging'

@Module({
  imports: [
    moduloDeLogs(),
    PrismaModule,
    AuthModule,
    SupabaseAuthModule,
    InvitacionesModule,
    PersonalModule,
    MarcaModule,
    RestauranteModule,
    MesasModule,
    IngredientesModule,
    CategoriasModule,
    ItemsModule,
    InformacionLocalModule,
    PreguntasFrecuentesModule,
    AsistenteModule,
    SessionsModule,
    MenuModule,
    GatewayModule,
    MozosModule,
    ClasificacionesModule,
    OrdersModule,
    PaymentsModule,
    PedidosModule,
    WaiterCallsModule,
    ReportesModule,
    ComensalesModule,
    DiscoveryModule,
    HealthModule,
    RootModule,
    CajaModule,
    ComandasModule,
  ],
})
export class AppModule {}
