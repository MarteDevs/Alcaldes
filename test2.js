const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  
  try {
    console.log('Navigating...');
    await page.goto('https://www.gob.pe/institucion/munibellavista-cajamarca/funcionarios');
    
    console.log('Waiting for selector...');
    await page.waitForSelector('a.institution__higher-official-name', { timeout: 12000 });
    console.log('Selector found by waitForSelector!');
    
    const isVisible = await page.$eval('a.institution__higher-official-name', el => {
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetHeight > 0 && el.offsetWidth > 0;
    });
    console.log('Is element visible according to DOM properties?', isVisible);
    
  } catch (err) {
    console.error('Error waiting for selector:', err.message);
  } finally {
    await browser.close();
  }
})();
