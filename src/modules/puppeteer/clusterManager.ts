import { ElementHandle, Page } from 'puppeteer'
import { Cluster } from 'puppeteer-cluster'
import { ItemLog, ItemTracker } from '../progress/itemTracker'
import { createSink } from '../progress/natsSink'
import { EventSink } from '../progress/progress.types'

/** Retries after the first attempt. A task gets RETRY_LIMIT + 1 attempts, each retry at the back of the queue. */
export const RETRY_LIMIT = 3

const consoleLog: ItemLog = (level, message, itemId) => {
  const line = `${itemId ? `[item:${itemId}] ` : ''}${message}`
  // eslint-disable-next-line no-console
  ;(level === 'error'
    ? console.error
    : level === 'warn'
    ? console.warn
    : console.log)(line)
}

export interface LaunchOptions {
  concurrency: number
  puppeteer: any
  headless: boolean
  executablePath?: string
  /** Where the tracker's own lines go; winston in the app, console otherwise. */
  log?: ItemLog
  /** Progress events: NATS URL and the run (Job) name. Either missing turns them off. */
  natsUrl?: string
  run?: string
}

class ClusterManager {
  private cluster: Cluster<any, any>
  private tracker: ItemTracker | null = null
  private sink: EventSink | null = null
  private log: ItemLog = consoleLog

  /**
   * Starts the browser cluster, and the item tracking that reports each queued
   * page to scraper-api (see ../progress). Every queue() and task() below goes
   * through the tracker, so the scrape handlers need not know about it.
   */
  public async launch({
    concurrency,
    puppeteer,
    headless,
    executablePath,
    log,
    natsUrl,
    run,
  }: LaunchOptions) {
    this.log = log || consoleLog
    this.log('debug', `chromium at ${executablePath}`)
    this.sink = await createSink({ natsUrl, run }, (level, message) =>
      this.log(level, message),
    )
    this.tracker = new ItemTracker({
      run: run || 'local',
      sink: this.sink,
      maxAttempts: RETRY_LIMIT + 1,
      log: this.log,
    })
    this.cluster = await Cluster.launch({
      executablePath,
      concurrency: Cluster.CONCURRENCY_CONTEXT,
      maxConcurrency: concurrency,
      retryLimit: RETRY_LIMIT,
      timeout: 5 * 60 * 1000, // 5 minutes
      monitor: false,
      puppeteer,
      puppeteerOptions: {
        // @ts-ignore
        headless,
        args: [
          '--window-size=1400,900',
          // No fixed --remote-debugging-port: puppeteer picks a free one per
          // launch. A hard-coded 9222 meant a Chrome left behind by a killed run
          // (or a second run alongside) held the port, and every later launch
          // timed out or lost its pages with "Target closed".
          '--disable-gpu',
          '--disable-dev-shm-usage',
          '--disable-extensions',
          '--disable-plugins',
          '--disable-features=IsolateOrigins,site-per-process',
          '--blink-settings=imagesEnabled=true',
          '--no-sandbox',
        ],
      },
    })
    // The one taskerror handler. It reports the failure as an item event and
    // logs it with a readable label; the per-command handlers it replaces
    // printed "[object Object]" for everything queued as an object.
    this.cluster.on('taskerror', (err: any, data: any, willRetry: boolean) =>
      this.tracker.onTaskError(err, data, willRetry),
    )
    this.tracker.runStarted(process.argv.slice(2).join(' '), concurrency)
  }

  /**
   * Queues a page. The tracker gives it an id, kind, parent and label first,
   * and may decline it: a voice actor is queued once per run, however many
   * cast lists name them.
   */
  public async queue(data: any, taskFunction?: (args: any) => Promise<any>) {
    if (!this.tracker) {
      return this.cluster.queue(data, taskFunction)
    }
    const item = this.tracker.enqueue(data)
    if (!item) {
      this.log(
        'debug',
        `already queued in this run, not queuing again: ${
          typeof data === 'string' ? data : data && data.url
        }`,
      )
      return
    }
    return taskFunction
      ? this.cluster.queue(item, this.tracker.wrapTask(taskFunction))
      : this.cluster.queue(item)
  }

