# Expediente Scraping - Alcaldes

Este proyecto es un web scraper diseñado para extraer información de contacto de las autoridades (Alcaldes y Gerentes Municipales) de las diferentes municipalidades del Perú a través de la plataforma `gob.pe`.

El proyecto utiliza **Playwright** para navegar las páginas (debido a que algunas secciones cargan dinámicamente usando AJAX) y **ExcelJS** para exportar los resultados a un archivo de Excel.

## Requisitos Previos

Asegúrate de tener instalados:
- [Node.js](https://nodejs.org/es/) (Versión 14 o superior)
- npm (Viene incluido con Node.js)

## Instalación

1. Abre tu terminal o línea de comandos.
2. Navega hasta la carpeta raíz del proyecto (donde se encuentra la carpeta `Alcaldes`).
3. Instala las dependencias necesarias de Node.js:
   ```bash
   npm install
   ```
   *(Nota: si ejecutas esto dentro de la carpeta `Alcaldes`, asegúrate de estar en la misma ubicación del archivo `package.json`)*
4. Instala el navegador Chromium necesario para que Playwright funcione (solo es necesario hacerlo una vez):
   ```bash
   npm run install-browser
   ```

## Ejecución del Scraper

### Opciones Automáticas (Recomendadas)

El archivo `package.json` incluye comandos rápidos listos para usar:

- **Ejecución Completa**: 
  Para extraer los datos de todas las municipalidades (por defecto del departamento de Cajamarca) y generar el archivo Excel completo:
  ```bash
  npm run scrape
  ```
- **Prueba Rápida**: 
  Si solo quieres probar el funcionamiento extrayendo las primeras 5 municipalidades, ejecuta:
  ```bash
  npm run scrape:quick
  ```

### Ejecución Manual y Personalizada

Si prefieres ejecutar el archivo directamente a través de Node.js, puedes pasarle argumentos adicionales para personalizar el comportamiento del scraper:

```bash
node ./Alcaldes/scrape.js [opciones]
```

**Opciones disponibles:**
- `--department="Nombre"`: Extrae los datos de un departamento específico en lugar de Cajamarca. *(Ejemplo: `--department="La Libertad"`)*
- `--limit=N`: Limita la extracción a las primeras `N` entidades. *(Ejemplo: `--limit=10`)*
- `--concurrency=N`: Ajusta el número de navegadores simultáneos. Por defecto es `3`. Si experimentas bloqueos o lentitud, bájalo a `1` o `2`. *(Ejemplo: `--concurrency=2`)*

**Ejemplo de uso personalizado:**
```bash
node ./Alcaldes/scrape.js --department="Piura" --limit=15 --concurrency=2
```

## Resultados y Exportación

Una vez que el scraper termine, se creará automáticamente un archivo de Excel (`.xlsx`) en la siguiente ruta:
`./Alcaldes/output/municipalidades_<departamento>.xlsx`

El archivo de Excel incluirá detalles como el nombre de la Provincia, el tipo de Municipalidad (Provincial / Distrital), el nombre, correo y teléfono del Alcalde y del Gerente Municipal, la web institucional y un registro del estado del scrapeo (ej: "OK", "Directorio vacío o no publicado", etc.).

## Notas Técnicas Recientes

- **Robustez de Red**: El script cuenta con un sistema de reintentos automáticos configurado (`MAX_RETRIES = 2`) y un timeout de 12 segundos para los selectores web. Esto previene fallos por tiempos de carga lentos o falsos negativos de las páginas de funcionarios (como intermitencias o problemas de caché en gob.pe).
