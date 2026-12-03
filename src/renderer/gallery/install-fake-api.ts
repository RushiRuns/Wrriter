import { createFakeApi } from '../components/gallery/fake-api';

// First, before any component module runs: the stand-in for the app's window.wrriter
(window as unknown as { wrriter: unknown }).wrriter = createFakeApi();
