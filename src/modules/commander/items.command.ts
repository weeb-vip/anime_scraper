import { Inject } from '@nestjs/common'
import { Command, CommandRunner, Option } from 'nest-commander'
import { Logger } from 'winston'
import { ScraperService } from '../scraper/scraper.service'
import { ItemSpec, parseItemSpec } from '../progress/itemSpecs'
import { SCRAPE_DATA_TYPES } from './scrape.command'

interface ItemsCommandOptions {
  headless?: boolean
  limit?: number
  data?: string[]
}

/** Matches scraper-api's cap on titles per run. */
const MAX_ITEMS = 200

@Command({
  name: 'items',
  arguments: '<items...>',
  description:
    'Scrape the given pages, of any kind: anime, cast and episode lists, ' +
    'characters, voice actors, manga. Each argument is a MAL URL or a JSON ' +
    'object with the url and the data the page was first queued with ' +
    "(scraper-api builds these to retry a run's failed items).",
})
export class ItemsCommand extends CommandRunner {
  constructor(
    @Inject('winston')
    private readonly logger: Logger,
    private readonly scraperService: ScraperService,
  ) {
    super()
  }

  async run(
    passedParam: string[],
    options?: ItemsCommandOptions,
  ): Promise<void> {
    const specs: ItemSpec[] = []
    for (const arg of passedParam) {
      try {
        specs.push(parseItemSpec(arg))
      } catch (error) {
        this.logger.warn(`Skipping item: ${error.message}`)
      }
    }
    if (specs.length === 0) {
      this.logger.error('No items to scrape.')
      process.exitCode = 1
      return
    }
    if (specs.length > MAX_ITEMS) {
      this.logger.error(
        `At most ${MAX_ITEMS} items per run; got ${specs.length}.`,
      )
      process.exitCode = 1
      return
    }

    try {
      await this.scraperService.scrapeItems(
        specs,
        !!options?.headless,
        options?.limit,
        options?.data && options.data.length > 0 ? options.data : null,
      )
    } catch (error) {
      this.logger.error(`Error re-running items: ${error.message}`, error)
      process.exitCode = 1
    }
  }

  @Option({ flags: '-h, --headless', description: 'Run headless' })
  getHeadless(): boolean {
    return true
  }

  @Option({
    flags: '-l, --limit [limit]',
    description: 'Puppeteer cluster concurrency (default 1)',
  })
  getLimit(val: string): number {
    return parseInt(val, 10)
  }

  @Option({
    flags: '-D, --data [data]',
    description: `Follow-ups an anime queues: ${SCRAPE_DATA_TYPES.join(
      ', ',
    )}. Defaults to all.`,
  })
  getData(val: string): string[] {
    return val
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter((v) => (SCRAPE_DATA_TYPES as readonly string[]).includes(v))
  }
}
