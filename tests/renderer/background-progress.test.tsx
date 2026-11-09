import { describe, it, expect } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { BackgroundProgress } from '../../src/renderer/components/BackgroundProgress';
import {
  afterIndexProgress,
  afterJobNotice,
  type BackgroundWork
} from '../../src/renderer/windows/main/background-progress';

/**
 * Regression tests for "Progress messages are produced but never shown".
 *
 * The messages now reach the window. They show in a small pill in the bottom right corner while the
 * work runs, and the finish or problem message of a job shows as the usual pop-up notice.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

const indexing = (indexed: number, total: number, isIndexing = true) => ({
  isIndexing,
  indexedCount: indexed,
  totalCount: total,
  message: `Indexing ${indexed.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`
});

describe('The progress pill', () => {
  it('shows the message', () => {
    const html = renderToStaticMarkup(<BackgroundProgress message="Indexing 12,400 of 50,000" />);

    expect(html).toContain('Indexing 12,400 of 50,000');
    expect(html).toContain('role="status"');
  });

  it('has no Cancel button, as link updates, tag renames and index runs cannot be cancelled', () => {
    const html = renderToStaticMarkup(<BackgroundProgress message="Updating links 120 of 3,400" />);

    expect(html).not.toMatch(/button/i);
    expect(html).not.toContain('Cancel');
  });

  it('shows nothing when there is no work', () => {
    expect(renderToStaticMarkup(<BackgroundProgress message={null} />)).toBe('');
  });
});

describe('What the pill shows while index and job work runs', () => {
  it('shows the indexing message while indexing, and clears when indexing ends', () => {
    let work: BackgroundWork | null = null;

    work = afterIndexProgress(work, indexing(12400, 50000));
    expect(work).toEqual({ source: 'index', message: 'Indexing 12,400 of 50,000' });

    work = afterIndexProgress(work, indexing(50000, 50000, false));
    expect(work).toBeNull();
  });

  it('shows a job progress message in the pill, not as a pop-up', () => {
    const result = afterJobNotice(null, { jobId: 'j1', message: 'Updating links 120 of 3,400', kind: 'progress' });

    expect(result.work).toEqual({ source: 'job', message: 'Updating links 120 of 3,400' });
    expect(result.notice).toBeNull();
  });

  it('turns a finished job into a pop-up notice and clears the pill', () => {
    const running: BackgroundWork = { source: 'job', message: 'Updating links 3,400 of 3,400' };

    const result = afterJobNotice(running, { jobId: 'j1', message: 'Finished job j1: updating links (3,400 files)', kind: 'finished' });

    expect(result.work).toBeNull();
    expect(result.notice).toBe('Finished job j1: updating links (3,400 files)');
  });

  it('shows a job that could not finish as a pop-up notice too', () => {
    const running: BackgroundWork = { source: 'job', message: 'Updating tags 10 of 50' };

    const result = afterJobNotice(running, { jobId: 'j2', message: 'Could not finish updating tags: 1 file not updated (locked)', kind: 'problem' });

    expect(result.work).toBeNull();
    expect(result.notice).toContain('Could not finish updating tags');
  });

  it('the end of one kind of work does not clear the other kind', () => {
    const indexingNow: BackgroundWork = { source: 'index', message: 'Indexing 1 of 5' };
    const afterJob = afterJobNotice(indexingNow, { jobId: 'j3', message: 'Finished job j3', kind: 'finished' });
    expect(afterJob.work).toEqual(indexingNow);

    const jobNow: BackgroundWork = { source: 'job', message: 'Updating links 1 of 5' };
    expect(afterIndexProgress(jobNow, indexing(5, 5, false))).toEqual(jobNow);
  });
});

describe('The window and the bridge carry the messages (wiring)', () => {
  // MainWindow cannot be mounted in these tests, so this reads the source
  it('the preload bridge hands the window both events', () => {
    const preload = read('preload/index.ts');

    expect(preload).toContain("'index:progress'");
    expect(preload).toContain("'job:notice'");
  });

  it('the main window listens to both and draws the pill', () => {
    const main = read('renderer/windows/main/MainWindow.tsx');

    expect(main).toMatch(/window\.wrriter\??\.index\??\.onProgress/);
    expect(main).toMatch(/window\.wrriter\??\.job\??\.onNotice/);
    expect(main).toContain('<BackgroundProgress');
  });
});
