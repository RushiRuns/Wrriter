// Loaded before the app by quitting.e2e.ts: keeps the tray menu, which a test cannot otherwise click
const { Menu } = require('electron');
const build = Menu.buildFromTemplate.bind(Menu);
Menu.buildFromTemplate = (template) => {
  if (template.some((item) => item.label === 'Quit')) globalThis.trayMenu = template;
  return build(template);
};
