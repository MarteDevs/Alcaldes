/**
 * Scraper de gob.pe -> Municipalidades de Cajamarca -> Alcalde / Gerente Municipal
 * -----------------------------------------------------------------------------
 * Uso (desde la raiz del proyecto):
 *   npm install
 *   npm run install-browser                 (una sola vez, instala Chromium para Playwright)
 *   npm run scrape                          (corrida completa, ~100 municipalidades)
 *   node .\Alcaldes\scrape.js --limit=5     (prueba rapida, solo las primeras 5)
 *   node .\Alcaldes\scrape.js --department="La Libertad"   (reutilizable para otro departamento)
 *
 * Salida:
 *   ./Alcaldes/output/municipalidades_<departamento>.xlsx
 *
 * Notas:
 * - El sitio carga la lista de entidades por AJAX al elegir el departamento en el
 *   <select id="zone">, por eso usamos un navegador real (Playwright) en vez de
 *   un fetch simple.
 * - Si algún selector deja de calzar porque gob.pe cambió su HTML, los puntos más
 *   frágiles están marcados con "// SELECTOR:" para que sea fácil ubicarlos.
 */

const { chromium } = require('playwright');
const ExcelJS = require('exceljs');
const path = require('path');
const fs = require('fs');

// --------------------------- Config ---------------------------------------

const args = process.argv.slice(2).reduce((acc, arg) => {
  const m = arg.match(/^--([^=]+)=(.*)$/);
  if (m) acc[m[1]] = m[2];
  return acc;
}, {});

const DEPARTMENT = args.department || 'Cajamarca';
const LIMIT = args.limit ? parseInt(args.limit, 10) : null; // null = sin límite
const CONCURRENCY = args.concurrency ? parseInt(args.concurrency, 10) : 3;
const DEBUG_RUN_ID = args['debug-run'] || 'pre-fix';
const NAV_TIMEOUT = 25000; // ms por página
const OUTPUT_DIR = path.join(__dirname, 'output');
const BASE_URL = 'https://www.gob.pe';

// --------------------------- Utilidades ------------------------------------

function log(...msg) {
  console.log(`[${new Date().toLocaleTimeString()}]`, ...msg);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizarCargo(valor) {
  return (valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// #region debug-point A:report-helper
async function debugReport(hypothesisId, location, msg, data = {}) {
  const envPath = path.join(__dirname, '..', '.dbg', 'missing-officials.env');
  let debugServerUrl = 'http://127.0.0.1:7777/event';
  let debugSessionId = 'missing-officials';
  try {
    const envContent = fs.readFileSync(envPath, 'utf8');
    debugServerUrl =
      envContent.match(/DEBUG_SERVER_URL=(.+)/)?.[1]?.trim() || debugServerUrl;
    debugSessionId =
      envContent.match(/DEBUG_SESSION_ID=(.+)/)?.[1]?.trim() || debugSessionId;
  } catch {}

  try {
    await fetch(debugServerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: debugSessionId,
        runId: DEBUG_RUN_ID,
        hypothesisId,
        location,
        msg: `[DEBUG] ${msg}`,
        data,
        ts: Date.now(),
      }),
    });
  } catch {}
}
// #endregion

