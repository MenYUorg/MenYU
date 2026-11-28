import 'reflect-metadata'
import 'dotenv/config'
import { NestFactory } from '@nestjs/core'
import { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'
import { configurarApp } from './configurar-app'

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule)
  configurarApp(app)
  await app.listen(process.env.PORT ?? 3000)
}

bootstrap()
