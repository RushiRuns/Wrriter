// The development page of the component gallery (npm run gallery). It is not an input of the app build
// (renderer.vite.config.ts), so none of it ships.
import './install-fake-api';
import { createRoot } from 'react-dom/client';
import { ComponentGallery } from '../components/gallery';
import { installTitleTooltips } from '../tooltips';

installTitleTooltips();

const container = document.getElementById('root');
if (container) {
  // As the app runs it (a built bundle): without the development-only double mounting of StrictMode
  createRoot(container).render(<ComponentGallery />);
}
