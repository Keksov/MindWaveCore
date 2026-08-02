// UF1.1 smoke: Playwright запускается, открывает страницу, закрывается без остатка.
import { chromium } from "playwright"

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  await page.setContent("<title>uitest-smoke</title><h1>ok</h1>")
  const title = await page.title()
  if (title !== "uitest-smoke") {
    throw new Error(`unexpected title: ${title}`)
  }
  console.log("smoke: OK (chromium " + browser.version() + ")")
} finally {
  await browser.close()
}