/** Ejecuta `items` con un límite de concurrencia `n`, llamando a fn(item, index) */
async function runWithConcurrency(items, n, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const current = cursor++;
      results[current] = await fn(items[current], current);
    }
  }
  const workers = Array.from({ length: Math.min(n, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

// --------------------------- Paso 1: listar municipalidades ----------------

/**
 * Entra a la página de Gobiernos Locales, selecciona el departamento
 * y extrae todas las entidades cuyo nombre contiene "Municipalidad".
 * Devuelve: [{ nombre, slug, url, provinciaMadre, tipo }]
 */
async function listarMunicipalidades(page, department) {
  log(`Abriendo listado de Gobiernos Locales y filtrando por "${department}"...`);
  await page.goto(`${BASE_URL}/estado/gobiernos-locales`, {
    waitUntil: 'domcontentloaded',
    timeout: NAV_TIMEOUT,
  });

  // SELECTOR: el combo de departamento
  await page.selectOption('#zone', department);

  // Esperamos a que el AJAX pinte al menos un artículo de entidad
  await page.waitForSelector('#entities article.entity', { timeout: NAV_TIMEOUT });
  // Pequeño colchón por si siguen llegando entidades
  await sleep(800);

  const entidades = await page.evaluate(() => {
    const out = [];

    function esMunicipalidad(texto) {
      return /municipalidad/i.test(texto);
    }

    // Provinciales: <article class="entity entities__entity"> con <a> en .entity-name
    document.querySelectorAll('article.entity').forEach((article) => {
      const provinciaLink = article.querySelector('.entity-name > p > a');
      if (!provinciaLink) return;

      const provinciaNombre = provinciaLink.textContent.trim();
      const provinciaHref = provinciaLink.getAttribute('href');

      if (esMunicipalidad(provinciaNombre)) {
        out.push({
          nombre: provinciaNombre,
          slug: provinciaHref ? provinciaHref.replace(/^\//, '') : null,
          provinciaMadre: provinciaNombre,
          tipo: 'Provincial',
        });
      }

      // Hijos (distritales y otros organismos mezclados dentro de children-list)
      const childrenList = article.querySelector('.children-list');
      if (!childrenList) return;

      childrenList.querySelectorAll('a.entity-child, span.entity-child').forEach((child) => {
        const nombre = child.textContent.trim();
        if (!esMunicipalidad(nombre)) return; // descarta IVP, SAT, EPS, Complejo Turístico, etc.

        const href = child.tagName === 'A' ? child.getAttribute('href') : null;
        out.push({
          nombre,
          slug: href ? href.replace(/^\//, '') : null,
          provinciaMadre: provinciaNombre,
          tipo: 'Distrital / otro',
        });
      });
    });

    return out;
  });

  // Quita duplicados por slug+nombre (por si acaso)
  const vistos = new Set();
  const limpias = entidades.filter((e) => {
    const key = `${e.slug}|${e.nombre}`;
    if (vistos.has(key)) return false;
    vistos.add(key);
    return true;
  });

  log(`Encontradas ${limpias.length} municipalidades en ${department}.`);
  return limpias;
}

// --------------------------- Paso 2: funcionarios por municipalidad --------

/**
 * Entra a /institucion/{slug}/funcionarios y devuelve { alcalde, gerente, webInstitucion }
 * alcalde/gerente = { nombre, correo, telefono, perfilUrl } o null si no se encontró
 */
async function extraerFuncionarios(context, entidad) {
  const resultadoVacio = {
    alcalde: null,
    gerente: null,
    webInstitucion: entidad.slug ? `${BASE_URL}/${entidad.slug}` : '',
    directorioUrl: '',
    estado: '',
  };

  if (!entidad.slug) {
    resultadoVacio.estado = 'Sin página en gob.pe (no encontrado)';
    return resultadoVacio;
  }

  const directorioUrl = `${BASE_URL}/institucion/${entidad.slug}/funcionarios`;
  resultadoVacio.directorioUrl = directorioUrl;

  const MAX_RETRIES = 3; // Intento inicial + 2 reintentos por posibles falsos vacíos

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const page = await context.newPage();
    try {
      const resp = await page.goto(directorioUrl, {
        waitUntil: 'domcontentloaded',
        timeout: NAV_TIMEOUT,
      });

      // #region debug-point B:goto-response
      await debugReport('B', 'scrape.js:172', 'Carga inicial del directorio', {
        entidad: entidad.nombre,
        slug: entidad.slug,
        directorioUrl,
        httpStatus: resp ? resp.status() : null,
      });
      // #endregion

      if (!resp || resp.status() >= 400) {
        resultadoVacio.estado = `No disponible (HTTP ${resp ? resp.status() : 's/resp'})`;
        return resultadoVacio;
      }

      // Espera a que aparezca al menos una tarjeta, o que quede claro que no hay ninguna
      try {
        await page.waitForSelector('a.institution__higher-official-name', { timeout: 20000 });
      } catch {
        // #region debug-point C:empty-directory
        await debugReport('C', 'scrape.js:184', 'No aparecio el selector principal', {
          entidad: entidad.nombre,
          directorioUrl,
        });
        // #endregion
        resultadoVacio.estado = 'Directorio vacío o no publicado';
        
        if (attempt < MAX_RETRIES) {
          log(`[Reintento ${attempt}/${MAX_RETRIES}] Timeout esperando funcionarios en ${entidad.nombre}. Reintentando...`);
          await page.close();
          continue;
        }
        return resultadoVacio;
      }

      // #region debug-point D:dom-snapshot
      const domSnapshot = await page.evaluate(() => {
        const anchors = Array.from(document.querySelectorAll('a.institution__higher-official-name'));
        return {
          anchorCount: anchors.length,
          sampleNames: anchors.slice(0, 5).map((a) => (a.textContent || '').trim()),
          sampleRoles: anchors.slice(0, 5).map((a) => {
            const container = a.closest('div.flex.flex-col') || a.parentElement;
            return (container?.querySelector('p')?.textContent || '').trim();
          }),
          pageTextSample: (document.body?.innerText || '').slice(0, 600),
        };
      });
      await debugReport('D', 'scrape.js:191', 'Snapshot del DOM antes de extraer', {
        entidad: entidad.nombre,
        directorioUrl,
        ...domSnapshot,
      });
      // #endregion

      // SELECTOR: tarjetas de funcionarios
      const funcionarios = await page.evaluate(() => {
        const anchors = Array.from(
          document.querySelectorAll('a.institution__higher-official-name')
        );
        return anchors.map((a) => {
          const container = a.closest('div.flex.flex-col') || a.parentElement;
          const nombre = (a.querySelector('h3')?.textContent || a.textContent || '').trim();

          const roleEl = container ? container.querySelector('p') : null;
          const cargo = roleEl ? roleEl.textContent.trim() : '';

          const emailLink = container
            ? container.querySelector('a[data-ga-element-type="email"], a[href^="mailto:"]')
            : null;
          let correo = '';
          if (emailLink) {
            correo =
              emailLink.getAttribute('data-ga-label') ||
              (emailLink.getAttribute('href') || '').replace('mailto:', '') ||
              emailLink.textContent.trim();
          }

          const phoneLink = container
            ? container.querySelector(
                'a[data-ga-element-type="phone"], a[data-ga-element-type="telephone"], a[href^="tel:"], a[title^="Llamar"], a[aria-label^="Llamar"]'
              )
            : null;
          let telefono = '';
          if (phoneLink) {
            let href = phoneLink.getAttribute('href') || '';
            telefono =
              phoneLink.getAttribute('data-ga-label') ||
              (href !== '#' ? href.replace('tel:', '') : '') ||
              phoneLink.textContent.trim();
          }
          // Respaldo: si no hay <a> de teléfono, busca un patrón numérico suelto en el texto
          if (!telefono && container) {
            const texto = container.textContent || '';
            // (?!\d) asegura que no sigan más números, sin requerir límite de palabra \b que falla si está pegado a letras (ej: 074210623Ver)
            const m = texto.match(/(?:^|[^\d])(9\d{2}[\s-]?\d{3}[\s-]?\d{3}|0?\d{2,3}[\s-]?\d{6,7})(?!\d)/);
            if (m) telefono = m[1].trim();
          }

          const perfilUrl = a.getAttribute('href') || '';

          return { nombre, cargo, correo, telefono, perfilUrl };
        });
      });

      const esCargoAlcalde = (cargo) => {
        const normalizado = normalizarCargo(cargo);
        return (
          (normalizado.includes('ALCALDE') || normalizado.includes('ALCALDIA')) &&
          !normalizado.includes('TENIENTE') &&
          !normalizado.includes('REGIDOR')
        );
      };

      const esCargoGerenteMunicipal = (cargo) => {
        const normalizado = normalizarCargo(cargo);
        return (
          normalizado.includes('GERENTE MUNICIPAL') ||
          normalizado.includes('GERENTE GENERAL MUNICIPAL') ||
          normalizado.includes('GERENCIA MUNICIPAL')
        );
      };

      const alcalde = funcionarios.find((f) => esCargoAlcalde(f.cargo));
      const gerente = funcionarios.find((f) => esCargoGerenteMunicipal(f.cargo));

      // #region debug-point E:matching-result
      await debugReport('E', 'scrape.js:240', 'Resultado del matching actual', {
        entidad: entidad.nombre,
        totalFuncionarios: funcionarios.length,
        sampleFuncionarios: funcionarios.slice(0, 8),
        alcaldeDetectado: alcalde,
        gerenteDetectado: gerente,
      });
      // #endregion

      resultadoVacio.alcalde = alcalde
        ? {
            nombre: alcalde.nombre,
            correo: alcalde.correo,
            telefono: alcalde.telefono,
            perfilUrl: alcalde.perfilUrl ? `${BASE_URL}${alcalde.perfilUrl}` : '',
          }
        : null;

      resultadoVacio.gerente = gerente
        ? {
            nombre: gerente.nombre,
            correo: gerente.correo,
            telefono: gerente.telefono,
            perfilUrl: gerente.perfilUrl ? `${BASE_URL}${gerente.perfilUrl}` : '',
          }
        : null;

      if (!alcalde && !gerente) {
        resultadoVacio.estado = 'Directorio encontrado pero sin Alcalde/Gerente listados';
      } else {
        resultadoVacio.estado = 'OK';
      }

      // #region debug-point F:final-status
      await debugReport('F', 'scrape.js:264', 'Estado final de la extraccion', {
        entidad: entidad.nombre,
        estado: resultadoVacio.estado,
        alcaldeNombre: resultadoVacio.alcalde?.nombre || '',
        gerenteNombre: resultadoVacio.gerente?.nombre || '',
      });
      // #endregion

      return resultadoVacio;
    } catch (err) {
      // #region debug-point G:error
      await debugReport('G', 'scrape.js:271', 'Error durante la extraccion', {
        entidad: entidad.nombre,
        directorioUrl,
        error: err.message,
      });
      // #endregion
      resultadoVacio.estado = `Error: ${err.message.split('\n')[0]}`;
      
      if (attempt < MAX_RETRIES) {
        log(`[Reintento ${attempt}/${MAX_RETRIES}] Error en ${entidad.nombre}: ${err.message.split('\n')[0]}. Reintentando...`);
        await page.close();
        continue;
      }
      return resultadoVacio;
    } finally {
      if (!page.isClosed()) {
        await page.close();
      }
    }
  }
}

// --------------------------- Paso 3: exportar a Excel -----------------------

async function exportarExcel(filas, department) {
  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Municipalidades');

  ws.columns = [
    { header: 'Provincia', key: 'provincia', width: 30 },
    { header: 'Municipalidad', key: 'municipalidad', width: 45 },
    { header: 'Tipo', key: 'tipo', width: 16 },
    { header: 'Alcalde - Nombre', key: 'alcaldeNombre', width: 30 },
    { header: 'Alcalde - Correo', key: 'alcaldeCorreo', width: 30 },
    { header: 'Alcalde - Teléfono', key: 'alcaldeTelefono', width: 16 },
    { header: 'Gerente Municipal - Nombre', key: 'gerenteNombre', width: 30 },
    { header: 'Gerente Municipal - Correo', key: 'gerenteCorreo', width: 30 },
    { header: 'Gerente Municipal - Teléfono', key: 'gerenteTelefono', width: 18 },
    { header: 'Web institución', key: 'web', width: 35 },
    { header: 'Directorio funcionarios', key: 'directorio', width: 45 },
    { header: 'Estado del scrapeo', key: 'estado', width: 35 },
  ];

  filas
    .sort((a, b) => a.provincia.localeCompare(b.provincia) || a.municipalidad.localeCompare(b.municipalidad))
    .forEach((f) => ws.addRow(f));

  // ================= DISEÑO Y FORMATO =================
  ws.autoFilter = { from: 'A1', to: 'L1' };
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  // Fondo a las columnas de Alcalde (Celeste claro)
  [4, 5, 6].forEach(c => {
    ws.getColumn(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
    if (c === 6) { // Resaltar el teléfono del Alcalde
      ws.getColumn(c).font = { bold: true, color: { argb: 'FF000000' } };
    }
  });

  // Fondo a las columnas de Gerente (Naranja claro)
  [7, 8, 9].forEach(c => {
    ws.getColumn(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE4D6' } };
  });

  // Aplicar bordes y alinear a todas las celdas
  ws.eachRow((row) => {
    row.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' }
      };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
  });

  // Formato especial para la cabecera (Fila 1)
  const headerRow = ws.getRow(1);
  headerRow.height = 25;
  for (let i = 1; i <= 12; i++) {
    const cell = headerRow.getCell(i);
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; // Texto blanco
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    
    // Color por defecto (Gris oscuro)
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF595959' } };
    
    // Color encabezados Alcalde (Azul)
    if ([4, 5, 6].includes(i)) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0070C0' } };
    }
    // Color encabezados Gerente (Naranja oscuro)
    if ([7, 8, 9].includes(i)) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC65911' } };
    }
  }
  // ====================================================

  const filePath = path.join(
    OUTPUT_DIR,
    `municipalidades_${department.toLowerCase().replace(/\s+/g, '_')}.xlsx`
  );
  await wb.xlsx.writeFile(filePath);
  return filePath;
}

// --------------------------- Main -------------------------------------------

async function main() {
  log(`Iniciando scraper. Departamento: ${DEPARTMENT}${LIMIT ? ` | límite: ${LIMIT}` : ''}`);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
  });

  try {
    const listPage = await context.newPage();
    let municipalidades = await listarMunicipalidades(listPage, DEPARTMENT);
    await listPage.close();

    if (LIMIT) municipalidades = municipalidades.slice(0, LIMIT);

    log(`Extrayendo funcionarios de ${municipalidades.length} municipalidades (concurrencia: ${CONCURRENCY})...`);

    let procesadas = 0;
    const filas = await runWithConcurrency(municipalidades, CONCURRENCY, async (entidad) => {
      const datos = await extraerFuncionarios(context, entidad);
      procesadas++;
      log(`(${procesadas}/${municipalidades.length}) ${entidad.nombre} -> ${datos.estado}`);
      return {
        provincia: entidad.provinciaMadre,
        municipalidad: entidad.nombre,
        tipo: entidad.tipo,
        alcaldeNombre: datos.alcalde?.nombre || '',
        alcaldeCorreo: datos.alcalde?.correo || '',
        alcaldeTelefono: datos.alcalde?.telefono || '',
        gerenteNombre: datos.gerente?.nombre || '',
        gerenteCorreo: datos.gerente?.correo || '',
        gerenteTelefono: datos.gerente?.telefono || '',
        web: datos.webInstitucion,
        directorio: datos.directorioUrl,
        estado: datos.estado,
      };
    });

    const filePath = await exportarExcel(filas, DEPARTMENT);
    log(`Listo. Excel guardado en: ${filePath}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('Error fatal:', err);
  process.exit(1);
});
