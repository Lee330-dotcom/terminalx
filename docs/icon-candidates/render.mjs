import puppeteer from 'puppeteer-core'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--allow-file-access-from-files', '--force-device-scale-factor=2']
})
const page = await browser.newPage()
await page.setViewport({ width: 1760, height: 1080, deviceScaleFactor: 2 })
await page.goto('file://' + path.join(dir, 'sheet.html'))
await page.waitForNetworkIdle()
await page.screenshot({
  path: path.join(dir, '../images/icon-candidates.png'),
  fullPage: true
})
await browser.close()
console.log('done')
