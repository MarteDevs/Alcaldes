const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

// We will require the local scrape.js functions to test them, but since they are not exported,
// we will just run the command using child_process.
const { execSync } = require('child_process');

try {
  console.log('Running scraper for Cajamarca with a small limit...');
  execSync('node scrape.js --department="Cajamarca" --limit=20', { stdio: 'inherit' });
} catch (e) {
  console.error(e);
}
