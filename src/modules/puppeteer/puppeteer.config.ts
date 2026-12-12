import { IsOptional, IsString } from 'class-validator'
import { Expose } from 'class-transformer'

export class PuppeteerConfig {
  @Expose()
  @IsString()
  PUPPETEER_EXECUTABLE_PATH: string

  /**
   * NATS for progress events (same name as every other service's setting).
   * Unset: no events, and the scrape runs exactly as before.
   */
  @Expose()
  @IsOptional()
  @IsString()
  NATSURL?: string

  /**
   * The run's name, used in the event subject scrape.runs.<run>.items. Set to
   * the Job's name: by scraper-api for the Jobs it starts, and through the
   * downward API on the CronJob for scheduled runs.
   */
  @Expose()
  @IsOptional()
  @IsString()
  SCRAPE_RUN?: string
}
