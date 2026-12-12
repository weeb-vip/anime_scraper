import { Module } from '@nestjs/common'
import { transports, format } from 'winston'
import { WinstonModule } from 'nest-winston'
import { ScraperModule } from '../scraper/scraper.module'
import { TypeormConnectorModule } from '../postgres-connector/postgres-connector.module'
import { alignColorsAndTime } from '../common/loggerformat'
import { AnimeModule } from '../anime/anime.module'
import { DeduplicateModule } from '../deduplicate/deduplicate.module'
import { ScraperCommand } from './scrape.command'
import { CollectCommand } from './collect.command'
import { CollectMangaCommand } from './collect-manga.command'
import { NewCommand } from './new.command'
import { MangaCommand } from './manga.command'
import { SeasonalCommand } from './seasonal.command'
import { YearCommand } from './year.command'
import { ValidateCommand } from './validate.command'
import { ItemsCommand } from './items.command'

import { DeduplicateCommand } from './deduplicate.command'

@Module({
  imports: [
    ScraperModule,
    TypeormConnectorModule,
    AnimeModule,
    DeduplicateModule,
    WinstonModule.forRoot({
      // options
      transports: [
        new transports.File({
          filename: 'error.log',
          level: 'error',
        }),
        // One console transport, not four.
        //
        // A winston transport emits every level at or below its own, so the
        // previous set -- warn, info, error and debug consoles -- printed an
        // info line twice, a warning three times and an error four times. They
        // existed to colour each level differently; alignColorsAndTime now
        // picks the colour from the level itself, which is the same result
        // from one transport.
        new transports.Console({
          level: 'debug',
          format: format.combine(alignColorsAndTime(ScraperCommandModule.name)),
        }),
      ],
    }),
  ],
  controllers: [],
  providers: [
    NewCommand,
    MangaCommand,
    ScraperCommand,
    CollectCommand,
    CollectMangaCommand,
    DeduplicateCommand,
    SeasonalCommand,
    YearCommand,
    ValidateCommand,
    ItemsCommand,
  ],
})
export class ScraperCommandModule {}
