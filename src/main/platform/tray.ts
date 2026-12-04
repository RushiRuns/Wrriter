import { Tray, Menu, nativeImage, type NativeImage } from 'electron';
import { renderAppIconPng } from './app-icon';
import { APP_NAME } from '../../shared/app-identity';

export interface TrayHandlers {
  onOpenMainWindow: () => void;
  onNewQuickNote: () => void;
  onQuit: () => void;
}

export interface TrayAdapter {
  createTray(handlers: TrayHandlers): void;
  destroyTray(): void;
  isCreated(): boolean;
  setToolTip(tooltip: string): void;
}

/**
 * The tray icon: the Wrriter icon at 16 px for normal screens and at 32 px for high-DPI screens.
 * It is drawn by renderAppIconPng, so the picture is always valid.
 */
function createDefaultTrayIcon(): NativeImage {
  const image = nativeImage.createFromBuffer(renderAppIconPng(16), { scaleFactor: 1 });
  image.addRepresentation({ scaleFactor: 2, buffer: renderAppIconPng(32) });
  return image;
}

/**
 * Platform adapter managing the Windows Notification Area (System Tray) icon and menu.
 * ARCHITECTURE.md: "Tray icon: Menu: New quick note, Open Wrriter, Quit, and a click on the icon
 * opens the main window. Keep running in the background is on by default, with no question on first launch."
 */
export class ElectronTrayAdapter implements TrayAdapter {
  private tray: Tray | null = null;

  createTray(handlers: TrayHandlers): void {
    if (this.tray && !this.tray.isDestroyed()) {
      return;
    }

    const icon = createDefaultTrayIcon();
    this.tray = new Tray(icon);
    this.tray.setToolTip(APP_NAME);

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'New quick note',
        click: () => handlers.onNewQuickNote()
      },
      {
        label: `Open ${APP_NAME}`,
        click: () => handlers.onOpenMainWindow()
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => handlers.onQuit()
      }
    ]);

    this.tray.setContextMenu(contextMenu);

    // Left-click directly restores/opens the main window
    this.tray.on('click', () => {
      handlers.onOpenMainWindow();
    });

    this.tray.on('double-click', () => {
      handlers.onOpenMainWindow();
    });
  }

  destroyTray(): void {
    if (this.tray && !this.tray.isDestroyed()) {
      this.tray.destroy();
      this.tray = null;
    }
  }

  isCreated(): boolean {
    return this.tray !== null && !this.tray.isDestroyed();
  }

  setToolTip(tooltip: string): void {
    if (this.tray && !this.tray.isDestroyed()) {
      this.tray.setToolTip(tooltip);
    }
  }
}