  public idle() {
    return this.cluster.idle()
  }

  public task(taskFunction: (args: any) => Promise<any>) {
    return this.cluster.task(
      this.tracker ? this.tracker.wrapTask(taskFunction) : taskFunction,
    )
  }

  /** Reports the run's summary, sends any progress events still buffered, then closes the browsers. */
  public async close() {
    if (this.tracker) {
      const counts = this.tracker.counts()
      this.log(
        'info',
        `run finished: ${counts.known} items, ${counts.ok} done, ${counts.partial} partial, ${counts.failed} failed` +
          (this.tracker.dedupedCount
            ? `, ${this.tracker.dedupedCount} repeat voice actors skipped`
            : ''),
      )
      this.tracker.runSummary()
    }
    if (this.sink) {
      await this.sink.flush()
    }
    return this.cluster.close()
  }

  public getTracker(): ItemTracker | null {
    return this.tracker
  }

  public getCluster() {
    return this.cluster
  }

  public static async wait(page: Page, selector: string, timeout = 5000) {
    if (page) {
      try {
        await page.waitForSelector(selector, { timeout })

        return true
      } catch (error) {
        return false
      }
    } else {
      throw new Error('No page is open!')
    }
  }

  public static async pageFindOne(
    page: Page,
    selector: string,
    target: string,
    timeout = 5000,
  ) {
    if (page && selector && target) {
      const elementExists: boolean = await this.wait(page, selector, timeout)
      if (!elementExists) {
        return null
      }

      return page.$eval(
        selector,
        (element: Element, ...args: unknown[]) => {
          const subTarget: string = args[0] as unknown as string
          if (subTarget === 'innerHTML') {
            return element.innerHTML
          }
          if (subTarget === 'outerHTML') {
            return element.outerHTML
          }
          if (subTarget === 'textContent') {
            return element.textContent
          }
          // innerText is a property, not an attribute. Without this branch it
          // fell through to getAttribute('innerText'), which returns null for
          // every element -- and callers that immediately .split() it threw,
          // silently, into a .catch(() => null). That is why every voice actor
          // summary was empty.
          if (subTarget === 'innerText') {
            return (element as HTMLElement).innerText
          }
          try {
            return element.getAttribute(subTarget)
          } catch (error) {
            throw new Error(`No valid target specified for element. ${error}`)
          }
        },
        target,
      )
    }
    throw new Error(
      'An issue occurred during element search. Has a page been instantiated?',
    )
  }

  public static async findOneGivenElement(
    page: Page,
    element: ElementHandle,
    selector: string,
    target: string,
    timeout = 5000,
  ) {
    if (page && element && target) {
      const elementExists: boolean = await this.wait(page, selector, timeout)
      if (!elementExists) {
        return null
      }

      return element.$eval(
        selector,
        (el: Element, ...args: unknown[]) => {
          const subTarget: string = args[0] as unknown as string
          if (subTarget === 'innerHTML') {
            return el.innerHTML
          }
          if (subTarget === 'outerHTML') {
            return el.outerHTML
          }
          if (subTarget === 'textContent') {
            return el.textContent
          }
          try {
            return el.getAttribute(subTarget)
          } catch (error) {
            throw new Error(`No valid target specified for element. ${error}`)
          }
        },
        target,
      )
    }
    return null
  }

  public static async findManyGivenElement(
    page: Page,
    element: any,
    selector: string,
    target?: string,
    timeout = 5000,
  ) {
    if (page && element) {
      const elementExists: boolean = await this.wait(page, selector, timeout)
      if (!elementExists) {
        return null
      }

      if (!target) {
        return element.$$(selector)
      }
      return Promise.all(
        (await element.$$(selector)).map(async (childEl: ElementHandle) =>
          page.evaluate(
            (el: Element, subTarget: string) => el[subTarget],
            childEl,
            target,
          ),
        ),
      )
    }
    return null
  }

  public static async findMany(page: Page, selector: string, timeout = 5000) {
    if (page && selector) {
      return page.$$(selector)
    }
    throw new Error(
      'An issue occurred during element search. Has a page been instantiated?',
    )
  }
}

export default ClusterManager
