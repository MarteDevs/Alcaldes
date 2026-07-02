const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto('https://www.gob.pe/institucion/munibellavista-cajamarca/funcionarios');
  
  await page.waitForTimeout(5000);
  
  const funcionarios = await page.evaluate(() => {
    const anchors = Array.from(
      document.querySelectorAll('a.institution__higher-official-name')
    );
    return anchors.map((a) => {
      const container = a.closest('div.flex.flex-col') || a.parentElement;
      const nombre = (a.querySelector('h3')?.textContent || a.textContent || '').trim();

      const roleEl = container ? container.querySelector('p') : null;
      const cargo = roleEl ? roleEl.textContent.trim() : '';

      return { nombre, cargo, hasContainer: !!container, html: container ? container.innerHTML : '' };
    });
  });

  console.log(funcionarios.slice(0, 3));
  
  await browser.close();
})();
